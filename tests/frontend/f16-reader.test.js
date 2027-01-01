import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import CM from "../../src/markdown/vendor/codemirror.min.js";
import { mountPage, find } from "./page-fixture.js";

const ipc = mountPage("article.html", "reader-f16");
const events = [];
const channels=new Map();
let data, read, write, navigate, clipboard;
vi.stubGlobal("BroadcastChannel",class {
  constructor(name){this.name=name;channels.set(name,this);}
  postMessage(m) { events.push(m); }
  close() {channels.delete(this.name);}
});
vi.stubGlobal("__RULEGRAPH_CAPTION__", "상세");
HTMLDialogElement.prototype.showModal ||= function () { this.open=true; };
HTMLDialogElement.prototype.close ||= function () { this.open=false; };
Range.prototype.getClientRects ||= () => [];
Range.prototype.getBoundingClientRect ||= () => new DOMRect();
HTMLElement.prototype.scrollIntoView ||= () => {};
const key=(key,opts={})=>document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,ctrlKey:true,...opts}));
const context=el=>el.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
const select=id=>find('#document-tabs [data-id="'+id+'"]');
const tab=()=>find("#document-tabs [aria-selected=true]")?.dataset.id;
const command=(name)=>ipc.mock.calls.filter(([cmd])=>cmd===name).map(([,args])=>args);
const refresh=()=>window.dispatchEvent(new Event("focus"));
const close=()=>window.dispatchEvent(new CustomEvent("finish-body-edit",{detail:"reader"}));
const discardDraft=()=>{
  expect(find("#body-compare").hidden).toBe(false);
  find("#body-compare").click();
  expect(find("#reader-conflict").open).toBe(true);
  find("#compare-discard").click();
};
const editor=()=>CM.EditorView.findFromDOM(find(".cm-content"));
function publish({id,body}){
  const revision=data.revision+1,contentVersion=id+revision;
  const patch=id===data.doc.id ? {body,contentVersion} :
    {extras:data.extras.map(x=>x.id===id?{...x,body,contentVersion}:x)};
  data={...data,...patch,revision};
  return {ticket:"edit-"+revision,id,detail:data,contentVersion};
}
const paste=async text=>{
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  const pasted=Promise.withResolvers();
  clipboard.readText.mockReturnValueOnce(pasted.promise);
  context(find(".cm-content"));
  find("#reader-menu [data-menu=paste]").click();
  // The menu awaits this same read first. Assert its edit in the same turn,
  // without racing the autosave timer while polling for the pasted text.
  pasted.resolve(text);
  await pasted.promise;
  expect(find(".cm-content").textContent).toContain(text);
};
const title=()=>find("#document-title").textContent;
const query=text=>{
  const input=find("#palette-query");
  input.value=text;
  input.dispatchEvent(new Event("input",{bubbles:true}));
};
const pressPointer=el=>{
  for(const type of ["pointerdown","pointerup","click"])
    el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,button:0,detail:1}));
};
beforeEach(async()=>{
  channels.clear();
  clipboard={readText:vi.fn(),writeText:vi.fn().mockResolvedValue(undefined)};
  Object.defineProperty(navigator,"clipboard",{value:clipboard,configurable:true});
  data={
    project:"f16", revision:1, appZoom:100,
    doc:{id:"c",kind:"relation",file:"c.md",name:"출력 상한",text:"증기터빈의 총출력과 증기의 총출력",nodes:["s","t"]},
    body:"기본 **공급망**", bodyStart:9, contentVersion:"c1", runs:[{line:9,column:1,text:"기본 "}],
    nodes:[{id:"s",name:"증기",kind:"node"},{id:"t",name:"증기터빈",kind:"node",value:"130 kW"}],
    report:{state:"complete",issues:[{targets:["c"],kind:"violation",related:[],message:"초과",evidence:"130 kW > 125 kW"}],
      checks:{c:{status:"failed"}}},related:[],
    extras:[{id:"sim",kind:"note",title:"계산",file:"sim.md",body:"공급망과 공급망",bodyStart:8,
      contentVersion:"s1",runs:[{text:"공급망과 공급망",line:8,column:1}]}],
    readerWidths:{panel:300,document:620},
  };
  data.documents=[data.doc,...data.nodes,{id:"sim",kind:"note",name:"계산",file:"sim.md"}];
  let first=true;
  read=args=>{const force=first;first=false;return !force && args.revision===data.revision ? null : data;};
  write=()=>{throw Error("권한 없음");};
  navigate=args=>({...data,doc:data.nodes.find(n=>n.id===args.id),body:"노드 설명",extras:[]});
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article")return read(args);
    if(cmd==="save_article_body")return write(args);
    if(cmd==="article_embed")return args.id==="c" ? {...data,...data.doc} : data.extras.find(x=>x.id===args.id);
    if(cmd==="navigate_article")return navigate(args);
    return null;
  });
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(title()).toBe(data.doc.name));
  events.length=0;
});

test("F16 claim links and menus preserve node identity and the shared warning icon",async()=>{
  const {ic}=await import("../../src/common.js");
  const icon=document.createElement("span");
  icon.innerHTML=ic("warn");
  expect(find("#reader-verdict").innerHTML).toBe(icon.innerHTML);
  expect(find("#reader-verdict").getAttribute("aria-label")).toBe("위반");
  const turbine=find(".original [data-doc-link=t]");
  expect(turbine.textContent).toBe("증기터빈");
  expect(turbine.title).toContain("130 kW");
  expect(find(".original [data-doc-link=s]").textContent).toBe("증기");
  context(find("#statement .original"));
  expect(find("#reader-menu [data-menu=codex]")).toBeTruthy();
  context(turbine);
  expect([...document.querySelectorAll("#reader-menu button")].map(el=>el.dataset.menu)).toEqual(["current","new"]);
  expect(command("open_article")).toEqual([]);
  find("#reader-menu [data-menu=new]").click();
  expect(command("open_article")).toEqual([{id:"t",project:data.project,node:true}]);
  select("sim").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  expect(command("open_article").at(-1)).toEqual({id:"sim",project:data.project});
  expect(tab()).toBe("c");
  turbine.click();
  await vi.waitFor(()=>expect(title()).toBe("증기터빈"));
  expect(command("navigate_article")).toEqual([{id:"t",from:"c",project:data.project}]);
});

test("F16 tab search preserves context and restores history after image layout",async()=>{
  find(".facts details").open=true;
  find(".reading").scrollTop=97;
  find(".reading").focus();
  key("f");
  const input=find("#palette-query");
  input.value="공급망";
  input.dispatchEvent(new Event("input"));
  expect(find("#palette-count").textContent).toContain("3건");
  expect(find("[data-result=sim]").textContent).toContain("8행");
  expect(document.querySelectorAll("[data-result=sim]")).toHaveLength(2);
  expect(find("[data-result=sim] [data-more]")).toBeNull();
  expect(tab()).toBe("sim");
  key("ArrowDown",{ctrlKey:false});
  expect(find("[data-result=sim][aria-selected=true]").textContent).toContain("2 / 2");
  key("Enter",{ctrlKey:false,isComposing:true});
  expect(find("#palette-popup").hidden).toBe(false);
  expect(find("#article-back").disabled).toBe(true);
  expect(events.filter(x=>x.type==="visit" || x.type==="record")).toEqual([]);
  key("Enter",{ctrlKey:false});
  expect(tab()).toBe("sim");
  expect(document.activeElement).toBe(find(".reading"));
  expect(find(".facts details").open).toBe(true);
  key("Escape",{ctrlKey:false});
  find("#article-back").click();
  expect(tab()).toBe("c");
  const pane=find(".reading");
  pane.scrollTop=0;
  const image=document.createElement("img");
  find(".markdown-host").prepend(image);
  image.dispatchEvent(new Event("load"));
  await vi.waitFor(()=>expect(pane.scrollTop).toBe(97));
  key("Tab",{shiftKey:true});
  expect(tab()).toBe("sim");
  key("Tab");
  expect(tab()).toBe("c");
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["sim","sim","c"]);
  expect(command("navigate_article")).toHaveLength(0);
  key("f");
  input.value="총출력";
  input.dispatchEvent(new Event("input"));
  const mentions=[...document.querySelectorAll("[data-result=c]")];
  expect(mentions).toHaveLength(2);
  mentions[1].click();
  const hits=[...document.querySelectorAll(".original .palette-hit")];
  expect(hits.map(m=>m.textContent)).toEqual(["총출력","총출력"]);
  expect(hits[1].previousSibling.textContent).toBe(" ");
  expect(hits[1].previousElementSibling.textContent).toBe("증기의");
  expect(find(".facts #palette-evidence")).toBeNull();
  key("Escape",{ctrlKey:false});
  expect(find(".original .palette-hit")).toBeNull();
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  expect(command("set_article_editing").at(-1)).toEqual({editing:true});
  window.dispatchEvent(new CustomEvent("finish-body-edit",{detail:"folder"}));
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toEqual({action:"folder",proceed:true}));
  expect(command("set_article_editing").at(-1)).toEqual({editing:false});
  expect(find("#reader-close, dialog[open]")).toBeNull();
});

test("F16 search previews inactive drafts without a visit and restores editor selection on Escape",async()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  data={...data,revision:2,extras:[{...data.extras[0],title:"계산 비교",body:"공급망과 공급망\n\n[[id:t]]"}]};
  refresh();
  await vi.waitFor(()=>expect(select("sim").textContent).toContain("계산 비교"));
  select("sim").click();
  key("e");
  await paste("제작비");
  key("s");
  await vi.waitFor(()=>expect(find("#body-retry").hidden).toBe(false));
  select("c").click();
  await paste("초안");
  key("s");
  await vi.waitFor(()=>expect(select("c").textContent).toContain("자동 저장 실패"));
  const reading=find(".reading");
  reading.scrollTop=61;
  find(".facts").scrollTop=19;
  events.length=0;
  key("f");
  query("제작비");
  expect(document.querySelectorAll("[data-result=sim]")).toHaveLength(1);
  expect(find(".markdown-host").dataset.matchLine).toBe("8");
  expect(tab()).toBe("sim");
  expect(find(".cm-content").textContent).toContain("제작비");
  expect(document.activeElement).toBe(find("#palette-query"));
  const link=find(".cm-content [data-doc-link=t]");
  expect(link?.textContent).toBe("증기터빈");
  query("터빈");
  expect([...(CSS.highlights.get("rulegraph-reader-find") || [])].map(r=>r.toString())).toEqual(["터빈"]);
  expect(find(".cm-content [data-doc-link=t]")).toBe(link);
  key("Escape",{ctrlKey:false});
  expect(tab()).toBe("c");
  expect([reading.scrollTop,find(".facts").scrollTop]).toEqual([61,19]);
  expect(document.activeElement).toBe(find(".cm-content"));
  expect(events.filter(x=>["record","visit"].includes(x.type))).toEqual([]);
  expect(command("save_article_body").map(x=>x.id)).toEqual(["sim","c"]);
  write=publish;
  await paste("유지");
  expect(find(".cm-content").textContent).toContain("초안유지기본");
  key("f");
  query("초안유지");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toContain("초안유지");
  key("Escape",{ctrlKey:false});
  key("Tab");
  expect(find(".cm-content").textContent).toContain("제작비");
  find("#body-retry").click();
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
});

test("F16 search commits one visit across previews and keeps Ctrl Tab on the real history",()=>{
  find(".reading").focus();
  const node=find(".original [data-doc-link=t]");
  const inline=find(".markdown-host strong").firstChild;
  key("f");
  query("증기터빈의 총출력");
  expect(find(".original [data-doc-link=t]")).toBe(node);
  expect([...document.querySelectorAll(".original .palette-hit")].map(m=>m.textContent).join("")).toBe("증기터빈의총출력");
  query("공급망");
  expect(tab()).toBe("sim");
  query("기본");
  expect(tab()).toBe("c");
  query("계산");
  expect(tab()).toBe("sim");
  expect(events.filter(x=>x.type==="visit")).toEqual([]);
  expect(find("#article-back").disabled).toBe(true);
  find("[data-result=sim]").click();
  expect(find("#palette-popup").hidden).toBe(true);
  expect(events.filter(x=>x.type==="record").map(x=>x.text)).toEqual(["계산"]);
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["sim"]);
  key("Escape",{ctrlKey:false});
  expect(tab()).toBe("sim");
  find("#article-back").click();
  expect(tab()).toBe("c");
  expect(find("#article-back").disabled).toBe(true);
  expect(find("#article-forward").disabled).toBe(false);
  key("f");
  query("계산");
  key("Escape",{ctrlKey:false});
  expect(find("#article-forward").disabled).toBe(false);
  expect(find(".markdown-host strong").textContent).toBe(inline.textContent);
  key("f");
  query("계산");
  key("Tab");
  expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  expect(tab()).toBe("sim");
  expect(find("#article-forward").disabled).toBe(true);
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["sim","sim"]);
  find("#article-back").click();
  expect(tab()).toBe("c");
  expect(find("#article-back").disabled).toBe(true);
  key("f");
  query("계산");
  expect(tab()).toBe("sim");
  key("2",{code:"Digit2"});
  expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  expect(tab()).toBe("sim");
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["sim","sim","sim"]);
  find("#article-back").click();
  expect(tab()).toBe("c");
  key("f");
  query("계산");
  pressPointer(select("sim"));
  expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  expect(tab()).toBe("sim");
  expect(events.filter(x=>x.type==="record").map(x=>x.text)).toEqual(["계산"]);
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["sim","sim","sim","sim"]);
  find("#article-back").click();
  expect(tab()).toBe("c");

  // Looking at another tab must not discard a pending favorite repair.
  const pins=channels.get("rulegraph.favorites."+data.project);
  const receive=message=>pins.onmessage({data:message});
  receive({type:"state",revision:data.revision,keys:[],pinRevision:3});
  receive({type:"locate",item:{kind:"position",id:"c",lost:true,point:{line:18,column:3}}});
  const span=find(".markdown-host [data-md-from]");
  document.getSelection().collapse(span.firstChild,1);
  span.click();
  expect(find("#position-state").textContent).toContain("새 위치를 확인하세요");
  key("f");
  query("계산");
  expect(tab()).toBe("sim");
  key("Escape",{ctrlKey:false});
  expect(tab()).toBe("c");
  expect(find("#repair-cancel").hidden).toBe(false);
  expect(find("#position-state").textContent).toContain("새 위치를 확인하세요");
  expect(events.some(x=>x.type==="repair")).toBe(false);
  find("#position-star").click();
  expect(events.find(x=>x.type==="repair")).toMatchObject({
    key:JSON.stringify(["position","c",18,3]),item:{id:"c",point:{line:9,column:2}},
  });
  receive({type:"record",label:"reader-f16",token:"repaired",command:"위치 수정"});
  receive({type:"repaired"});
  expect(find("#repair-cancel").hidden).toBe(true);
});

test("F16 search keeps input focus and IME selection across reading and editing previews",async()=>{
  const input=find("#palette-query"),selection=document.getSelection();
  const pins=channels.get("rulegraph.favorites."+data.project);
  pins.onmessage({data:{type:"state",revision:data.revision,keys:[],pinRevision:1}});
  const span=find(".markdown-host [data-md-from]");
  selection.collapse(span.firstChild,1);
  span.click();
  expect(find("#position-state").textContent).toContain("9행 2열");
  selection.setBaseAndExtent(span.firstChild,2,span.firstChild,0);
  const type=(text,kind="insertText")=>{
    expect(document.activeElement).toBe(input);
    const start=input.selectionStart-(kind==="deleteContentBackward"?1:0);
    input.setRangeText(text,start,input.selectionEnd,"end");
    input.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:kind,data:text,isComposing:kind==="insertCompositionText"}));
  };
  const compose=(phase,data)=>input.dispatchEvent(new CompositionEvent("composition"+phase,{bubbles:true,data}));
  for(const editing of [false,true]){
    if(editing){
      key("e");
      await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
    }
    key("f");
    const blur=vi.fn();
    input.addEventListener("blur",blur);
    // jsdom keeps input selection independent of document Selection. WebView2
    // can lose the native insertion point even if activeElement stays put.
    const clear=vi.spyOn(selection,"removeAllRanges"),restore=vi.spyOn(selection,"setBaseAndExtent");
    try{
      type("기본");
      input.setSelectionRange(0,2,"backward");
      compose("start","");
      compose("update","공급망");
      expect(tab()).toBe("sim");
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      expect([input.value,input.selectionStart,input.selectionEnd,input.selectionDirection]).toEqual(["기본",0,2,"backward"]);
      type("공급망","insertCompositionText");
      compose("end","공급망");
      type("과");
      expect(find(".markdown-host").dataset.matchLine).toBe("8");
      type("9");
      expect(tab()).toBe("c");
      key("Backspace",{ctrlKey:false});
      type("","deleteContentBackward");
      expect(tab()).toBe("sim");
      expect([input.value,input.selectionStart,input.selectionEnd]).toEqual(["공급망과",4,4]);
      expect(document.activeElement).toBe(input);
      expect(blur).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(restore).not.toHaveBeenCalled();
      expect(events.filter(e=>["record","visit"].includes(e.type))).toEqual([]);
      if(editing){
        key("Enter",{ctrlKey:false});
        expect(blur).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(find(".cm-content"));
        expect(editor().state.selection.main).toMatchObject({anchor:4,head:4});
      }
    }finally{
      input.removeEventListener("blur",blur);
      clear.mockRestore();
      restore.mockRestore();
    }
    key("Escape",{ctrlKey:false});
    if(!editing){
      expect(tab()).toBe("c");
      expect([selection.toString(),selection.anchorOffset,selection.focusOffset]).toEqual(["기본",2,0]);
      expect(find("#position-state").textContent).toContain("9행 2열");
      expect(document.activeElement).toBe(find(".markdown-host"));
    }else{
      expect(tab()).toBe("sim");
      expect(document.activeElement).toBe(find(".cm-content"));
      expect(find(".cm-content").textContent).toBe(data.extras[0].body);
      expect(events.filter(e=>e.type==="record").map(e=>e.text)).toEqual(["공급망과"]);
      expect(events.filter(e=>e.type==="visit").map(e=>e.id)).toEqual(["sim"]);
      key("e");
    }
  }
});

test("F16 confirming a reader search restores the idle frame and keeps the matched text highlighted",()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  const style=document.createElement("style");
  style.textContent=readFileSync(resolve(import.meta.dirname,"../../src/palette.css"),"utf8")+
    "#rg-workbench{--stroke:gray;--hair:1px solid var(--stroke)}";
  document.head.append(style);
  const border=()=>getComputedStyle(find(".palette-line")).borderBottomColor;
  const idle=border();
  try{
    find(".reading").focus();
    for(const click of [false,true]){
      key("f");
      query("공급망");
      expect(document.activeElement).toBe(find("#palette-query"));
      expect(border()).not.toBe(idle);
      if(click)find("[data-result=sim]").click();
      else key("Enter",{ctrlKey:false});
      expect(document.activeElement).toBe(find(".reading"));
      expect(find("#palette-popup").hidden).toBe(true);
      expect(find("#palette-query").value).toBe("공급망");
      expect([...CSS.highlights.get("rulegraph-reader-find")].map(r=>r.toString())).toEqual(["공급망","공급망"]);
      expect(border()).toBe(idle);
    }
  }finally{
    key("Escape",{ctrlKey:false});
    style.remove();
  }
});

test("F16 confirmed search places the caret after the exact occurrence and typing stays in the editor",async()=>{
  write=publish;
  find(".reading").focus();
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  key("f");
  query("공급망");
  key("ArrowDown",{ctrlKey:false});
  expect(document.activeElement).toBe(find("#palette-query"));
  expect(tab()).toBe("sim");
  key("Enter",{ctrlKey:false});
  expect(find("#palette-popup").hidden).toBe(true);
  expect(document.activeElement).toBe(find(".cm-content"));
  const last=data.extras[0].body.length;
  expect(editor().state.selection.main).toMatchObject({anchor:last,head:last});
  expect(command("save_article_body")).toHaveLength(0);
  editor().dispatch(editor().state.replaceSelection(" 확인"));
  await vi.waitFor(()=>expect(data.extras[0].body).toBe("공급망과 공급망 확인"));
  expect(document.activeElement).toBe(find(".cm-content"));
  expect(find("#palette-popup").hidden).toBe(true);
  expect(editor().state.selection.main.head).toBe(last+3);
  key("f");
  query("공급망");
  find("[data-result=c] .palette-snippet").click();
  expect(document.activeElement).toBe(find(".cm-content"));
  expect(tab()).toBe("c");
  const to=data.body.indexOf("공급망")+3;
  expect(editor().state.selection.main).toMatchObject({anchor:to,head:to});
  editor().dispatch(editor().state.replaceSelection(" 확장"));
  await vi.waitFor(()=>expect(data.body).toBe("기본 **공급망 확장**"));
  expect(command("save_article_body").map(x=>x.id)).toEqual(["sim","c"]);
  expect(events.filter(e=>e.type==="visit").map(e=>e.id)).toEqual(["sim","c"]);
  key("e");
});

test("F16 a reading search remembers the clicked match for Ctrl E without starting an edit",async()=>{
  find(".reading").focus();
  key("f");
  query("ㄱㄱㅁ");
  const hits=document.querySelectorAll("[data-result=sim] .palette-snippet");
  expect(hits).toHaveLength(2);
  hits[0].click();
  expect(tab()).toBe("sim");
  expect(document.activeElement).toBe(find(".reading"));
  expect(find(".cm-content")).toBeNull();
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  expect(editor().state.selection.main).toMatchObject({anchor:3,head:3});
  expect(command("save_article_body")).toHaveLength(0);
  key("e");
});

test("F16 search preserves reading selection through Codex mode until deliberate dismissal",()=>{
  const input=find("#palette-query"),selection=document.getSelection();
  const swap=()=>key("Tab",{ctrlKey:false});
  for(const exit of ["draft","resume","click","confirm"]){
    find(".markdown-host").focus();
    const text=find(".markdown-host [data-md-from]").firstChild;
    selection.setBaseAndExtent(text,2,text,0);
    key("f");
    query("계산");
    expect(tab()).toBe("sim");
    const blur=vi.fn();
    input.addEventListener("blur",blur);
    swap();
    expect(tab()).toBe("c");
    expect(find("#command-palette").dataset.mode).toBe("codex");
    query("검토");
    if(exit==="resume" || exit==="confirm"){
      swap();
      expect(input.value).toBe("계산");
      expect(tab()).toBe("sim");
    }
    input.removeEventListener("blur",blur);
    expect(blur).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    if(exit==="click"){
      find(".reading").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));
      expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
      expect(selection.isCollapsed).toBe(true);
      continue;
    }
    if(exit==="confirm")key("Enter",{ctrlKey:false});
    key("Escape",{ctrlKey:false});
    expect(document.activeElement).toBe(find(".markdown-host"));
    expect(tab()).toBe(exit==="confirm"?"sim":"c");
    if(exit==="confirm")expect(selection.isCollapsed).toBe(true);
    else expect.soft([selection.toString(),selection.anchorOffset,selection.focusOffset],exit).toEqual(["기본",2,0]);
  }
});

test("F16 losing the search origin during a preview falls back to the root without a phantom visit",async()=>{
  const [original]=data.extras;
  const surviving={id:"fuel",kind:"note",title:"연료",file:"fuel.md",body:"보급 경로",bodyStart:3,contentVersion:"f1"};
  const setExtras=async extras=>{
    data={...data,revision:data.revision+1,extras,
      documents:[data.doc,...data.nodes,...extras.map(x=>({...x,name:x.title}))]};
    refresh();
    await vi.waitFor(()=>expect(!!select("fuel") && !!select("sim")===extras.includes(original)).toBe(true));
  };
  for(const action of ["formula","cancel","body"]){
    await setExtras([original,surviving]);
    find(".reading").scrollTop=83;
    select("sim").click();
    events.length=0;
    key("f");
    query("보급");
    expect(tab()).toBe("fuel");
    await setExtras([surviving]);
    expect(tab()).toBe("fuel");
    if(action==="formula"){
      query("130kW");
      expect(find(".facts .comparison .palette-hit")?.textContent).toBe("130");
      expect(tab()).toBe("c");
    }
    if(action!=="cancel")key("Enter",{ctrlKey:false});
    key("Escape",{ctrlKey:false});
    expect(events.filter(e=>e.type==="visit").map(e=>e.id)).toEqual(action==="body" ? ["fuel"] : []);
    expect(events.filter(e=>e.type==="record").map(e=>e.text)).toEqual(
      action==="body" ? ["보급"] : action==="formula" ? ["130kW"] : []);
    expect(find("#article-back").title).not.toContain(original.title);
    if(action==="body"){
      expect(tab()).toBe("fuel");
      find("#article-back").click();
    }
    expect(tab()).toBe("c");
    expect(find(".reading").scrollTop).toBe(83);
    expect(command("navigate_article")).toEqual([]);
  }
});

test("F16 confirmed matches keep the callout and position in reading and live editing",async()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  data={...data,revision:2,contentVersion:"c2",body:"## 검사\n\n> [!warning]- 접힘\n> 동시 가동 확인"};
  refresh();
  const callout=()=>find(".markdown-host details");
  await vi.waitFor(()=>expect(callout()?.open).toBe(false));
  const reading=find(".reading");
  reading.focus();
  for(const editing of [false,true]){
    if(editing){
      key("e");
      await vi.waitFor(()=>expect(find(".cm-content details")).toBeTruthy());
    }
    const fold=callout();
    expect(fold.open).toBe(false);
    reading.scrollTop=23;
    const move=vi.spyOn(HTMLElement.prototype,"scrollIntoView").mockImplementation(function(){
      // The popup obscures the line until confirmation. The final reveal
      // must use the available space after the popup has disappeared.
      if(fold.contains(this))reading.scrollTop=find("#palette-popup").hidden ? 117 : 173;
    });
    try{
      key("f");
      query("동시가동");
      expect(fold.open).toBe(true);
      expect(reading.scrollTop).toBe(173);
      expect([...CSS.highlights.get("rulegraph-reader-find")].map(r=>r.toString())).toEqual(["동시","가동"]);
      key("Escape",{ctrlKey:false});
      expect(fold.open).toBe(false);
      expect(reading.scrollTop).toBe(23);
      key("f");
      query("동시가동");
      if(editing)find("[data-result=c]").click();
      else key("Enter",{ctrlKey:false});
      expect(fold.open).toBe(true);
      expect(reading.scrollTop).toBe(117);
      if(editing){
        // A live caret inside the callout reveals its Markdown source.
        // Send the pointer to the mounted editor, not the old preview widget.
        const point=data.body.indexOf("가동")+2;
        expect(document.activeElement).toBe(find(".cm-content"));
        expect(editor().state.selection.main).toMatchObject({anchor:point,head:point});
        expect(editor().state.doc.toString()).toBe(data.body);
        const line=[...document.querySelectorAll(".cm-content .callout-source")].find(el=>el.textContent.includes("동시 가동"));
        expect(line).toBeTruthy();
        line.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));
        expect(line.isConnected).toBe(true);
        expect(editor().state.selection.main.head).toBe(point);
      }else{
        key("Escape",{ctrlKey:false});
        expect(callout()).toBe(fold);
        expect(fold.open).toBe(true);
      }
      expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
      expect(reading.scrollTop).toBe(117);
      expect(find("#article-back").disabled).toBe(true);
      expect(events.filter(x=>x.type==="visit")).toEqual([]);
      fold.open=false;
    }finally{move.mockRestore();}
  }
  find(".cm-content").focus();
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBeNull());
});

test("F16 closing a preview never retargets a draft action to another tab",async()=>{
  select("sim").click();
  key("e");
  await paste("계산초안");
  key("s");
  await vi.waitFor(()=>expect(select("sim").textContent).toContain("자동 저장 실패"));
  select("c").click();
  await paste("기본초안");
  key("s");
  await vi.waitFor(()=>expect(select("c").textContent).toContain("자동 저장 실패"));
  const writes=command("save_article_body");
  expect(writes.map(x=>x.id)).toEqual(["sim","c"]);
  const pressControl=selector=>{
    find(".cm-content").focus();
    key("f");
    query("계산초안");
    expect(tab()).toBe("sim");
    const button=find(selector);
    expect(button.hidden || button.disabled).toBe(false);
    pressPointer(button);
    expect(tab()).toBe("c");
    expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  };
  key("f");
  query("계산초안");
  expect(tab()).toBe("sim");
  find("#palette-tool").focus();
  key("s");
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(command("save_article_body")).toEqual(writes);
  key("e");
  expect(find(".cm-content").textContent).toContain("계산초안");
  key("Escape",{ctrlKey:false});
  key("f");
  query("계산초안");
  find("#body-retry").click();
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(tab()).toBe("c");
  expect(command("save_article_body")).toEqual(writes);
  pressControl("#body-retry");
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(command("save_article_body")).toEqual(writes);
  pressControl("#body-edit");
  expect(find(".cm-content").textContent).toContain("기본초안");
  data={...data,revision:2,contentVersion:"c2",extras:[{...data.extras[0],contentVersion:"s2"}]};
  refresh();
  await vi.waitFor(()=>expect(select("sim").getAttribute("aria-label")).toContain("원본 변경"));
  pressControl("#copy-draft");
  expect(clipboard.writeText).not.toHaveBeenCalled();
  pressControl("#body-compare");
  expect(find("#reader-conflict").open).toBe(false);
  find("#copy-draft").click();
  expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("기본초안"));
  discardDraft();
  discardDraft();
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
});

test("F16 editing retains drafts during navigation and guards clipboard races",async()=>{
  write=publish;
  data={...data,revision:2,body:data.body+"\n\n- [ ] 확인 전"};
  refresh();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]")).toBeTruthy());
  find(".markdown-host input[data-task]").click();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]").checked).toBe(true));
  expect(command("set_article_editing").at(-1)).toEqual({editing:true});
  await vi.waitFor(()=>expect(command("save_article_body")[0].body).toContain("- [x] 확인 전"));
  find(".markdown-host input[data-task]").click();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]").checked).toBe(false));
  await vi.waitFor(()=>expect(command("save_article_body")[1].body).toContain("- [ ] 확인 전"));
  await vi.waitFor(()=>expect(command("set_article_editing").at(-1)).toEqual({editing:false}));
  write=()=>{throw Error("권한 없음");};
  find(".reading").focus();
  key("e");
  await paste("작성중");
  await vi.waitFor(()=>expect(select("c").getAttribute("aria-label")).toContain("자동 저장 실패"));
  key("f");
  const input=find("#palette-query");
  input.value="작성중";
  input.dispatchEvent(new Event("input"));
  expect(find("[data-result=c]")).toBeTruthy();
  key("Escape",{ctrlKey:false});
  expect(document.activeElement).toBe(find(".cm-content"));
  const later=Promise.withResolvers();
  clipboard.readText.mockReturnValueOnce(later.promise);
  context(find(".cm-content"));
  find("#reader-menu [data-menu=paste]").click();
  key("Tab");
  later.resolve("버리기");
  await later.promise;
  expect(tab()).toBe("sim");
  expect(find(".cm-content").textContent).not.toContain("버리기");
  key("Tab");
  key("e");
  expect(find(".markdown-host").textContent).toContain("작성중");
  expect(find(".markdown-host").textContent).not.toContain("버리기");
  expect(command("save_article_body")).toHaveLength(3);
  expect(command("save_article_body").at(-1).body).not.toContain("버리기");
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  read=()=>{throw Error("폴더 오류");};
  refresh();
  await vi.waitFor(()=>expect(find(".cm-content")).toBeNull());
  expect(find("#body-edit").disabled).toBe(true);
  expect(find(".markdown-host input[data-task]")?.disabled).toBe(true);
  expect(find(".markdown-host").textContent).toContain("작성중");
  read=()=>data;
  refresh();
  await vi.waitFor(()=>expect(find(".cm-content")?.textContent).toContain("작성중"));
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:false}));
  expect(find("dialog[open]")).toBeNull();
  expect(find("#body-message").textContent).toContain("권한 없음");
  discardDraft();
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
});

test("F16 save protects late edits and pending confirmation before close",async()=>{
  select("sim").click();
  key("e");
  const saving=Promise.withResolvers();
  // While the write is published the forced refresh cannot supply a new
  // snapshot yet, even if the reader poll fires before the next command.
  const available=read;
  read=()=>null;
  write=()=>saving.promise;
  await paste("초안");
  key("s");
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  const request=command("save_article_body")[0];
  expect(request).toMatchObject({id:"sim",version:"s1",project:data.project});
  await paste("추가");
  saving.resolve({ticket:"one",detail:null,id:"sim",contentVersion:null,expectedVersion:"s2"});
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
  data={...data,revision:2,extras:[{...data.extras[0],body:request.body,contentVersion:"s2"}]};
  read=available;
  write=()=>{throw Error("권한 없음");};
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("권한 없음"));
  expect(command("save_article_body")).toHaveLength(2);
  expect(find(".cm-content").textContent).toContain("추가");
  expect(command("save_article_body").at(-1)).toMatchObject({version:"s2",id:"sim"});
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:false}]));
  expect(find("dialog[open]")).toBeNull();
  expect(find("#body-retry").hidden).toBe(false);
  expect(command("set_article_editing").at(-1)).toEqual({editing:true});
  write=args=>{
    data={...data,revision:3,extras:[{...data.extras[0],body:args.body,contentVersion:"s3"}]};
    return {ticket:"second",id:"sim",detail:data,contentVersion:"s3"};
  };
  find("#body-retry").click();
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  expect(data.extras[0].body).toBe("초안추가공급망과 공급망");
  read=()=>null;
  write=()=>({ticket:"third",id:"sim",detail:null,contentVersion:null,expectedVersion:"s4"});
  await paste("!");
  expect(find(".cm-content").textContent).toBe("초안추가!공급망과 공급망");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toHaveLength(2));
  expect(command("finish_article_edit")[1].proceed).toBe(false);
  data={...data,revision:4,extras:[{...data.extras[0],body:"다른 창이 나중에 저장",contentVersion:"s5"}]};
  read=available;
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("원본 변경"));
  expect(find(".cm-content").textContent).toContain("초안추가!");
  expect(command("save_article_body")).toHaveLength(4);
  find("#body-compare").click();
  expect(find("#reader-conflict").textContent).toContain("다른 창이 나중에 저장");
  find("#compare-discard").click();
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
});

test("F16 conflicts retain inactive drafts with explicit recovery and discard",async()=>{
  select("sim").click();
  key("e");
  await paste("보존");
  select("c").click();
  data={...data,revision:2,extras:[{...data.extras[0],body:"다른 창",contentVersion:"s2"}]};
  refresh();
  await vi.waitFor(()=>expect(select("sim").getAttribute("aria-label")).toContain("원본 변경"));
  select("sim").click();
  expect(find(".cm-content").textContent).toContain("보존");
  expect(key("s")).toBe(false);
  expect(command("save_article_body")).toHaveLength(0);
  find("#body-compare").click();
  expect(find("#reader-conflict").textContent).toContain("다른 창");
  expect(find("#reader-conflict").textContent).toContain("보존");
  find("#compare-cancel").click();
  select("c").click();
  data={...data,revision:3,extras:[],documents:data.documents.filter(x=>x.id!=="sim")};
  // Ctrl+S on a conflicted draft must not suppress the next focus read.
  const reads=command("read_article").length;
  refresh();
  expect(command("read_article").slice(reads)).toEqual([{revision:2}]);
  await vi.waitFor(()=>expect(select("sim").getAttribute("aria-label")).toContain("확인 불가"));
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:false}]));
  expect(find("dialog[open]")).toBeNull();
  expect(find("#body-message").textContent).toContain("계산");
  select("sim").click();
  find("#copy-draft").click();
  await vi.waitFor(()=>expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("보존")));
  discardDraft();
  expect(select("sim")).toBeNull();
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
  expect(command("save_article_body")).toHaveLength(0);
});

test("F16 autosave preserves the live editor and serializes edits across tabs",async()=>{
  const first=Promise.withResolvers();
  write=args=>command("save_article_body").length===1 ? first.promise : publish(args);
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  editor().dispatch({changes:{from:0,insert:"설"},selection:{anchor:1}});
  editor().dispatch({changes:{from:1,insert:"계"},selection:{anchor:2}});
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  const request=command("save_article_body")[0];
  expect(request).toEqual({project:data.project,id:"c",version:"c1",body:"설계기본 **공급망**"});
  editor().dispatch({changes:{from:2,insert:" 중"},selection:{anchor:4,head:0}});
  key("2",{code:"Digit2"});
  expect(tab()).toBe("sim");
  const view=editor();
  view.dispatch({changes:{from:0,insert:"[[증기"},selection:{anchor:4}});
  await vi.waitFor(()=>expect(find(".document-completion").hidden).toBe(false));
  const completion=find(".document-completion");
  expect(command("save_article_body")).toHaveLength(1);
  first.resolve(publish(request));
  await vi.waitFor(()=>expect(document.querySelectorAll(".draft-dot")).toHaveLength(0));
  expect(command("save_article_body")).toHaveLength(3);
  expect(command("save_article_body").slice(1)).toEqual(expect.arrayContaining([
    {project:data.project,id:"c",version:"c2",body:"설계 중기본 **공급망**"},
    {project:data.project,id:"sim",version:"s1",body:"[[증기공급망과 공급망"},
  ]));
  expect(editor()).toBe(view);
  expect(document.activeElement).toBe(view.contentDOM);
  expect(view.state.selection.main.head).toBe(4);
  expect(find(".document-completion")).toBe(completion);
  expect(completion.hidden).toBe(false);
  key("Escape",{ctrlKey:false});
  key("z");
  expect(view.state.doc.toString()).toBe("공급망과 공급망");
  key("1",{code:"Digit1"});
  expect(editor().state.selection.main).toMatchObject({anchor:4,head:0});
  expect(editor().state.doc.toString()).toBe("설계 중기본 **공급망**");
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
  expect(data.extras[0].body).toBe("공급망과 공급망");
});

test("F16 first autosave detaches legacy prose without replacing the live editor",async()=>{
  const {articleParts}=await import("../../src/reader-history.js");
  const original=data.body;
  const writing=Promise.withResolvers();
  write=()=>writing.promise;
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const view=editor(),menu=find(".document-completion");
  view.dispatch({changes:{from:0,insert:"[[증기\n\n[[id:primary]]\n\n"},selection:{anchor:4}});
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  const request=command("save_article_body")[0];
  expect(request).toMatchObject({id:"c",version:"c1"});
  expect(view.contentDOM.querySelector(".cm-line").dataset.k).toBe("row-9");
  expect(find(".cm-content [data-doc-link=primary]")).toBeNull();
  const highlight=()=>menu.querySelector('[aria-selected="true"] span')?.textContent;
  await vi.waitFor(()=>expect(highlight()).toBe("증기"));
  key("ArrowDown",{ctrlKey:false});
  expect(highlight()).toBe("증기터빈");
  find(".reading").scrollTop=83;
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  const note={id:"primary",name:"증기 가정",file:"c-primary.md",kind:"note"};
  data={...data,doc:{...data.doc,legacyNoteId:note.id},revision:2,rootVersion:"root2",contentVersion:"root2",body:"",runs:[],
    extras:[{...note,title:note.name,body:request.body,bodyStart:5,runs:[],contentVersion:"c2"},...data.extras],
    documents:[note,...data.documents]};
  writing.resolve({id:"c",migratedId:note.id,ticket:"edit-2",contentVersion:"c2",expectedVersion:"c2",detail:data});
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  expect(editor()===view).toBe(true);
  expect(view.compositionStarted).toBe(true);
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  // Deliver the IME's trailing key before the next user shortcut.
  key("Process",{ctrlKey:false,keyCode:229});
  refresh();
  await vi.waitFor(()=>expect(find(".cm-content [data-doc-link=primary]")?.textContent).toBe(note.name));
  expect(articleParts(data)[0]).toMatchObject(note);
  expect(tab()).toBe(note.id);
  expect(events.filter(e=>e.type==="visit")).toEqual([]);
  expect(editor()===view).toBe(true);
  expect(view.contentDOM.querySelector(".cm-line").dataset.k).toBe("row-5");
  expect(document.activeElement).toBe(view.contentDOM);
  expect(view.state.selection.main).toMatchObject({anchor:4,head:4});
  expect(find(".reading").scrollTop).toBe(83);
  expect(find(".document-completion")).toBe(menu);
  await vi.waitFor(()=>expect(menu.textContent).toContain(note.name));
  expect(menu.hidden).toBe(false);
  expect(highlight()).toBe("증기터빈");
  expect(command("save_article_body")).toHaveLength(1);
  write=publish;
  key("Escape",{ctrlKey:false});
  key("z");
  expect(view.state.doc.toString()).toBe(original);
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
  expect(command("save_article_body")[1]).toMatchObject({id:note.id,version:"c2",body:original});
});

test("F16 removal of the active note cannot pass typing to a same named neighbor",async()=>{
  const note=id=>({id,kind:"note",title:"운전 조건",file:id+".md",body:id,bodyStart:7,contentVersion:id+"1"});
  data={...data,revision:2,body:"",extras:[note("a"),note("b")]};
  refresh();
  await vi.waitFor(()=>expect(tab()).toBe("a"));
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  write=publish;
  editor().dispatch({changes:{from:0,insert:"저장 "}});
  await vi.waitFor(()=>expect(data.extras[0].body).toBe("저장 a"));
  data={...data,revision:4,extras:[note("b")]};
  refresh();
  await vi.waitFor(()=>expect(tab()).toBe("b"));
  expect(find(".cm-content")).toBeNull();
  expect(find("#body-edit").getAttribute("aria-pressed")).toBe("false");
  expect(find(".markdown-host").textContent).toBe("b");
  expect(command("save_article_body").map(x=>x.id)).toEqual(["a"]);
});

test("F16 clearing old prose cannot transfer editing to an existing linked file",async()=>{
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const tabBody=data.extras[0].body;
  data={...data,revision:2,doc:{...data.doc,legacyNoteId:"sim"},body:"",contentVersion:"c2"};
  refresh();
  await vi.waitFor(()=>expect(tab()).toBe("sim"));
  expect(find(".cm-content")).toBeNull();
  expect(find("#body-edit").getAttribute("aria-pressed")).toBe("false");
  expect(find(".markdown-host").textContent).toBe(tabBody);
  expect(command("save_article_body")).toHaveLength(0);
});

test("F16 returning to a removed source via history never arms a fallback note",async()=>{
  const owner=data;
  const other={...data,doc:data.nodes[1],body:"노드 설명",bodyStart:5,contentVersion:"t1",extras:[]};
  navigate=({id})=>data=id==="t"?other:{...owner,revision:2,body:"",contentVersion:"c2"};
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  find(".original [data-doc-link=t]").click();
  await vi.waitFor(()=>expect(title()).toBe("증기터빈"));
  expect(find(".cm-content")).toBe(document.activeElement);
  find("#article-back").click();
  await vi.waitFor(()=>expect(tab()).toBe("sim"));
  expect(find(".cm-content")).toBeNull();
  expect(find("#body-edit").getAttribute("aria-pressed")).toBe("false");
  expect(command("save_article_body")).toHaveLength(0);
});

test("F16 old owner anchors resolve only in the identified migrated document",async()=>{
  const note=(id,body)=>({id,kind:"note",title:id,file:id+".md",body,bodyStart:7,contentVersion:id+"1"});
  data={...data,revision:2,doc:{...data.doc,legacyNoteId:"migrated"},body:"",
    extras:[note("a","## 조건\n\n[[id:c#조건]]"),note("migrated","## 조건\n\n원문")]};
  refresh();
  await vi.waitFor(()=>expect(select("a")).toBeTruthy());
  select("a").click();
  expect(tab()).toBe("a");
  find(".markdown-host [data-doc-link=c]").click();
  await vi.waitFor(()=>expect(tab()).toBe("migrated"));
  expect(find(".markdown-host").textContent).toContain("원문");
  select("a").click();
  data={...data,revision:3,doc:{...data.doc,legacyNoteId:undefined,name:"이전 주소 없음"}};
  refresh();
  await vi.waitFor(()=>expect(title()).toBe("이전 주소 없음"));
  find(".markdown-host [data-doc-link=c]").click();
  expect(tab()).toBe("a");
  expect(find("#article-state").textContent).toContain("구절");
});

test("F16 navigating immediately after legacy typing keeps the saved note and return position",async()=>{
  let owner=data,away=false,child;
  const {project}=data;
  const other={...data,doc:data.nodes[1],body:"노드 설명",bodyStart:5,contentVersion:"t1",extras:[]};
  const original=data.body;
  const respond=ipc.getMockImplementation();
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="article_embed" && args.id===child?.id)return {id:child.id,kind:"note",name:child.title,
      file:child.file,body:child.body,bodyStart:child.bodyStart,contentVersion:child.contentVersion,conflict:false};
    return respond(cmd,args);
  });
  navigate=({id})=>{
    away=id==="t";
    data=away?other:owner;
    return data;
  };
  write=({id,body})=>{
    child={id:"moved",kind:"note",title:owner.doc.name,file:"moved.md",contentVersion:"m1",bodyStart:6,body};
    owner={...owner,doc:{...owner.doc,legacyNoteId:child.id},body:"",revision:2,
      contentVersion:"owner-2",rootVersion:"owner-2",extras:[child,...owner.extras]};
    data=away?{...other,revision:2}:owner;
    return {ticket:"migration",id,migratedId:child.id,contentVersion:"m1",expectedVersion:"m1",detail:data};
  };
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  editor().dispatch({changes:{from:0,insert:"이동 "},selection:{anchor:3}});
  find(".original [data-doc-link=t]").click();
  await vi.waitFor(()=>expect(title()).toBe("증기터빈"));
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  expect(find("#body-retry").hidden).toBe(true);
  expect(editor().state.doc.toString()).toBe("노드 설명");
  find("#article-back").click();
  await vi.waitFor(()=>expect(tab()).toBe("moved"));
  expect(editor().state.doc.toString()).toBe("이동 "+original);
  expect(editor().state.selection.main.head).toBe(3);
  expect(command("navigate_article").at(-1)).toMatchObject({project,id:"c",tabId:"moved"});
  expect(events.filter(x=>x.type==="visit").map(x=>x.id)).toEqual(["t"]);
  expect(find(".draft-dot")).toBeNull();
  key("e");
});

test("F16 pending publication never retargets another note with identical text",async()=>{
  const available=read, writing=Promise.withResolvers();
  read=()=>null;
  write=()=>writing.promise;
  key("e");
  await paste("저장 요청");
  key("s");
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  const first=command("save_article_body")[0];
  await paste("아직 안 보낸 입력");
  writing.resolve({ticket:"pending",id:"c",migratedId:"p",detail:null,contentVersion:null,expectedVersion:"note-p"});
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
  data={...data,revision:2,doc:{...data.doc,legacyNoteId:"q"},body:"",contentVersion:"owner-2",
    extras:[{id:"q",file:"q.md",title:"같은 내용",body:first.body,bodyStart:7,contentVersion:"note-q"},...data.extras]};
  read=available;
  write=()=>{throw Error("wrong destination");};
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toMatch(/원본 변경|원본 확인 불가/));
  expect(command("save_article_body")).toHaveLength(1);
  expect(find(".cm-content").textContent).toContain("아직 안 보낸 입력");
  discardDraft();
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
});

test("F16 autosave keeps confirmed versions through partial responses and external changes",async()=>{
  const original=data.body;
  const available=read;
  read=()=>null;
  write=args=>({...publish(args),detail:null});
  key("f");
  query("기본");
  expect(find("[data-result=c]")).toBeTruthy();
  key("Escape",{ctrlKey:false});
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const view=editor();
  view.dispatch({changes:{from:0,insert:"초안"},selection:{anchor:2}});
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("원본 갱신 대기"));
  key("f");
  query("초안");
  expect(find("[data-result=c]")).toBeTruthy();
  key("Escape",{ctrlKey:false});
  write=publish;
  key("z");
  expect(view.state.doc.toString()).toBe(original);
  await vi.waitFor(()=>expect(command("save_article_body")[1]).toMatchObject({id:"c",version:"c2",body:original}));
  expect(editor()).toBe(view);

  read=available;
  const saved=data;
  view.dispatch({changes:{from:0,insert:"[[증기"},selection:{anchor:4}});
  data={...data,revision:4,body:"다른 창의 수정",contentVersion:"다른 버전"};
  refresh();
  await vi.waitFor(()=>expect(select("c").textContent).toContain("원본 변경"));
  await vi.waitFor(()=>expect(find(".document-completion").textContent).toContain("증기터빈"));
  // Reverting bytes after an observed conflict must not silently authorize a write.
  data={...saved,revision:5,doc:{...saved.doc,name:"복원됨"},
    documents:saved.documents.map(x=>x.id==="t"?{...x,name:"발전기"}:x)};
  refresh();
  await vi.waitFor(()=>expect(title()).toBe("복원됨"));
  expect(select("c").textContent).toContain("원본 변경");
  expect(command("save_article_body")).toHaveLength(2);
  editor().dispatch({changes:{from:2,to:4,insert:"발전"},selection:{anchor:4}});
  await vi.waitFor(()=>expect(find(".document-completion").textContent).toContain("발전기"));
  find("#body-compare").click();
  expect(find("#reader-conflict pre").textContent).toContain("[[발전");
  expect(find("#merged-body").value).toBe(original);
  find("#merged-body").value="확인 후 합친 본문";
  find("#compare-apply").click();
  await vi.waitFor(()=>expect(command("save_article_body")[2]).toMatchObject({version:"c3",body:"확인 후 합친 본문"}));
  expect(editor().state.doc.toString()).toBe("확인 후 합친 본문");
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
});

test("F16 autosave keeps search previews and waits for navigation and IME",async()=>{
  const first=Promise.withResolvers();
  write=()=>first.promise;
  select("sim").click();
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  editor().dispatch({changes:{from:0,insert:"전력 "},selection:{anchor:3}});
  select("c").click();
  key("f");
  query("전력");
  expect(tab()).toBe("sim");
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  first.resolve(publish(command("save_article_body")[0]));
  await vi.waitFor(()=>expect(find(".draft-dot")).toBeNull());
  expect(tab()).toBe("sim");
  expect(find("[data-result=sim][aria-selected=true]")).toBeTruthy();
  expect(document.activeElement).toBe(find("#palette-query"));
  // Preserve the hit itself but change another paragraph in the source.
  data={...data,revision:3,extras:[{...data.extras[0],body:data.extras[0].body+"\n\n외부 변경",contentVersion:"s3"}]};
  refresh();
  await vi.waitFor(()=>expect(tab()).toBe("c"));
  expect(find("[data-result=sim][aria-selected=true]")).toBeNull();
  key("Escape",{ctrlKey:false});

  const view=editor();
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  view.dispatch({changes:{from:0,insert:"초"},selection:{anchor:1}});
  close();
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:false}]));
  expect(command("save_article_body")).toHaveLength(1);
  expect(editor()).toBe(view);
  view.contentDOM.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  const saving=Promise.withResolvers(),moving=Promise.withResolvers();
  navigate=()=>moving.promise;
  write=()=>command("save_article_body").length===2 ? saving.promise :
    {id:"c",ticket:"last",contentVersion:"c5",detail:null};
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(2));
  view.dispatch({changes:{from:1,insert:"안"},selection:{anchor:2}});
  find(".original [data-doc-link=t]").click();
  expect(command("navigate_article")).toEqual([]);
  close();
  saving.resolve(publish(command("save_article_body")[1]));
  await vi.waitFor(()=>expect(command("navigate_article")).toHaveLength(1));
  expect(command("finish_article_edit")).toHaveLength(1);
  // A subsequent focus or polling read must see the document we navigated to.
  data={...data,doc:data.nodes[1],body:"노드 설명",extras:[]};
  moving.resolve(data);
  await vi.waitFor(()=>expect(command("finish_article_edit")[1]).toEqual({action:"reader",proceed:true}));
  expect(command("save_article_body")[2]).toMatchObject({id:"c",version:"c4",body:"초안기본 **공급망**"});
  expect(title()).toBe("증기터빈");
});

test("F16 closing drains in-flight changes without a save dialog",async()=>{
  const first=Promise.withResolvers(),second=Promise.withResolvers();
  const registrations=command("set_article_editing").length;
  write=()=>command("save_article_body").length===1 ? first.promise : second.promise;
  key("e");
  await vi.waitFor(()=>expect(find(".cm-content")).toBe(document.activeElement));
  const view=editor();
  view.dispatch({changes:{from:0,insert:"수정"},selection:{anchor:2}});
  close();
  close();
  expect(find("#reader-close, #body-save, dialog[open]")).toBeNull();
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  view.dispatch({changes:{from:0,to:2,insert:""}});
  expect(command("finish_article_edit")).toEqual([]);
  first.resolve(publish(command("save_article_body")[0]));
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(2));
  expect(editor()).toBe(view);
  expect(command("save_article_body")[1]).toMatchObject({version:"c2",body:"기본 **공급망**"});
  expect(command("finish_article_edit")).toEqual([]);
  second.resolve(publish(command("save_article_body")[1]));
  await vi.waitFor(()=>expect(command("finish_article_edit")).toEqual([{action:"reader",proceed:true}]));
  expect(command("set_article_editing").slice(registrations)).toEqual([{editing:true},{editing:false}]);
  expect(find("dialog[open]")).toBeNull();
});

test("F16 widths commit only one preference and leave Ctrl wheel to zoom",async()=>{
  const slider=find("rg-number-slider");
  const input=slider.querySelector("input");
  slider.update({min:320,max:930,value:716});
  expect(input.valueAsNumber).toBe(716);
  slider.update({min:320,max:930,value:623,preferred:623});
  expect(input.valueAsNumber).toBe(623);
  const wheel=ctrlKey=>input.dispatchEvent(new WheelEvent("wheel",{ctrlKey,deltaY:-54,cancelable:true,bubbles:true}));
  wheel(false);
  expect(command("save_reader_width")).toEqual([{project:data.project,field:"document",value:648}]);
  wheel(true);
  await vi.waitFor(()=>expect(command("set_app_zoom").at(-1)).toEqual({percent:110}));
  expect(command("save_reader_width")).toHaveLength(1);
  const pointer=type=>input.dispatchEvent(Object.assign(new Event(type,{bubbles:true}),{pointerId:3,isPrimary:true,button:0}));
  const dragTo=value=>{
    pointer("pointerdown");
    input.value=value;
    input.dispatchEvent(new Event("input"));
  };
  dragTo(560);
  expect(input.valueAsNumber).toBe(548);
  input.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  pointer("pointerup");
  expect(command("save_reader_width")).toHaveLength(1);
  expect(input.valueAsNumber).toBe(648);
  const arrow=key=>input.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));
  arrow("ArrowLeft");
  arrow("ArrowUp");
  expect(command("save_reader_width").slice(-2).map(x=>x.value)).toEqual([623,648]);
  dragTo(700);
  expect(input.valueAsNumber).toBe(698);
  expect(command("save_reader_width")).toHaveLength(3);
  pointer("pointerup");
  expect(command("save_reader_width").at(-1)).toMatchObject({field:"document",value:698});
  dragTo(input.max);
  pointer("pointerup");
  arrow("ArrowRight");
  dragTo(input.min);
  pointer("pointerup");
  arrow("ArrowDown");
  expect(command("save_reader_width").map(x=>x.value)).toEqual([648,623,648,698,930,320]);
  find("#reader-divider").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  await vi.waitFor(()=>expect(command("save_reader_width").at(-1)).toEqual({project:data.project,field:"panel",value:null}));
  find("#reader-divider").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  slider.querySelector("button").click();
  slider.querySelector("button").click();
  expect(command("save_reader_width").slice(-3)).toEqual(["panel","document","document"].map(field=>({project:data.project,field,value:null})));
});

test("F16 reader styling hides only the reading caret and keeps keyboard links visible",()=>{
  const css=readFileSync(resolve(import.meta.dirname,"../../src/reader.css"),"utf8");
  expect(css).toMatch(/\.reading[^{}]*\.markdown-host[^{}]*:focus-visible[^{}]*\{[^{}]*outline:\s*none/);
  expect(css).toMatch(/\[data-doc-link\][^{}]*:focus-visible[^{}]*\{[^{}]*outline:\s*2px/);
  expect.soft(css).not.toMatch(/\.favorite-caret\s*\{[^{}]*animation:/);
  const styles=document.createElement("style");
  styles.textContent=["workspace.css","markdown/layout.css"].map(file=>
    readFileSync(resolve(import.meta.dirname,"../../src",file),"utf8")).join("\n")+css+
    "#rg-workbench{--font:Arial;--body-size:20px;--hot:red;--hotline:red;--hair:1px solid gray}";
  const scope=document.createElement("section");
  scope.className="line z3-scope";
  scope.innerHTML='<div class="incident"><div class="model-wrap"></div><button class="jump doc-link"></button></div>';
  const root=find("#rg-workbench");
  const host=find(".markdown-host");
  find(".proof-details").append(scope);
  document.head.append(styles);
  try {
    host.focus();
    expect.soft(getComputedStyle(find(".favorite-caret")).visibility).toBe("hidden");
    expect.soft(getComputedStyle(host).userSelect).toBe("text");
    expect.soft(getComputedStyle(host).caretColor).toBe("rgba(0, 0, 0, 0)");
    expect.soft(getComputedStyle(host.querySelector("[data-row]")).cursor).toBe("default");
    host.classList.add("live");
    expect.soft(getComputedStyle(host).caretColor).not.toBe("rgba(0, 0, 0, 0)");
    host.classList.remove("live");
    // jsdom parses container rules but never performs the narrow layout.
    const rules=Array.from(styles.sheet.cssRules).flatMap(rule=>[rule,...(rule.cssRules || [])]);
    const nav=rules.filter(rule=>rule.selectorText?.endsWith("#article-nav"));
    expect(nav.length).toBeGreaterThan(0);
    for(const {style} of nav){
      expect.soft(style.paddingLeft || "0px").toBe("0px");
      expect.soft(style.paddingRight || "0px").toBe("0px");
    }
    const comparison=()=>{
      const {fontFamily,fontSize,fontWeight,lineHeight,whiteSpace}=getComputedStyle(find(".verdict .comparison"));
      return {fontFamily,fontSize,fontWeight,lineHeight,whiteSpace};
    };
    expect.soft(comparison()).toEqual({fontFamily:"Arial",fontSize:"16px",fontWeight:"400",lineHeight:"27.2px",whiteSpace:"pre-line"});
    root.setAttribute("data-text-size","");
    expect.soft(comparison()).toMatchObject({fontSize:"20px",lineHeight:"34px"});
    const outer=getComputedStyle(scope);
    const incident=getComputedStyle(scope.firstElementChild);
    for(const side of ["Top","Left","Right"]){
      expect.soft(parseFloat(incident["margin"+side])+parseFloat(outer["padding"+side])).toBe(0);
    }
    expect.soft(incident.paddingLeft).toBe(outer.paddingLeft);
    expect.soft(incident.borderLeftWidth).toBe("0px");
    expect.soft(incident.boxShadow).toContain("inset");
    const table=getComputedStyle(scope.querySelector(".model-wrap"));
    expect.soft(table.overflowX).toBe("auto");
    expect.soft(parseFloat(table.marginBottom)).toBeGreaterThan(0);
  } finally {
    host.classList.remove("live");
    root.removeAttribute("data-text-size");
    styles.remove();
    scope.remove();
  }
});

test("F09C distinguishes verdict and calculation and flags a replaced run",async()=>{
  const change=async runId=>{
    data={...data,revision:data.revision+1,report:{...data.report,
      issues:[{...data.report.issues[0],queryId:"all/counterexample/c"}],
      z3:{runId,mock:true,queries:{"all/counterexample/c":{result:"sat"}}}}};
    refresh();
    await vi.waitFor(()=>expect(find(".verdict")?.dataset.run).toBe(runId));
  };
  await change("first");
  for(const selector of [".verdict strong",".verdict .comparison"]){
    context(find(selector));
    find("[data-menu=codex]").click();
    key("Escape",{ctrlKey:false});
  }
  key("P",{shiftKey:true});
  query("근거");
  key("Enter");
  const review=find("#codex-review").textContent;
  expect(review.match(/all\/counterexample\/c/g)).toHaveLength(2);
  expect(review).toContain("모의");
  expect(review).toContain("130 kW > 125 kW");
  await change("second");
  expect(find("#codex-status").textContent).toContain("변경");
  key("Enter");
  expect(find("#codex-review").textContent).toContain("first");
  key("Escape",{ctrlKey:false});
  key("Escape",{ctrlKey:false});
});
