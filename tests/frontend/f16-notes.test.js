import { beforeEach, expect, test, vi } from "vitest";
import CM from "../../src/markdown/vendor/codemirror.min.js";
import { find, mountPage } from "./page-fixture.js";

const ipc=mountPage("article.html","reader-notes");
vi.stubGlobal("__RULEGRAPH_CAPTION__","상세");
HTMLDialogElement.prototype.showModal ||= function(){this.open=true;};
HTMLDialogElement.prototype.close ||= function(){this.open=false;};
Range.prototype.getClientRects ||= ()=>[];
Range.prototype.getBoundingClientRect ||= ()=>new DOMRect();
HTMLElement.prototype.scrollIntoView ||= ()=>{};
const key=(key,options={})=>document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...options}));
const calls=name=>ipc.mock.calls.filter(([cmd])=>cmd===name).map(([,args])=>args);
const edits=()=>calls("edit_article_note");
const input=()=>find("#document-tabs #reader-note-name");
const noteError=()=>find("#reader-note-error")?.textContent || "";
const expectRename=name=>{
  const field=input();
  expect(field).toBeTruthy();
  expect(field).toBe(document.activeElement);
  expect(field.value).toBe(name);
  expect([field.selectionStart,field.selectionEnd]).toEqual([0,name.length]);
  expect(find("#reader-note-dialog,dialog[open]")).toBeNull();
};
const selected=()=>find("#document-tabs [aria-selected=true]");
const titleOfTab=()=>selected().querySelector("span").textContent;
const editor=()=>CM.EditorView.findFromDOM(find(".cm-content"));
const accept=name=>{input().value=name;key("Enter");};
let data,save,edit,serial;
beforeEach(() => {
  serial = 0;
  data = save = edit = undefined;
});

function detach(title,body,contentVersion){
  const note={id:"detached",kind:"note",file:"notes/first.md",title,body,bodyStart:8,contentVersion};
  return {doc:{...data.doc,legacyNoteId:note.id},rootVersion:"owner-2",contentVersion:"owner-2",
    body:"",extras:[note,...data.extras]};
}
function publish({create,id,name}){
  const revision=data.revision+1,contentVersion="body-"+revision;
  const next=data.extras.some(p=>p.id==="new")?"new-"+revision:"new";
  const fresh={id:next,title:name,kind:"note",file:next+".md",body:"",bodyStart:7,contentVersion};
  const patch=create ? {extras:[...data.extras,fresh]} :
    id!==data.doc.id ? {extras:data.extras.map(x=>x.id===id?{...x,title:name,contentVersion}:x)} :
    data.doc.kind==="note" ? {doc:{...data.doc,name},contentVersion} :
    detach(name,data.body,contentVersion);
  data={...data,...patch,revision};
  return {detail:data,id:create?fresh.id:patch.rootVersion?"detached":id};
}
async function load(standalone=false,patch={}){
  const project="notes-"+ ++serial;
  data={
    project,revision:1,appZoom:100,
    doc:{id:"cap",name:(standalone?"보충 설명 ":"출력 상한 ")+serial,kind:standalone?"note":"relation",
      nodes:[],text:"발전 설비의 출력",file:"cap.md"},
    body:"출력 근거",contentVersion:"body-1",bodyStart:7,rootVersion:standalone?undefined:"owner-1",
    report:{state:"none",issues:[],checks:{}},nodes:[],related:[],
    documents:[{id:"existing",kind:"note",name:"새 문서 2",file:"existing.md"}],
    extras:standalone?[]:[{id:"sim",kind:"note",title:"새 문서",file:"sim.md",
      body:"연료 공급",bodyStart:7,contentVersion:"sim-1"}],
    ...patch,
  };
  let first=true;
  edit=publish;
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article" && (first || !args.revision)){first=false;return data;}
    if(cmd==="edit_article_note")return edit(args);
    if(cmd==="save_article_body")return save(args);
    return null;
  });
  await import("../../src/article.js");
  if(first)window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe(data.doc.name));
  find(".reading").focus();
}

test("F16 reader shortcuts stay separate from canvas commands with the same keys",async()=>{
  const {DEFAULT_KEYBINDINGS,readerKeybindings,keyEventToSpec,resolveKeymap,parseWhen}=await import("../../src/keymap.js");
  const {createShortcuts}=await import("../../src/shortcuts.js");
  expect(DEFAULT_KEYBINDINGS.some(b=>b.command.startsWith("reader."))).toBe(false);
  const readerDefaults=readerKeybindings();
  const event=(key,options)=>new KeyboardEvent("keydown",{key,...options});
  expect(resolveKeymap(readerDefaults,[]).slice(0,16)).toEqual([
    { command: "reader.edit", key:"Ctrl+E", when:"detailView" },
    { command: "reader.save", key:"Ctrl+S", when:"detailView" },
    { command: "reader.newNote", key:"Ctrl+T", when:"detailView" },
    { command: "reader.renameNote", key:"F2", when:"detailView" },
    { command: "reader.close", key:"Escape", when:"detailView" },
    { command: "reader.next", key:"Ctrl+Tab", when:"detailView" },
    { command: "reader.previous", key:"Ctrl+Shift+Tab", when:"detailView" },
    ...[1,2,3,4,5,6,7,8,9].map(n => ({ command: "reader.tab" + n, key: "Ctrl+" + n, when: "detailView" })),
  ]);
  expect(readerDefaults.find(b=>b.command==="favorites.toggle").when).toBe("dataFolderOpen");
  for (const key of ["Ctrl+T", "F2"]) {
    const reader=readerDefaults.find(b=>b.command.startsWith("reader.") && b.key===key);
    expect(reader.fallback).toBe(true);
    expect(parseWhen(reader.when)({detailView:false,rulesView:true})).toBe(false);
  }
  expect(keyEventToSpec(event("ㅅ",{code:"KeyT",ctrlKey:true}))).toBe("Ctrl+T");
  expect(keyEventToSpec(event("ㅅ",{code:"KeyT"}))).toBe("ㅅ");
  const canvas=[
    {command:"canvas.new",key:"Ctrl+T",when:"rulesView && !inputFocused",fallback:true},
    {command:"canvas.save",key:"Ctrl+S",when:"rulesView && !inputFocused",fallback:true},
  ];
  for(const detailView of [false,true]){
    const main=[...DEFAULT_KEYBINDINGS,...canvas];
    const shortcuts=createShortcuts({defaults:detailView?readerKeybindings(main):main,
      getContext:()=>({detailView,rulesView:!detailView})});
    const calls=[];
    const ids=detailView?["reader.newNote","reader.save"]:["canvas.new","canvas.save"];
    for(const id of ids)shortcuts.commands.register({id,run:()=>calls.push(id)});
    const target=new EventTarget();
    const stop=shortcuts.start(target);
    try{
      for(const key of ["t","s","ㅅ"])target.dispatchEvent(event(key,{ctrlKey:true,code:key==="s"?"KeyS":"KeyT"}));
      expect(calls).toEqual([...ids,ids[0]]);
    }finally{stop();}
  }
});

test("F16 an empty owner shows no invented tab and Ctrl T creates its first real document",async()=>{
  await load(false,{body:"  \n",extras:[]});
  expect(find("#document-tabs [role=tab]")).toBeNull();
  expect(find("#reader-note-add").hidden).toBe(false);
  expect(find("#body-edit").disabled).toBe(true);
  key("F2");
  key("e",{ctrlKey:true});
  expect(find("#reader-note-name,.cm-content")).toBeNull();
  expect(edits()).toHaveLength(0);
  expect(find("#statement .original").textContent).toBe(data.doc.text);
  key("f",{ctrlKey:true});
  const query=find("#palette-query");
  query.value="발전 설비";
  query.dispatchEvent(new Event("input"));
  expect(find("[data-result=cap]")).toBeTruthy();
  key("Escape");
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(edits()).toEqual([{project:data.project,rootId:"cap",id:"cap",version:"owner-1",name:"새 문서",create:true}]);
  expect(document.querySelectorAll("#document-tabs [role=tab]")).toHaveLength(1);
  expect(selected().dataset.id).toBe("new");
  expect(titleOfTab()).toBe("새 문서");
  key("F2");
  expectRename("새 문서");
  accept("전환 조건");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("전환 조건"));
  expect(edits()[1]).toMatchObject({id:"new",version:"body-2",create:false});
});

test("F16 the first linked document has the same identity and commands as every other tab",async()=>{
  const doc=(id,title)=>({id,title,file:id+".md",kind:"note",contentVersion:id+"1",body:"설명 "+id,bodyStart:7});
  await load(false,{body:"",extras:[doc("oil","연료"),doc("steam","증기")]});
  const tabs=()=>[...document.querySelectorAll("#document-tabs .doc-tab")].map(el=>el.dataset.id);
  expect(tabs()).toEqual(["oil","steam"]);
  expect(titleOfTab()).toBe("연료");
  expect(find("#article-state").title).toBe("oil.md");
  selected().dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  expect(calls("open_article").at(-1)).toMatchObject({id:"oil"});
  key("F2");
  accept("전환 비용");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("전환 비용"));
  expect(edits()[0]).toMatchObject({rootId:"cap",id:"oil",version:"oil1",create:false});
  key("Tab",{ctrlKey:true});
  expect(selected().dataset.id).toBe("steam");
  key("f",{ctrlKey:true});
  const field=find("#palette-query");
  field.value="전환 비용";
  field.dispatchEvent(new Event("input"));
  expect(find("[data-result=oil]")).toBeTruthy();
  key("Enter");
  key("Escape");
  expect(selected().dataset.id).toBe("oil");
  expect(find("#document-title").textContent).toBe(data.doc.name);
  expect(tabs()).toEqual(["oil","steam"]);
});

test("F16 Ctrl T creates a uniquely named tab and focuses its editor",async()=>{
  await load();
  key("2",{ctrlKey:true});
  expect(key("t",{ctrlKey:true})).toBe(false);
  expect(find("#reader-note-dialog,dialog[open],#reader-note-name")).toBeNull();
  expect(find(".titlebar [data-action=close]").closest("[inert]")).toBeNull();
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(edits()).toEqual([{project:data.project,rootId:"cap",id:"cap",version:"owner-1",name:"새 문서 3",create:true}]);
  expect(titleOfTab()).toBe("새 문서 3");
  expect(selected().title).toContain("new.md");
  expect(find("#article-state").title).toBe("new.md");
  expect(editor().state.doc.toString()).toBe("");
  expect(find("#statement .original").textContent).toBe(data.doc.text);
  key("ㅅ",{ctrlKey:true,code:"KeyT"});
  await vi.waitFor(()=>expect(titleOfTab()).toBe("새 문서 4"));
  expect(edits()).toHaveLength(2);
  expect(document.activeElement).toBe(find(".cm-content"));
  find("#article-back").click();
  expect(selected().dataset.id).toBe("new");
  find("#article-back").click();
  expect(selected().dataset.id).toBe("sim");
});

test("F16 pending creation protects the previous editor until the new tab takes focus",async()=>{
  await load();
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const old=document.activeElement;
  const pending=Promise.withResolvers();
  edit=async args=>{await pending.promise;return publish(args);};
  key("t",{ctrlKey:true});
  const protectedOld=()=>{
    expect(document.activeElement).not.toBe(old);
    expect(!old.isConnected || !!old.closest('[inert], [contenteditable="false"]') ||
      !!find(".reading").inert || !!old.inert).toBe(true);
  };
  protectedOld();
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  protectedOld();
  pending.resolve();
  await vi.waitFor(()=>expect(selected().dataset.id).toBe("new"));
  expect(document.activeElement).toBe(find(".cm-content"));
  expect(find(".reading").inert).not.toBe(true);
  expect(calls("save_article_body")).toHaveLength(0);
  expect(data.body).toBe("출력 근거");
  expect(editor().state.doc.toString()).toBe("");
});

test("F16 immediate creation never retries a missing receipt or selects a namesake",async()=>{
  await load();
  key("2",{ctrlKey:true});
  // A matching title is not a receipt. Even a single new note could belong
  // to another window. Never start editing it or retry the same request.
  const lost=(...ids)=>({name})=>{
    data={...data,revision:data.revision+1,extras:[...data.extras,...ids.map(id=>({
      id,title:name,file:id+".md",body:"",contentVersion:id,bodyStart:7,
    }))]};
    throw Error("응답 중단");
  };
  const response=Promise.withResolvers();
  edit=async args=>{await response.promise;return lost("recovered")(args);};
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  key("t",{ctrlKey:true});
  key("F2");
  expect(input()).toBeNull();
  response.resolve();
  await vi.waitFor(()=>expect(noteError()).toContain("확인"));
  expect(selected().dataset.id).toBe("sim");
  expect(find('.doc-tab[data-id="recovered"]').textContent).toContain("새 문서 3");
  key("Enter");
  expect(edits()).toHaveLength(1);
  edit=lost("first","second");
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(find('.doc-tab[data-id="second"]')?.textContent).toContain("새 문서 4"));
  expect(noteError()).toContain("확인");
  key("Enter");
  expect(edits()).toHaveLength(2);
  expect(selected().dataset.id).toBe("sim");
});

test("F16 F2 renames legacy prose and linked notes without renaming their owner",async()=>{
  await load();
  const title=data.doc.name;
  key("F2");
  expectRename(title);
  key("Enter");
  await vi.waitFor(()=>expect(input()).toBeNull());
  expect(edits()).toHaveLength(0);
  key("F2");
  expectRename(title);
  accept("   ");
  expect(noteError()).toContain("120");
  expect(edits()).toHaveLength(0);
  accept("  출력 검토  ");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("출력 검토"));
  expect(edits()[0]).toEqual({project:data.project,rootId:"cap",id:"cap",version:"body-1",name:"출력 검토",create:false});
  expect(find("#document-title").textContent).toBe(title);
  expect(selected().dataset.id).toBe("detached");
  expect(selected().title).toContain("notes/first.md");
  expect(find("#article-state").title).toBe("notes/first.md");
  expect(find("#article-back").disabled).toBe(true);
  key("F2");
  expectRename("출력 검토");
  edit=args=>{publish(args);throw Error("응답 중단");};
  const beforeRead=calls("read_article").length;
  accept("설계 의도");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("설계 의도"));
  expect(edits()[1]).toMatchObject({version:"body-2",id:"detached"});
  expect(calls("read_article").slice(beforeRead)).toContainEqual({revision:0});
  key("F2");
  accept("설계 의도");
  await vi.waitFor(()=>expect(input()).toBeNull());
  expect(edits()).toHaveLength(2);
  edit=publish;
  key("2",{ctrlKey:true});
  key("F2");
  expectRename("새 문서");
  accept("연료 <비교>");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("연료 <비교>"));
  expect(edits()[2]).toMatchObject({version:"sim-1",id:"sim",rootId:"cap",create:false});
  expect(selected().title).toContain("sim.md");
  expect(find("#article-state").title).toBe("sim.md");
  expect(find("#document-title").textContent).toBe(title);
  key("f",{ctrlKey:true});
  const query=find("#palette-query");
  query.value="설계 의도";
  query.dispatchEvent(new Event("input"));
  expect(find("#palette-results [data-result=detached]")?.textContent || "").toContain("설계 의도");
  expect(selected().dataset.id).toBe("detached");
  key("Enter");
  key("Escape");
  expect(titleOfTab()).toBe("설계 의도");
  key("f",{ctrlKey:true});
  query.value=title;
  query.dispatchEvent(new Event("input"));
  expect(find("#palette-results [data-result=cap]")?.textContent || "").toContain(title);
  key("Escape");
});

test("F16 a second label click edits the selected tab in place and blur commits once",async()=>{
  await load();
  const label=id=>find('.doc-tab[data-id="'+id+'"] span');
  const click=id=>label(id).dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,detail:1}));
  click("sim");
  expect(selected().dataset.id).toBe("sim");
  expect(input()).toBeNull();
  click("sim");
  expectRename("새 문서");
  expect(key("Home")).toBe(true);
  expect(key("ArrowLeft")).toBe(true);
  expect(input()).toBe(document.activeElement);
  input().value="바뀐 이름";
  find(".reading").focus();
  await vi.waitFor(()=>expect(titleOfTab()).toBe("바뀐 이름"));
  expect(edits()).toHaveLength(1);
  expect(edits()[0]).toMatchObject({id:"sim",name:"바뀐 이름",create:false});
  expect(document.activeElement).toBe(find(".reading"));
  click("sim");
  expectRename("바뀐 이름");
  input().value="취소할 이름";
  expect(key("Escape")).toBe(false);
  expect(titleOfTab()).toBe("바뀐 이름");
  expect(calls("caption_action").some(x=>x.action==="close")).toBe(false);
  expect(edits()).toHaveLength(1);
  label("sim").dispatchEvent(new MouseEvent("click",{ctrlKey:true,bubbles:true,cancelable:true,detail:1}));
  expect(input()).toBeNull();
  expect(calls("open_article").at(-1)).toMatchObject({id:"sim"});
});

test("F16 standalone notes support F2 and Ctrl T and Escape only cancels the label edit",async()=>{
  await load(true);
  expect(titleOfTab()).toBe(data.doc.name);
  key("F2");
  expectRename(data.doc.name);
  expect(key("Escape")).toBe(false);
  expect(input()).toBeNull();
  expect(edits()).toHaveLength(0);
  expect(calls("caption_action").some(x=>x.action==="close")).toBe(false);
  expect(document.activeElement).toBe(find(".reading"));
  key("F2");
  accept("공유 설명");
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe("공유 설명"));
  expect(titleOfTab()).toBe("공유 설명");
  // Publication succeeded but the first rescan failed. Never retry creation.
  const reads=calls("read_article").length;
  edit=args=>({...publish(args),detail:null});
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(selected().dataset.id).toBe("new"));
  expect(titleOfTab()).toBe("새 문서");
  expect(edits()).toHaveLength(2);
  expect(calls("read_article").slice(reads)).toContainEqual({revision:0});
  expect(edits()[1]).toMatchObject({id:"cap",rootId:"cap",create:true,version:"body-2"});
  expect(find("#document-title").textContent).toBe("공유 설명");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
});

test("F16 an autosave refresh preserves the unfinished tab name and selection",async()=>{
  await load();
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const pending=Promise.withResolvers();
  save=()=>pending.promise;
  editor().dispatch({changes:{from:0,insert:"수정 "}});
  await vi.waitFor(()=>expect(calls("save_article_body")).toHaveLength(1));
  key("F2");
  expectRename(data.doc.name);
  const field=input();
  field.value="수정 중 이름";
  field.setSelectionRange(1,3);
  data={...data,revision:2,...detach(data.doc.name+" 설명","수정 출력 근거","detached-version")};
  pending.resolve({id:"cap",migratedId:"detached",ticket:"saved",detail:data,contentVersion:"detached-version"});
  await vi.waitFor(()=>expect(find("#article-state").title).toBe("notes/first.md"));
  expect(input()).toBe(document.activeElement);
  expect([input().value,input().selectionStart,input().selectionEnd]).toEqual(["수정 중 이름",1,3]);
  key("Enter");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("수정 중 이름"));
  expect(edits()).toEqual([expect.objectContaining({version:"detached-version",create:false,id:"detached"})]);
  expect(editor().state.doc.toString()).toBe("수정 출력 근거");
});

test("F16 text entered during a blur rename saves against its confirmed version",async()=>{
  await load();
  key("2",{ctrlKey:true});
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const response=Promise.withResolvers();
  edit=async args=>{await response.promise;return publish(args);};
  save=({id,body})=>{
    data={...data,revision:3,extras:data.extras.map(x=>x.id===id?{...x,body,contentVersion:"written"}:x)};
    return {id,ticket:"written",detail:data,contentVersion:"written"};
  };
  key("F2");
  input().value="운전 근거";
  find(".cm-content").focus();
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  editor().dispatch({changes:{from:0,insert:"수정 "}});
  await new Promise(resolve=>setTimeout(resolve,200));
  expect(calls("save_article_body")).toEqual([]);
  response.resolve();
  await vi.waitFor(()=>expect(calls("save_article_body")).toEqual([
    {id:"sim",version:"body-2",body:"수정 연료 공급",project:data.project},
  ]));
  expect(titleOfTab()).toBe("운전 근거");
  expect(editor().state.doc.toString()).toBe("수정 연료 공급");
  expect(find("#body-compare").hidden).toBe(true);
});

test("F16 an external body change during rename never replaces a local draft",async()=>{
  await load();
  key("2",{ctrlKey:true});
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const response=Promise.withResolvers();
  edit=async args=>{
    await response.promise;
    const updated=publish(args);
    updated.detail.extras[0].body="다른 창의 수정";
    return updated;
  };
  key("F2");
  input().value="운전 근거";
  find(".cm-content").focus();
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  editor().dispatch({changes:{from:0,insert:"내 초안 "}});
  response.resolve();
  await vi.waitFor(()=>expect(find("#body-compare").hidden).toBe(false));
  expect(editor().state.doc.toString()).toBe("내 초안 연료 공급");
  find("#body-compare").click();
  expect([...document.querySelectorAll("#reader-conflict pre")].map(el=>el.textContent))
    .toEqual(["내 초안 연료 공급","다른 창의 수정"]);
  expect(calls("save_article_body")).toHaveLength(0);
  find("#compare-discard").click();
});

test("F16 rename recovers the confirmed body when the save lacks a detail snapshot",async()=>{
  await load();
  key("2",{ctrlKey:true});
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  save=({id,body})=>{
    data={...data,revision:2,extras:data.extras.map(x=>x.id===id?{...x,body,contentVersion:"saved"}:x)};
    return {id,ticket:"saved",contentVersion:"saved",detail:null};
  };
  const beforeRead=calls("read_article").length;
  editor().dispatch({changes:{from:0,insert:"검토 "}});
  key("F2");
  accept("연료 조달");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("연료 조달"));
  expect(calls("read_article").slice(beforeRead)).toContainEqual({revision:0});
  expect(edits()).toEqual([expect.objectContaining({id:"sim",version:"saved",name:"연료 조달"})]);
  expect(calls("save_article_body")).toHaveLength(1);
  expect(editor().state.doc.toString()).toBe("검토 연료 공급");
});

test("F16 closing waits for a pending tab rename without submitting it twice",async()=>{
  await load();
  const pending=Promise.withResolvers();
  edit=async args=>{await pending.promise;return publish(args);};
  key("F2");
  accept("마지막 변경");
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  expect(calls("set_article_editing").at(-1)).toMatchObject({editing:true});
  window.dispatchEvent(new CustomEvent("finish-body-edit",{detail:"reader"}));
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(calls("finish_article_edit")).toEqual([]);
  pending.resolve();
  await vi.waitFor(()=>expect(calls("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
  expect(edits()).toHaveLength(1);
  expect(data.extras[0]).toMatchObject({id:"detached",title:"마지막 변경"});
  expect(calls("set_article_editing").at(-1)).toMatchObject({editing:false});
});

test("F16 delayed writes never claim a different document with the same title",async()=>{
  const tab=id=>({id,title:"같은 이름",kind:"note",file:id+".md",body:"원문",bodyStart:5,contentVersion:id+"1"});
  await load(false,{body:"",extras:[tab("first"),tab("second")]});
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const pending=Promise.withResolvers();
  save=()=>pending.promise;
  editor().dispatch({changes:{from:0,insert:"이전 "}});
  key("s",{ctrlKey:true});
  await vi.waitFor(()=>expect(calls("save_article_body")).toHaveLength(1));
  key("2",{ctrlKey:true});
  expect(selected().dataset.id).toBe("second");
  editor().dispatch({changes:{from:0,insert:"이후 "}});
  const write=({id,body})=>{
    const revision=data.revision+1,contentVersion=id+revision;
    data={...data,revision,extras:data.extras.map(x=>x.id===id?{...x,body,contentVersion}:x)};
    return {id,ticket:contentVersion,detail:data,contentVersion};
  };
  save=write;
  pending.resolve(write(calls("save_article_body")[0]));
  await vi.waitFor(()=>expect(data.extras.map(x=>x.body)).toEqual(["이전 원문","이후 원문"]));
  expect(calls("save_article_body").map(x=>[x.id,x.version])).toEqual([["first","first1"],["second","second1"]]);
  expect(selected().dataset.id).toBe("second");
  expect(editor().state.doc.toString()).toBe("이후 원문");
});

async function loseSnapshot(next){
  await load(false,{body:""});
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const pending=Promise.withResolvers();
  const replace=insert=>editor().dispatch({changes:{from:0,to:editor().state.doc.length,insert}});
  save=()=>pending.promise;
  replace("중간 저장");
  key("s",{ctrlKey:true});
  await vi.waitFor(()=>expect(calls("save_article_body")).toHaveLength(1));
  replace(next);
  const write=({id,body})=>{
    const revision=data.revision+1,contentVersion=id+revision;
    data={...data,revision,extras:data.extras.map(x=>x.id===id?{...x,body,contentVersion}:x)};
    return {id,ticket:contentVersion,detail:data,contentVersion};
  };
  const saved=write(calls("save_article_body")[0]);
  save=write;
  // Hold the periodic reader refresh until the user can observe the
  // unconfirmed write. A successful poll can otherwise resolve it first.
  const respond=ipc.getMockImplementation();
  ipc.mockImplementation((cmd,args)=>cmd==="read_article"?null:respond(cmd,args));
  pending.resolve({...saved,detail:null,contentVersion:null,expectedVersion:saved.contentVersion});
  try{
    await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
    expect(find(".draft-dot")).toBeTruthy();
  }finally{ipc.mockImplementation(respond);}
  key("s",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  key("s",{ctrlKey:true});
  expect(calls("save_article_body").map(x=>[x.id,x.version,x.body]))
    .toEqual([["sim","sim-1","중간 저장"],["sim","sim2",next]]);
  expect(data.extras[0].body).toBe(next);
  expect(data.body).toBe("");
}
test("F16 followup typing survives a lost snapshot on the first linked tab",async()=>{
  await loseSnapshot("마지막 입력");
});
test("F16 reverting a pending linked body persists after a missing acknowledgement",async()=>{
  await loseSnapshot("연료 공급");
});

test("F16 note edits wait for autosave and reject stale targets and IME",async()=>{
  await load();
  key("F2",{isComposing:true});
  key("t",{ctrlKey:true,keyCode:229});
  expect(input()).toBeNull();
  expect(edits()).toHaveLength(0);
  key("f",{ctrlKey:true});
  key("F2");
  expect(input()).toBeNull();
  key("Escape");
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const pending=Promise.withResolvers();
  save=()=>pending.promise;
  editor().dispatch({changes:{from:0,insert:"최신 "},selection:{anchor:3}});
  key("F2");
  expectRename(data.doc.name);
  input().value="이름 변경";
  input().dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  key("Enter",{isComposing:true});
  key("Enter");
  expect(input().readOnly).toBe(false);
  expect(edits()).toHaveLength(0);
  input().dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  key("Enter");
  await vi.waitFor(()=>expect(calls("save_article_body")).toHaveLength(1));
  expect(edits()).toHaveLength(0);
  data={...data,revision:2,...detach(data.doc.name+" 설명","최신 출력 근거","saved")};
  pending.resolve({id:"cap",migratedId:"detached",ticket:"saved",detail:data,contentVersion:"saved"});
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  expect(edits()[0]).toMatchObject({id:"detached",version:"saved",name:"이름 변경"});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(editor().state.doc.toString()).toBe("최신 출력 근거");
  expect(editor().state.selection.main.head).toBe(3);
  // The selected tab was removed by another window during a pending save.
  save=({body})=>{
    data={...data,revision:4,extras:[{...data.extras[0],body,contentVersion:"saved-2"}]};
    return {id:"detached",ticket:"saved-2",detail:data,contentVersion:"saved-2"};
  };
  editor().dispatch({changes:{from:0,insert:"두 번째 "}});
  key("2",{ctrlKey:true});
  key("F2");
  accept("잘못된 대상");
  await vi.waitFor(()=>expect(noteError()).toContain("변경"));
  expect(selected().dataset.id).toBe("detached");
  expect(edits()).toHaveLength(1);
  expect(find("#document-title").textContent).toBe(data.doc.name);
  if(input())key("Escape");
  expect(find(".cm-content")).toBeNull();
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  save=()=>{throw Error("권한 없음");};
  editor().dispatch({changes:{from:0,insert:"보존 "}});
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(noteError()).toContain("자동 저장"));
  expect(edits()).toHaveLength(1);
  expect(editor().state.doc.toString()).toContain("보존 ");
  expect(find("#body-retry").hidden).toBe(false);
});
