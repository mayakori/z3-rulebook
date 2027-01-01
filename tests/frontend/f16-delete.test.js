import {expect, test, vi} from "vitest";
import {find, mount} from "./fixture.js";

const ipc=mount("article.html","reader-delete");
vi.stubGlobal("__RULEGRAPH_CAPTION__","상세");
HTMLDialogElement.prototype.showModal ||= function(){this.open=true;};
HTMLDialogElement.prototype.show ||= function(){this.open=true;};
HTMLDialogElement.prototype.close ||= function(){this.open=false;};
Range.prototype.getClientRects ||= ()=>[];
Range.prototype.getBoundingClientRect ||= ()=>new DOMRect();
HTMLElement.prototype.scrollIntoView ||= ()=>{};
const key=(key,options={})=>document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...options}));
const calls=name=>ipc.mock.calls.filter(([cmd])=>cmd===name).map(([,args])=>args);
const closes=()=>calls("caption_action").filter(args=>args?.action==="close");
const selected=()=>find("#document-tabs [aria-selected=true]")?.dataset.id;
const dialog=()=>find("#reader-delete-dialog");
const cancel=()=>find("#reader-delete-cancel");
const confirm=()=>find("#reader-delete-confirm");
const note=(id,title)=>({id,title,file:id+".md",kind:"note",body:title+" 본문",bodyStart:7,contentVersion:id+"-1"});
const extras=[note("a","설계 의도"),note("b","운전 조건"),note("c","경계 사례")];
let data, owners, remove, serial=0;
function publish({id}){
  const closed=data.doc.kind==="note" && data.doc.id===id;
  data={...data,revision:data.revision+1,extras:data.extras.filter(x=>x.id!==id),
    ...(data.doc.id===id && {body:"",contentVersion:"owner-2"})};
  return {id,closed,detail:closed?null:data,changeId:"change-"+data.revision};
}
async function load(patch={}){
  const project="delete-"+ ++serial;
  data={project,revision:1,appZoom:100,contentVersion:"owner-1",rootVersion:"owner-1",body:"",bodyStart:6,
    doc:{id:"cap",name:"출력 상한 "+serial,file:"cap.md",text:"설비의 출력 제한",kind:"relation",nodes:[]},
    report:{state:"none",issues:[],checks:{}},related:[],nodes:[],extras,documents:[],...patch};
  owners=[{id:data.doc.id,name:data.doc.name}];
  remove=publish;
  let first=true;
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article" && (first || args.revision!==data.revision)){first=false;return data;}
    if(cmd==="preview_article_delete"){
      const target=data.extras.find(x=>x.id===args.id) || data.doc;
      return {token:"preview-"+args.id,id:args.id,title:target.title||target.name,file:target.file,
        kind:target.kind==="note"?"note":"inline",owners,canDelete:true,canUnlink:false,verify:false};
    }
    if(cmd==="delete_article_note")return remove(args);
    if(cmd==="save_article_body"){
      data={...data,revision:data.revision+1,extras:data.extras.map(x=>x.id===args.id?
        {...x,body:args.body,contentVersion:"written"}:x)};
      return {id:args.id,detail:data,ticket:"edit",contentVersion:"written"};
    }
    if(cmd==="edit_article_note"){
      data={...data,extras:[...data.extras,note("new",args.name)],revision:data.revision+1};
      return {id:"new",detail:data};
    }
    return null;
  });
  await import("../../src/article.js");
  if(first)window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe(data.doc.name));
  find(".reading").focus();
}
async function ask(){
  expect(key("Delete",{code:"Delete"})).toBe(false);
  await vi.waitFor(()=>expect(dialog()?.open).toBe(true));
}
async function accept(){
  confirm().click();
  await vi.waitFor(()=>expect(dialog().open).toBe(false));
}

test("F16 Delete opens a cancellable confirmation for the current reader only",async()=>{
  await load();
  key("2",{ctrlKey:true});
  expect(selected()).toBe("b");
  await ask();
  expect(calls("preview_article_delete")).toEqual([{project:data.project,rootId:"cap",id:"b",version:"b-1"}]);
  expect(dialog().textContent).toContain("운전 조건");
  expect(dialog().textContent).toContain("b.md");
  expect(cancel()).toBe(document.activeElement);
  key("Delete",{repeat:true,code:"Delete"});
  key("Escape");
  if(dialog().open)dialog().dispatchEvent(new Event("cancel",{cancelable:true}));
  expect(dialog().open).toBe(false);
  await ask();
  cancel().click();
  expect(calls("preview_article_delete")).toHaveLength(2);
  expect(calls("delete_article_note")).toHaveLength(0);
  expect(closes()).toHaveLength(0);
  expect(selected()).toBe("b");
});

test("F16 Delete never intercepts text entry search or missing tabs",async()=>{
  await load();
  for(const options of [{isComposing:true},{repeat:true},{keyCode:229},{shiftKey:true},{ctrlKey:true}])
    key("Delete",options);
  key("Backspace");
  key("F2");
  expect(document.activeElement).toBe(find("#reader-note-name"));
  expect(key("Delete")).toBe(true);
  key("Escape");
  key("f",{ctrlKey:true});
  expect(document.activeElement).toBe(find("#palette-query"));
  expect(key("Delete")).toBe(true);
  key("Escape");
  key("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  key("Delete");
  key("s",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  key("e",{ctrlKey:true});
  expect(calls("preview_article_delete")).toHaveLength(0);
  await load({extras:[]});
  key("Delete");
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(calls("preview_article_delete")).toHaveLength(0);
  expect(calls("delete_article_note")).toHaveLength(0);
});

test("F16 confirmed Delete advances to the next then previous and empty state",async()=>{
  await load();
  key("2",{ctrlKey:true});
  await ask();
  await accept();
  expect(selected()).toBe("c");
  expect(calls("delete_article_note")).toEqual([{
    project:data.project,rootId:"cap",id:"b",version:"b-1",action:"delete",token:"preview-b",
  }]);
  await ask();
  await accept();
  expect(selected()).toBe("a");
  await ask();
  await accept();
  expect(find("#document-tabs [role=tab]")).toBeNull();
  expect(find("#reader-note-add").hidden).toBe(false);
  expect(find("#statement .original").textContent).toBe(data.doc.text);
  expect(calls("delete_article_note").map(x=>x.id)).toEqual(["b","c","a"]);
  expect(closes()).toHaveLength(0);
  key("t",{ctrlKey:true});
  await vi.waitFor(()=>expect(selected()).toBe("new"));
});

test("F16 shared deletion warns about affected owners and marks references as deleted",async()=>{
  await load();
  owners.push({id:"boost",name:"강화 효과"});
  await ask();
  expect(dialog().textContent).toContain("강화 효과");
  expect(dialog().textContent).toContain("삭제됨");
  await accept();
  expect(calls("delete_article_note")[0].action).toBe("delete");
  const missing={...extras[0],error:"삭제됨",body:"",contentVersion:""};
  await load({extras:[missing,{...extras[1],body:"참조 [[id:a|설계 자료]]"}],
    documents:[{id:"a",kind:"note",name:"설계 의도",file:"a.md",error:"삭제됨"}]});
  expect(selected()).toBe("b");
  const tab=find("#document-tabs [data-id=a]");
  expect(tab.textContent).toContain("삭제됨");
  tab.click();
  expect(selected()).toBe("b");
  expect(find(".markdown-host").textContent).toContain("설계 자료");
  expect(find(".markdown-host").textContent).toContain("삭제됨");
  expect(find(".markdown-host [data-doc-link=a]")).toBeNull();
  await load({extras:[missing]});
  expect(selected()).toBeUndefined();
  expect(find("#reader-note-add").hidden).toBe(false);
});

test("F16 reader history skips a shared note deleted from another window",async()=>{
  await load();
  key("2",{ctrlKey:true});
  key("3",{ctrlKey:true});
  expect(selected()).toBe("c");
  const gone={...extras[1],body:"",contentVersion:"",error:"삭제됨"};
  data={...data,revision:2,extras:[extras[0],gone,extras[2]],
    documents:[{id:"b",name:gone.title,kind:"note",file:gone.file,error:"삭제됨"}]};
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#document-tabs [data-id=b]").textContent).toContain("삭제됨"));
  expect(selected()).toBe("c");
  find("#article-back").click();
  expect(selected()).toBe("a");
  find("#article-forward").click();
  expect(selected()).toBe("c");
  key("Tab",{ctrlKey:true,shiftKey:true});
  expect(selected()).toBe("a");
  expect(calls("delete_article_note")).toHaveLength(0);
});

test("F16 an unreadable deletion record never redirects a link to a namesake",async()=>{
  const original={id:"old",kind:"note",name:"운전",file:"자료/운전.md"};
  const replacement={id:"new",kind:"note",name:"운전",file:"신규/조건.md"};
  const body="[[운전]]과 [[id:old|기존 조건]]";
  await load({body,extras:[],documents:[{...original,error:"확인 불가"},replacement]});
  expect(find(".markdown-host [data-doc-link]")).toBeNull();
  expect(find(".markdown-host").textContent).not.toContain("삭제됨");
  data={...data,revision:2,documents:[{...original,error:"삭제됨"},replacement]};
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find(".markdown-host").textContent).toContain("삭제됨"));
  expect(find(".markdown-host [data-doc-link]")).toBeNull();
  data={...data,revision:3,documents:[original,replacement]};
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find(".markdown-host [data-doc-link=old]")?.textContent).toBe("기존 조건"));
  expect(find(".markdown-host [data-doc-link=new]")).toBeNull();
});

test("F16 changes during confirmation and lost replies cannot remove a replacement",async()=>{
  await load();
  await ask();
  data={...data,revision:2,extras:[{...extras[0],contentVersion:"new-version",body:"변경됨"},...extras.slice(1)]};
  await accept();
  expect(calls("delete_article_note")).toHaveLength(0);
  expect(find(".markdown-host").textContent).toContain("변경됨");
  await ask();
  remove=args=>{publish(args);throw Error("응답 유실");};
  await accept();
  expect(calls("delete_article_note")).toHaveLength(1);
  expect(selected()).toBe("b");
  expect(find("#document-tabs [data-id=a]")).toBeNull();
  expect(find(".markdown-host").textContent).toContain("운전 조건 본문");
});

test("F16 standalone deletion closes its reader and legacy deletion only clears prose",async()=>{
  await load({extras:[],body:"이전 설계 설명"});
  const title=data.doc.name;
  await ask();
  expect(dialog().textContent).toContain("본문");
  await accept();
  expect(find("#document-title").textContent).toBe(title);
  expect(selected()).toBeUndefined();
  expect(closes()).toHaveLength(0);
  await load({doc:{id:"sole",kind:"note",name:"단독 문서",file:"s.md"},extras:[],body:"단독 본문"});
  owners=[];
  await ask();
  await accept();
  await vi.waitFor(()=>expect(closes()).toEqual([{action:"close"}]));
  expect(calls("delete_article_note").at(-1).id).toBe("sole");
});

test("F16 failed or repeated confirmations never delete another tab",async()=>{
  await load();
  const delayed=Promise.withResolvers();
  remove=()=>delayed.promise;
  await ask();
  confirm().click();
  confirm().click();
  key("Delete",{repeat:true});
  await vi.waitFor(()=>expect(calls("delete_article_note")).toHaveLength(1));
  delayed.reject(Error("문서가 변경되었습니다."));
  await vi.waitFor(()=>expect(find("#reader-note-error").textContent).toContain("변경"));
  expect(calls("delete_article_note")).toHaveLength(1);
  expect(selected()).toBe("a");
  expect(closes()).toHaveLength(0);
});
