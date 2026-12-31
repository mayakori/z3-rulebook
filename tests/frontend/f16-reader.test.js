import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html", "reader-f16");
const events = [];
const channels=new Map();
let data, serial = 0, read, write, clipboard;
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
const paste=async text=>{
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  clipboard.readText.mockResolvedValueOnce(text);
  context(find(".cm-content"));
  find("#reader-menu [data-menu=paste]").click();
  await vi.waitFor(()=>expect(find(".cm-content").textContent).toContain(text));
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
  clipboard={readText:vi.fn(),writeText:vi.fn().mockResolvedValue(undefined)};
  Object.defineProperty(navigator,"clipboard",{value:clipboard,configurable:true});
  data={
    project:"f16-"+ ++serial, revision:1, appZoom:100,
    doc:{id:"c",kind:"relation",file:"c.md",name:"출력 상한 "+serial,text:"증기터빈의 총출력과 증기의 총출력",nodes:["s","t"]},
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
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article")return read(args);
    if(cmd==="save_article_body")return write(args);
    if(cmd==="article_embed")return args.id==="c" ? {...data,...data.doc} : data.extras.find(x=>x.id===args.id);
    if(cmd==="navigate_article")return {...data,doc:data.nodes.find(n=>n.id===args.id),body:"노드 설명",extras:[]};
    return null;
  });
  await import("../../src/article.js");
  if(serial>1) refresh();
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
  context(turbine);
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
  expect(document.activeElement).toBe(input);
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
  expect(find("#reader-close").open).toBe(false);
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
  select("c").click();
  await paste("초안");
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
  await paste("유지");
  expect(find(".cm-content").textContent).toContain("초안유지기본");
  key("f");
  query("초안유지");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toContain("초안유지");
  key("Escape",{ctrlKey:false});
  key("Tab");
  expect(find(".cm-content").textContent).toContain("제작비");
  expect(command("save_article_body")).toHaveLength(0);
  close();
  find("#discard-close").click();
  await vi.waitFor(()=>expect(find("#reader-close").open).toBe(false));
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
        expect(blur).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(input);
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
      if(editing)fold.querySelector(".callout-content").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));
      else key("Escape",{ctrlKey:false});
      expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
      expect(callout()).toBe(fold);
      expect(fold.open).toBe(true);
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
  select("c").click();
  await paste("기본초안");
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
  expect(command("save_article_body")).toEqual([]);
  key("e");
  expect(find(".cm-content").textContent).toContain("계산초안");
  key("Escape",{ctrlKey:false});
  key("f");
  query("계산초안");
  find("#body-save").click();
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(tab()).toBe("c");
  expect(command("save_article_body")).toEqual([]);
  pressControl("#body-save");
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(command("save_article_body")).toEqual([]);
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
  close();
  find("#discard-close").click();
  await vi.waitFor(()=>expect(find("#reader-close").open).toBe(false));
});

test("F16 editing retains drafts during navigation and guards clipboard races",async()=>{
  data={...data,revision:2,body:data.body+"\n\n- [ ] 확인 전"};
  refresh();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]")).toBeTruthy());
  find(".markdown-host input[data-task]").click();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]").checked).toBe(true));
  expect(command("set_article_editing").at(-1)).toEqual({editing:true});
  expect(select("c").getAttribute("aria-label")).toContain("저장 안 됨");
  find(".markdown-host input[data-task]").click();
  await vi.waitFor(()=>expect(find(".markdown-host input[data-task]").checked).toBe(false));
  expect(command("set_article_editing").at(-1)).toEqual({editing:false});
  find(".reading").focus();
  key("e");
  await paste("작성중");
  expect(select("c").getAttribute("aria-label")).toContain("저장 안 됨");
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
  expect(command("save_article_body")).toHaveLength(0);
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
  expect(find("#reader-close").textContent).toContain(data.doc.name);
  find("#discard-close").click();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
});

test("F16 save protects late edits and pending confirmation before close",async()=>{
  select("sim").click();
  key("e");
  await paste("초안");
  const saving=Promise.withResolvers();
  // While the write is published the forced refresh cannot supply a new
  // snapshot yet, even if the reader poll fires before the next command.
  const available=read;
  read=()=>null;
  write=()=>saving.promise;
  key("s");
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(1));
  const request=command("save_article_body")[0];
  expect(request).toMatchObject({id:"sim",version:"s1",project:data.project});
  await paste("추가");
  saving.resolve({ticket:"one",detail:null,id:"sim",contentVersion:null});
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
  data={...data,revision:2,extras:[{...data.extras[0],body:request.body,contentVersion:"s2"}]};
  read=available;
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).not.toContain("갱신 대기"));
  expect(command("save_article_body")).toHaveLength(1);
  expect(find(".cm-content").textContent).toContain("추가");
  write=()=>{throw Error("권한 없음");};
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("권한 없음"));
  expect(command("save_article_body").at(-1)).toMatchObject({version:"s2",id:"sim"});
  close();
  find("#save-close").click();
  await vi.waitFor(()=>expect(command("save_article_body")).toHaveLength(3));
  expect(find("#reader-close").open).toBe(true);
  expect(command("finish_article_edit").some(x=>x.proceed)).toBe(false);
  find("#keep-editing").click();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:false}));
  await vi.waitFor(()=>expect(find("#reader-close").open).toBe(false));
  write=args=>{
    data={...data,revision:3,extras:[{...data.extras[0],body:args.body,contentVersion:"s3"}]};
    return {ticket:"second",id:"sim",detail:data,contentVersion:"s3"};
  };
  find(".cm-content").focus();
  key("s");
  await vi.waitFor(()=>expect(find("#body-save").hidden).toBe(true));
  await paste("!");
  expect(find(".cm-content").textContent).toBe("초안추가!공급망과 공급망");
  read=()=>null;
  write=()=>({ticket:"third",id:"sim",detail:null,contentVersion:null});
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("갱신 대기"));
  data={...data,revision:4,extras:[{...data.extras[0],body:"다른 창이 나중에 저장",contentVersion:"s5"}]};
  read=available;
  key("s");
  await vi.waitFor(()=>expect(find("#body-message").textContent).toContain("원본 변경"));
  expect(find(".cm-content").textContent).toContain("초안추가!");
  expect(command("save_article_body")).toHaveLength(5);
  find("#body-compare").click();
  expect(find("#reader-conflict").textContent).toContain("다른 창이 나중에 저장");
  find("#compare-cancel").click();
  close();
  find("#discard-close").click();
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
  key("s");
  expect(command("save_article_body")).toHaveLength(0);
  find("#body-compare").click();
  expect(find("#reader-conflict").textContent).toContain("다른 창");
  expect(find("#reader-conflict").textContent).toContain("보존");
  find("#compare-cancel").click();
  select("c").click();
  data={...data,revision:3,extras:[],documents:data.documents.filter(x=>x.id!=="sim")};
  refresh();
  await vi.waitFor(()=>expect(select("sim").getAttribute("aria-label")).toContain("확인 불가"));
  close();
  expect(find("#reader-close").textContent).toContain("계산");
  find("#keep-editing").click();
  await vi.waitFor(()=>expect(find("#reader-close").open).toBe(false));
  select("sim").click();
  find("#copy-draft").click();
  await vi.waitFor(()=>expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining("보존")));
  close();
  find("[data-discard=sim]").click();
  expect(select("sim")).toBeNull();
  expect(find("#reader-close").open).toBe(true);
  find("#discard-close").click();
  await vi.waitFor(()=>expect(command("finish_article_edit").at(-1)).toMatchObject({proceed:true}));
  expect(command("save_article_body")).toHaveLength(0);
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
