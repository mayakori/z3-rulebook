import { expect, test, vi } from "vitest";
import CM from "../../src/markdown/vendor/codemirror.min.js";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-notes");
vi.stubGlobal("__RULEGRAPH_CAPTION__","상세");
HTMLDialogElement.prototype.show ||= function(){this.open=true;};
HTMLDialogElement.prototype.close ||= function(){this.open=false;};
Range.prototype.getClientRects ||= ()=>[];
Range.prototype.getBoundingClientRect ||= ()=>new DOMRect();
HTMLElement.prototype.scrollIntoView ||= ()=>{};
const key=(key,options={})=>document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...options}));
const calls=name=>ipc.mock.calls.filter(([cmd])=>cmd===name).map(([,args])=>args);
const edits=()=>calls("edit_article_note");
const dialog=()=>find("#reader-note-dialog");
const input=()=>find("#reader-note-name");
const selected=()=>find("#document-tabs [aria-selected=true]");
const titleOfTab=()=>selected().querySelector("span").textContent;
const editor=()=>CM.EditorView.findFromDOM(find(".cm-content"));
const accept=name=>{input().value=name;key("Enter");};
let data,save,edit,serial=0;

function publish({create,id,name}){
  const revision=data.revision+1,contentVersion="body-"+revision;
  const fresh={id:"new",title:name,kind:"note",file:"new.md",body:"",bodyStart:7,contentVersion};
  const patch=create ? {extras:[...data.extras,fresh]} :
    id!==data.doc.id ? {extras:data.extras.map(x=>x.id===id?{...x,title:name,contentVersion}:x)} :
    data.doc.kind==="note" ? {doc:{...data.doc,name},contentVersion} :
    {primaryNote:{id:"detached",file:"notes/first.md",name},contentVersion};
  data={...data,...patch,revision};
  return {detail:data,id:create?fresh.id:id};
}
async function load(standalone=false){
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

test("F16 Ctrl T creates a uniquely named tab and focuses its editor",async()=>{
  await load();
  key("2",{ctrlKey:true});
  expect(key("t",{ctrlKey:true})).toBe(false);
  expect(document.activeElement).toBe(input());
  expect(input().value).toBe("새 문서 3");
  expect([input().selectionStart,input().selectionEnd]).toEqual([0,input().value.length]);
  expect(find(".titlebar [data-action=close]").closest("[inert]")).toBeNull();
  accept("   ");
  expect(edits()).toHaveLength(0);
  expect(dialog().open).toBe(true);
  accept("  발전량 검토  ");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(edits()).toEqual([{project:data.project,rootId:"cap",id:"cap",version:"owner-1",name:"발전량 검토",create:true}]);
  expect(titleOfTab()).toBe("발전량 검토");
  expect(selected().title).toContain("new.md");
  expect(find("#article-state").title).toBe("cap.md");
  expect(editor().state.doc.toString()).toBe("");
  expect(find("#statement .original").textContent).toBe(data.doc.text);
  key("ㅅ",{ctrlKey:true,code:"KeyT"});
  expect(dialog().open).toBe(true);
  key("Escape");
  expect(document.activeElement).toBe(find(".cm-content"));
  find("#article-back").click();
  expect(selected().dataset.id).toBe("sim");

  // A matching title is not a receipt. Even a single new note could belong
  // to another window. Never start editing it or retry the same request.
  const lost=(...ids)=>({name})=>{
    data={...data,revision:data.revision+1,extras:[...data.extras,...ids.map(id=>({
      id,title:name,file:id+".md",body:"",contentVersion:id,bodyStart:7,
    }))]};
    throw Error("응답 중단");
  };
  edit=lost("recovered");
  key("t",{ctrlKey:true});
  accept("추가 정보");
  await vi.waitFor(()=>expect(find("#reader-note-error").textContent).toContain("확인"));
  expect(selected().dataset.id).toBe("sim");
  expect(find('.doc-tab[data-id="recovered"]').textContent).toContain("추가 정보");
  expect(find("#reader-note-submit").disabled).toBe(true);
  key("Enter");
  expect(edits()).toHaveLength(2);
  key("Escape");
  edit=lost("first","second");
  key("t",{ctrlKey:true});
  accept("동일 이름");
  await vi.waitFor(()=>expect(find("#reader-note-error").textContent).toContain("확인"));
  expect(find("#reader-note-submit").disabled).toBe(true);
  key("Enter");
  find("#reader-note-submit").click();
  expect(edits()).toHaveLength(3);
  expect(selected().dataset.id).toBe("sim");
  key("Escape");
});

test("F16 F2 renames the visible primary or extra without renaming its owner",async()=>{
  await load();
  const title=data.doc.name;
  key("F2");
  expect(input().value).toBe("기본 설명");
  accept("출력 검토");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("출력 검토"));
  expect(edits()[0]).toEqual({project:data.project,rootId:"cap",id:"cap",version:"body-1",name:"출력 검토",create:false});
  expect(find("#document-title").textContent).toBe(title);
  expect(selected().dataset.id).toBe("cap");
  expect(selected().title).toContain("notes/first.md");
  expect(find("#article-state").title).toBe("notes/first.md");
  expect(find("#article-back").disabled).toBe(true);
  key("F2");
  expect(input().value).toBe("출력 검토");
  edit=args=>{publish(args);throw Error("응답 중단");};
  const beforeRead=calls("read_article").length;
  accept("설계 의도");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("설계 의도"));
  expect(edits()[1]).toMatchObject({version:"body-2",id:"cap"});
  expect(calls("read_article").slice(beforeRead)).toContainEqual({revision:0});
  edit=publish;
  key("2",{ctrlKey:true});
  key("F2");
  expect(input().value).toBe("새 문서");
  accept("연료 <비교>");
  await vi.waitFor(()=>expect(titleOfTab()).toBe("연료 <비교>"));
  expect(edits()[2]).toMatchObject({version:"sim-1",id:"sim",rootId:"cap",create:false});
  expect(selected().title).toContain("sim.md");
  expect(find("#article-state").title).toBe("notes/first.md");
  expect(find("#document-title").textContent).toBe(title);
  key("f",{ctrlKey:true});
  const query=find("#palette-query");
  query.value="설계 의도";
  query.dispatchEvent(new Event("input"));
  expect(find("#palette-results [data-result=cap]")?.textContent || "").toContain("설계 의도");
  expect(selected().dataset.id).toBe("cap");
  key("Enter");
  key("Escape");
  expect(titleOfTab()).toBe("설계 의도");
  key("f",{ctrlKey:true});
  query.value=title;
  query.dispatchEvent(new Event("input"));
  expect(find("#palette-results [data-result=cap]")?.textContent || "").toContain(title);
  key("Escape");
});

test("F16 standalone notes support F2 and Ctrl T and Escape only cancels the prompt",async()=>{
  await load(true);
  expect(titleOfTab()).toBe(data.doc.name);
  key("F2");
  expect(input().value).toBe(data.doc.name);
  expect(key("Escape")).toBe(false);
  expect(dialog().open).toBe(false);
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
  accept("연결 문서");
  await vi.waitFor(()=>expect(selected().dataset.id).toBe("new"));
  expect(edits()).toHaveLength(2);
  expect(calls("read_article").slice(reads)).toContainEqual({revision:0});
  expect(edits()[1]).toMatchObject({id:"cap",rootId:"cap",create:true,version:"body-2"});
  expect(find("#document-title").textContent).toBe("공유 설명");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
});

test("F16 note prompts wait for autosave and reject stale targets and IME",async()=>{
  await load();
  key("F2",{isComposing:true});
  key("t",{ctrlKey:true,keyCode:229});
  expect(dialog().open).toBe(false);
  key("f",{ctrlKey:true});
  key("F2");
  expect(dialog().open).toBe(false);
  key("Escape");
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const pending=Promise.withResolvers();
  save=()=>pending.promise;
  editor().dispatch({changes:{from:0,insert:"최신 "},selection:{anchor:3}});
  key("F2");
  expect(dialog().open).toBe(true);
  input().value="이름 변경";
  input().dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  key("Enter",{isComposing:true});
  find("#reader-note-submit").click();
  expect(find("#reader-note-submit").disabled).toBe(false);
  input().dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  key("Enter");
  await vi.waitFor(()=>expect(calls("save_article_body")).toHaveLength(1));
  expect(edits()).toHaveLength(0);
  data={...data,revision:2,contentVersion:"saved",body:"최신 출력 근거"};
  pending.resolve({id:"cap",ticket:"saved",detail:data,contentVersion:"saved"});
  await vi.waitFor(()=>expect(edits()).toHaveLength(1));
  expect(edits()[0]).toMatchObject({id:"cap",version:"saved",name:"이름 변경"});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(editor().state.doc.toString()).toBe("최신 출력 근거");
  expect(editor().state.selection.main.head).toBe(3);
  // The selected tab was removed by another window during a pending save.
  save=({body})=>{
    data={...data,revision:4,contentVersion:"saved-2",body,extras:[]};
    return {id:"cap",ticket:"saved-2",detail:data,contentVersion:"saved-2"};
  };
  editor().dispatch({changes:{from:0,insert:"두 번째 "}});
  key("2",{ctrlKey:true});
  key("F2");
  accept("잘못된 대상");
  await vi.waitFor(()=>expect(find("#reader-note-error").textContent).toContain("변경"));
  expect(selected().dataset.id).toBe("cap");
  expect(edits()).toHaveLength(1);
  expect(find("#document-title").textContent).toBe(data.doc.name);
  key("Escape");
  save=()=>{throw Error("권한 없음");};
  editor().dispatch({changes:{from:0,insert:"보존 "}});
  key("t",{ctrlKey:true});
  accept("추가 설명");
  await vi.waitFor(()=>expect(find("#reader-note-error").textContent).toContain("자동 저장"));
  key("Escape");
  expect(edits()).toHaveLength(1);
  expect(editor().state.doc.toString()).toContain("보존 ");
  expect(find("#body-retry").hidden).toBe(false);
});
