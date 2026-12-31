import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";
const ipc=mount("article.html","reader-f08");
test("F08 the reader alternates body edits and pin changes, retaining failed undo",async()=>{
  Range.prototype.getClientRects ||= ()=>[];
  Range.prototype.getBoundingClientRect ||= ()=>new DOMRect();
  HTMLElement.prototype.scrollIntoView ||= ()=>{};
  let bridge;
  const messages=[];
  vi.stubGlobal("BroadcastChannel",class {
    constructor(name) { if(name.includes(".favorites.")) bridge=this; }
    postMessage(m) { messages.push(m); }
    close() {}
  });
  const detail={project:"F08",revision:1,contentVersion:"v1",body:"기존",doc:{id:"c",kind:"relation",name:"상한",file:"c.md",nodes:[],text:"조건"},
    html:"<p>기존</p>",related:[],nodes:[],extras:[],report:{state:"none",issues:[],checks:{}}};
  let conflict=false;
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article") return args.revision ? null : detail;
    if(cmd==="save_article_body" || cmd==="travel_article_body"){
      if(conflict) throw Error("원본 변경");
      const body=cmd==="save_article_body" ? args.body : args.redo ? "수정" : "기존";
      return {ticket:"document",detail:{...detail,revision:2,contentVersion:"v2",body,html:"<p>"+body+"</p>"}};
    }
    return null;
  });
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".markdown-host")).toBeTruthy());
  const receive=msg=>bridge.onmessage({data:{label:"reader-f08",...msg}});
  receive({type:"state",keys:[],revision:1});
  const key=k=>document.body.dispatchEvent(new KeyboardEvent("keydown",{key:k,ctrlKey:true,bubbles:true,cancelable:true}));
  key("z"); expect(messages.some(m=>m.type==="undo")).toBe(false);
  find("#body-edit").click();
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  const input=find(".cm-content");
  expect(input.textContent).toBe("기존");
  const clipboard={readText:vi.fn().mockResolvedValue("수정")};
  Object.defineProperty(navigator,"clipboard",{value:clipboard,configurable:true});
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"a",ctrlKey:true,bubbles:true,cancelable:true}));
  input.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
  find("#reader-menu [data-menu=paste]").click();
  await vi.waitFor(()=>expect(input.textContent).toBe("수정"));
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"f",ctrlKey:true,bubbles:true,cancelable:true}));
  expect(document.activeElement).toBe(find("#palette-query"));
  find("#palette-query").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  expect(document.activeElement).toBe(input);
  expect(input.textContent).toBe("수정");
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}));
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:"F08"});
  expect(input.textContent).toBe("수정");
  await vi.waitFor(()=>expect(ipc).toHaveBeenCalledWith("save_article_body",expect.objectContaining({body:"수정"})));
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  expect(find(".cm-content")).toBe(input);
  find("#body-edit").click();
  await vi.waitFor(()=>expect(find(".cm-content")).toBeNull());
  await vi.waitFor(()=>expect(find(".markdown-host").textContent).toContain("수정"));
  expect(ipc.mock.calls.find(c=>c[0]==="save_article_body")[1]).toMatchObject({project:"F08",id:"c",version:"v1",body:"수정"});
  receive({type:"state",keys:[],revision:2});
  expect(find("#article-star").hidden).toBe(true);
  key("d");
  key("z");
  find("#body-edit").click();
  expect(find(".cm-content")).toBeNull();
  expect(messages.at(-1)).toMatchObject({type:"toggle",expected:false});
  expect(ipc.mock.calls.filter(c=>c[0]==="save_article_body")).toHaveLength(1);
  receive({type:"record",token:"a",command:"고정 추가"});
  key("z");expect(messages.at(-1)).toMatchObject({type:"undo",token:"a"});
  receive({type:"applied",token:"a",redo:false});
  await vi.waitFor(()=>expect(find("#work-notice").textContent).toContain("고정 추가"));
  conflict=true;
  key("z");
  await vi.waitFor(()=>expect(find("#work-notice").textContent).toContain("보류"));
  expect(ipc.mock.calls.find(c=>c[0]==="travel_article_body")[1]).toEqual({project:"F08",ticket:"document",redo:false});
  expect(find(".markdown-host").textContent).toContain("수정");
  conflict=false;
  key("z");
  await vi.waitFor(()=>expect(find(".markdown-host").textContent).toContain("기존"));
  key("y");
  await vi.waitFor(()=>expect(find(".markdown-host").textContent).toContain("수정"));
  expect(find("#work-notice").textContent).toMatch(/^다시 실행\s*본문 수정$/);
  conflict=true;
  key("z");
  await vi.waitFor(()=>expect(find("#work-notice button")).toBeTruthy());
  find("#work-notice button").click();
  await vi.waitFor(()=>expect(ipc.mock.calls).toContainEqual(["release_article_edit",{ticket:"document"}]));
  expect(find("#work-undo").disabled).toBe(true);
});
