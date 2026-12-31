import { afterEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { flushPersonal } = await import("../../src/workspace.js");
const all = s => Array.from(document.querySelectorAll(s));
// jsdom has no dialog top layer. The native case exercises real modality.
for (const dialog of all("dialog.canvas-dialog")) {
  dialog.showModal = function () { this.open=true; };
  dialog.close = function () { this.open=false; this.dispatchEvent(new Event("close")); };
}
const docs = ["t","o","s"].map(id => ({id,kind:"node",name:id,file:id+".md",category:"설비",nodes:[],notes:[]}));
const click = (element, options={}) => (typeof element==="string" ? find(element) : element)
  .dispatchEvent(new MouseEvent("click", {button:0,bubbles:true,cancelable:true,...options}));
const key = (element, value, options={}) => element.dispatchEvent(new KeyboardEvent("keydown",
  {key:value,bubbles:true,cancelable:true,...options}));
const doubleClick = element => element.dispatchEvent(new MouseEvent("dblclick",{button:0,bubbles:true,cancelable:true}));
const fold = name => click(branch(name).querySelector("svg"));
const aux = element => element.dispatchEvent(new MouseEvent("auxclick",{button:1,bubbles:true,cancelable:true}));
const tabs = () => all("[data-work-tab]");
const rows = () => all("#tree [data-canvas]");
const row = name => rows().find(b=>b.textContent.trim()===name);
const branch = name => all("#tree [data-branch]").find(b=>b.querySelector("span").textContent===name);
const current = () => find("[data-work-tab][aria-selected=true]");
const latest = async name => {
  await flushPersonal();
  const changes = ipc.mock.calls.filter(([cmd,args])=>cmd==="save_personal" && args.change[name]);
  return structuredClone(changes.at(-1)?.[1].change[name]);
};
const open = async (personal={}, save=()=>({})) => {
  const view = { project:crypto.randomUUID(),folder:"발전",docs,revision:1,watching:true,warnings:[],
    report:{issues:[],checks:{},message:"없음",state:"none"},keybindings:personal.keybindings ?? [],personal:{appZoom:100,...personal} };
  ipc.mockImplementation(async (cmd,args) => cmd==="choose_folder"?view:cmd==="save_personal"?save(args.change):null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
};
const nameEntry = name => {
  const input = find("#tree-name");
  expect(document.activeElement).toBe(input);
  input.value = name;
  key(input,"Enter");
};
const save = name => { click("#save"); nameEntry(name); };
const menu = (element,action) => {
  element.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2}));
  click('[data-tree-action="'+action+'"]');
};
const explorer = () => { if (find("#explorer").hidden) click("#explore"); };
const addFolder = name => { explorer(); menu(find("#tree"),"folder"); nameEntry(name); };
const expectSaved = async names => expect((await latest("canvases")).items.map(r=>r.name)).toEqual(names);
afterEach(async()=>{
  for (const dialog of all("dialog[open]")) dialog.close();
  await flushPersonal();
  window.dispatchEvent(new Event("blur"));
});

test("F18 Ctrl+T opens exactly one new tab and respects focus guards and personal keys",async()=>{
  await open();
  click("[data-list=t]");
  const board=find("#rg-board");
  board.focus();
  expect(key(board,"t",{ctrlKey:true})).toBe(false);
  expect(tabs()).toHaveLength(2);
  expect(current().textContent.trim()).toBe("새 캔버스 (2)");
  expect(find("[data-el=t]")).toBeNull();
  key(board,"t",{ctrlKey:true,repeat:true});
  key(board,"t",{ctrlKey:true,isComposing:true});
  key(board,"t",{ctrlKey:true,shiftKey:true});
  expect(tabs()).toHaveLength(2);
  click("#save");
  key(find("#tree-name"),"t",{ctrlKey:true});
  expect(tabs()).toHaveLength(2);
  nameEntry("빈 시트");
  click(tabs()[0]);
  expect(find("[data-el=t]")).toBeTruthy();
  await open({keybindings:[{command:"canvas.new",key:"F8"}]});
  board.focus();
  expect(key(board,"t",{ctrlKey:true})).toBe(true);
  expect(tabs()).toHaveLength(1);
  expect(key(board,"F8")).toBe(false);
  expect(tabs()).toHaveLength(2);
  await open({keybindings:[{command:"-canvas.new"}]});
  board.focus();
  key(board,"t",{ctrlKey:true});
  expect(tabs()).toHaveLength(1);
  click("#sheet-new");
  expect(tabs()).toHaveLength(2);
});

test("F18 default names distinguish drafts and saved canvases across folders",async()=>{
  await open();
  const names=()=>tabs().map(el=>el.textContent.trim());
  click("#sheet-new");click("#sheet-new");
  expect(names()).toEqual(["새 캔버스","새 캔버스 (2)","새 캔버스 (3)"]);
  click(tabs()[1]);addFolder("저장 위치");
  click("#save");
  expect(find("#tree-name").value).toBe("새 캔버스 (2)");
  key(find("#tree-name"),"Enter");
  menu(find("#tree"),"new");
  expect(find("#tree-name").value).toBe("새 캔버스 (4)");
  key(find("#tree-name"),"Enter");
  click("#save");
  expect(find("#tree-name").value).toBe("새 캔버스 (5)");
  key(find("#tree-name"),"Enter");
  aux(tabs()[0]);click("[data-answer=discard]");
  expect(names()).toEqual(["새 캔버스 (2)","새 캔버스 (3)","새 캔버스 (5)"]);
  const workspace=await latest("workspace"), canvases=await latest("canvases");
  await open({workspace,canvases});
  click("#sheet-new");
  expect(new Set(names()).size).toBe(names().length);
  expect(names().filter(n=>["새 캔버스 (2)","새 캔버스 (4)","새 캔버스 (5)"].includes(n))).toHaveLength(2);
});

test("F18 single click selects, Ctrl toggles, Shift ranges and double click or Enter opens",async()=>{
  await open();
  for (const n of ["A","B","C","D"]) save(n);
  const selected=()=>rows().filter(el=>el.getAttribute("aria-pressed")==="true").map(el=>el.textContent.trim());
  click(row("A"));expect(selected()).toEqual(["A"]);
  click(row("C"),{shiftKey:true});expect(selected()).toEqual(["A","B","C"]);
  click(row("B"),{ctrlKey:true});expect(selected()).toEqual(["A","C"]);
  click(row("D"),{ctrlKey:true,shiftKey:true});expect(selected()).toEqual(["A","B","C","D"]);
  expect(tabs()).toHaveLength(1);
  click(row("B"));key(row("B"),"Enter");
  expect(tabs()).toHaveLength(2);
  explorer();doubleClick(row("D"));
  expect(tabs()).toHaveLength(3);
  addFolder("1");addFolder("2");addFolder("3");
  click(branch("1"));click(branch("3"),{shiftKey:true});
  expect(all("#tree [data-branch][aria-pressed=true]")).toHaveLength(3);
  expect(find("#canvas-selection")).toBeNull();
});

test("F18 rectangle selection uses visible rows, adds with Ctrl and cancels without opening tabs",async()=>{
  await open();
  for(const name of ["A","B","C"]) save(name);
  const tree=find("#tree");
  const selected=()=>rows().filter(el=>el.getAttribute("aria-pressed")==="true").map(el=>el.textContent.trim());
  const bounds=(y,h)=>({x:10,y,left:10,right:245,width:235,top:y,height:h,bottom:y+h});
  tree.getBoundingClientRect=()=>bounds(40,270);
  Object.defineProperties(tree,{clientWidth:{configurable:true,value:235},clientHeight:{configurable:true,value:270}});
  tree.setPointerCapture=vi.fn();tree.releasePointerCapture=vi.fn();tree.hasPointerCapture=()=>true;
  rows().forEach((el,i)=>{el.getBoundingClientRect=()=>bounds(40+i*30,30);});
  const point=(t,x,y,opts={})=>tree.dispatchEvent(new PointerEvent("pointer"+t,
    {pointerId:2,isPrimary:true,bubbles:true,cancelable:true,button:0,buttons:t==="up"?0:1,clientX:x,clientY:y,...opts}));
  point("down",225,168);point("move",75,80);
  expect(selected()).toEqual(["B","C"]);
  expect(find("#tree .canvas-marquee")).toBeTruthy();
  point("up",75,80);
  expect(find("#tree .canvas-marquee")).toBeNull();
  point("down",195,48,{ctrlKey:true});point("move",55,68,{ctrlKey:true});point("up",55,68);
  expect(selected()).toEqual(["A","B","C"]);
  point("down",225,175);point("move",15,116);
  expect(selected()).toEqual(["C"]);
  key(tree,"Escape");
  expect(selected()).toEqual(["A","B","C"]);
  expect(find("#tree .canvas-marquee")).toBeNull();
  expect(tabs()).toHaveLength(1);
  expect(find("#explorer").hidden).toBe(false);
  // The middle row starts farther to the right, like an indented folder.
  row("B").getBoundingClientRect=()=>({...bounds(70,30),left:50,x:50,width:195});
  point("down",17,64);point("move",27,105);point("up",27,105);
  expect(selected()).toEqual(["A","C"]);
  delete tree.getBoundingClientRect;
  delete tree.clientWidth;delete tree.clientHeight;
});

test("F18 Explorer waits for the saved folder and sends only the project and entry IDs",async()=>{
  let release;
  await open({},change=>{
    if (change.canvases && !release) return new Promise(r=>{release=r;});
    return {};
  });
  addFolder("검토");
  const folder=branch("검토");
  menu(folder,"reveal");
  const calls=()=>ipc.mock.calls.filter(([cmd])=>cmd==="open_canvas_folder");
  expect(calls()).toHaveLength(0);
  release({});
  await vi.waitFor(()=>expect(calls()).toHaveLength(1));
  expect(calls()[0][1]).toEqual({project:expect.any(String),entry:folder.dataset.branch});
  save("출력");
  menu(row("출력"),"reveal");
  await vi.waitFor(()=>expect(calls()).toHaveLength(2));
  expect(calls()[1][1].entry).toBe(row("출력").dataset.canvas);
  menu(find("#canvas-root"),"reveal");
  await vi.waitFor(()=>expect(calls()).toHaveLength(3));
  expect(calls()[2][1].entry).toBeNull();
});

test("F18 folder moves never insert a selection row or change the node library",async()=>{
  await open();
  click("[data-list=t]");
  const sidebar=find("#library").innerHTML;
  const details=find("#rg-inspect-body").innerHTML;
  addFolder("작업");addFolder("보관");
  expect(document.querySelector("#canvas-selection,[data-manage-canvas]")).toBeNull();
  click(branch("작업"),{ctrlKey:true});
  menu(branch("작업"),"move");
  find("#canvas-destination").value=branch("보관").dataset.branch;
  click("#canvas-move-confirm");
  expect(branch("보관").closest("section").contains(branch("작업"))).toBe(true);
  expect(find("#tree").textContent).not.toMatch(/개 선택/);
  expect(find("#library").innerHTML).toBe(sidebar);
  click("#hide-explorer");
  expect(find("#rg-inspect-body").innerHTML).toBe(details);
  expect(find("#issues").closest(".rg-verification").hidden).toBe(false);
});

test("F18 switching tabs preserves the side panels for the current sheet",async()=>{
  await open();
  click("[data-list=t]");
  const sort=find("#claim-sort");
  sort.value="name";sort.dispatchEvent(new Event("change",{bubbles:true}));
  expect(find("#library input[type=search], #find, #library .filter")).toBeNull();
  expect(find("#palette-query")).toBeTruthy();
  find("#rg-lib").scrollTop=18;
  find("#rg-inspect-body").scrollTop=52;
  click("#sheet-new");
  click(tabs()[0]);
  expect(all("#rg-lib [data-list]")).toHaveLength(3);
  expect(find("#claim-sort").value).toBe("name");
  expect(find("#rg-lib").scrollTop).toBe(18);
  expect(find("#rg-inspect-body").scrollTop).toBe(52);
  for (const [hide,reveal,pane] of [
    ["#explore","#hide-explorer","#rg-inspect-body"],
    ["#library-toggle","#library-toggle","#rg-lib"],
    ["#favorites-tab","#elements-tab","#rg-lib"],
  ]) {
    click(tabs()[1]);
    click(hide);
    click(tabs()[0]);
    // A hidden WebView element has no layout box. Simulate the ignored
    // scrollTop assignment in jsdom, which lacks that restriction.
    find(pane).scrollTop=0;
    click(reveal);
    await Promise.resolve();
    expect(find("#rg-lib").scrollTop,hide).toBe(18);
    expect(find("#rg-inspect-body").scrollTop,hide).toBe(52);
  }
});

test("F18 explorer menu blocks sidebar toggle without losing selection",async()=>{
  await open();
  save("출력 비교");
  save("연료");
  click(row("출력 비교"),{ctrlKey:true});
  click(row("연료"),{ctrlKey:true});
  const item = row("출력 비교"), library = find("#library");
  item.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2}));
  expect(find("#canvas-menu").hidden).toBe(false);
  key(find("#rg-board"),"b",{ctrlKey:true});
  expect(library.hidden).toBe(false);
  key(find("[data-tree-action=move]"),"Escape");
  expect(find("#canvas-menu").hidden).toBe(true);
  key(row("출력 비교"),"b",{ctrlKey:true});
  expect(library.hidden).toBe(true);
  expect(find("#explorer").hidden).toBe(false);
  expect(rows().filter(el=>el.getAttribute("aria-pressed")==="true")).toHaveLength(2);
  click("#library-toggle");
  expect(library.hidden).toBe(false);
});

test("F18 close protects unsaved parent and history pages independently",async()=>{
  await open();
  click("[data-list=t]");
  click("[data-list=o]");
  find("[data-el=t] .rg-node").dispatchEvent(new MouseEvent("dblclick",{bubbles:true,button:0}));
  save("하위");
  click("#sheet-new");
  const before=await latest("workspace");
  const canvases=await latest("canvases");
  await open({workspace:before,canvases});
  aux(tabs()[0]);
  expect(find("#unsaved").open).toBe(true);
  click('[data-answer="save"]');
  await vi.waitFor(()=>expect(tabs()).toHaveLength(1));
  const saved=await latest("canvases");
  expect(saved.items).toHaveLength(2);
  expect(saved.items[0].view.placed).toEqual(["t"]);
  expect(saved.items[1].view.placed).toEqual(["t","o"]);
  key(find("#tree-name"),"Enter");
  click("[data-list=t]");
  save("기본");
  find("[data-el=t] .rg-node").dispatchEvent(new MouseEvent("dblclick",{bubbles:true,button:0}));
  click("[data-list=s]");
  click("#visit-back");
  click("#sheet-new");
  aux(tabs()[0]);
  expect(find("#unsaved").open).toBe(true);
  click('[data-answer="save"]');
  await vi.waitFor(()=>expect(tabs()).toHaveLength(1));
  expect((await latest("canvases")).items.at(-1).view.placed).toEqual(["t","s"]);
});

test("F18 repeated long names and queued saves retain Unicode and the last acknowledged revision",async()=>{
  let version="initial";
  const seen=[];
  await open({canvasRevision:version},change=>{
    if (!change.canvases) return {};
    seen.push(change.canvases.ifMatch===version);
    version=crypto.randomUUID();
    return {canvasRevision:version};
  });
  const first="a".repeat(115)+"😀bbb";
  click("[data-list=t]");
  save(first);await flushPersonal();
  click("#save");
  const second=find("#tree-name").value;
  expect(second.endsWith(" (2)")).toBe(true);
  expect(second.length).toBeLessThanOrEqual(120);
  expect(second.isWellFormed()).toBe(true);
  key(find("#tree-name"),"Enter");
  await flushPersonal();
  expect(seen.length).toBeGreaterThan(1);
  expect(seen.every(Boolean)).toBe(true);
});

test("F18 retries a queued rename after losing the previous save acknowledgement",async()=>{
  let revision=null, written=null, rejectFirst;
  await open({},change=>{
    if (!change.canvases) return {};
    const {ifMatch,checkOnly,...data}=change.canvases;
    if (ifMatch!==revision && JSON.stringify(written)!==JSON.stringify(data))
      throw Error("stale write");
    if (!checkOnly) {
      written=data;
      revision=crypto.randomUUID();
      if (!rejectFirst) return new Promise((_,reject)=>{rejectFirst=reject;});
    }
    return {canvasRevision:revision};
  });
  click("[data-list=t]");
  await flushPersonal();
  click("#save");
  await vi.waitFor(()=>expect(rejectFirst).toBeTypeOf("function"));
  const provisional=written.items[0].name;
  nameEntry("새 이름");
  rejectFirst(Error("lost response"));
  expect(provisional).toBe("새 캔버스");
  expect(await flushPersonal()).toBe(false);
  click("#retry-save");
  expect(await flushPersonal()).toBe(true);
  expect(written.items[0].name).toBe("새 이름");
  expect(written.items).toHaveLength(1);
});

test("F18 rejected deletion keeps stored workspace links and a failed close still allows discard",async()=>{
  let reject=false;
  await open({},change=>{
    if (reject && change.canvases) {
      reject=false;
      throw Error("disk");
    }
    return {};
  });
  click("[data-list=t]");save("keep");
  await flushPersonal();
  const original=await latest("workspace");
  reject=true;
  menu(row("keep"),"delete");click("#canvas-delete-confirm");
  expect(await flushPersonal()).toBe(false);
  expect((await latest("workspace")).navigation?.links).toEqual(original.navigation.links);
  reject=false;
  click("#retry-save");
  expect(await flushPersonal()).toBe(true);
  expect((await latest("workspace")).navigation?.links).toBeUndefined();
  click("#sheet-new");
  click("[data-list=s]");
  reject=true;
  aux(tabs()[1]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
  await flushPersonal();
  aux(tabs()[1]);
  expect(find("#unsaved").open).toBe(true);
  click("[data-answer=discard]");
  expect(tabs()).toHaveLength(1);
  click("[data-list=o]");
  expect(await flushPersonal()).toBe(true);
  expect((await latest("workspace")).selected).toBe("o");
  expect((await latest("canvases")).items).toHaveLength(0);
  for (const slot of ["canvases","workspace"]) {
    let once=false;
    await open({},change=>{
      if (once && change[slot]) { once=false; throw Error("one transient failure"); }
      return {};
    });
    click("[data-list=t]");click("#sheet-new");click("[data-list=s]");
    await flushPersonal();
    once=true;
    aux(tabs()[1]);click("[data-answer=save]");
    await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
    await flushPersonal();
    key(find("#tree-name"),"Enter");
    if (slot==="canvases") {
      menu(rows()[0],"delete");click("#canvas-delete-confirm");
    }
    aux(tabs()[1]);click("[data-answer=discard]");
    click("[data-list=o]");
    expect(await flushPersonal(),slot).toBe(true);
    expect((await latest("workspace")).selected).toBe("o");
    expect((await latest("canvases")).items).toHaveLength(slot==="workspace"?1:0);
  }
});

test("F18 discard after a persistent canvas conflict releases unrelated workspace writes",async()=>{
  const workspace=[];
  let conflict=false;
  await open({},change=>{
    if (change.canvases && conflict) throw Error("external change");
    if (change.workspace) workspace.push(change.workspace);
    return {};
  });
  click("[data-list=t]");save("원본");
  await flushPersonal();
  const link=workspace.at(-1).navigation.links[0];
  click("#sheet-new");click("[data-list=s]");
  await flushPersonal();
  conflict=true;
  aux(tabs()[1]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
  expect(await flushPersonal()).toBe(false);
  aux(tabs()[1]);click("[data-answer=discard]");
  click("[data-list=o]");
  expect(await flushPersonal()).toBe(true);
  expect(workspace.at(-1).selected).toBe("o");
  expect(workspace.at(-1).navigation.links).toEqual([link]);
  expect(rows().map(r=>r.textContent.trim())).toEqual(["원본"]);
  expect(find("#status").textContent).toContain("저장 취소를 확인하지 못했습니다");

  // An independent rename is still an unsaved edit even when the temporary
  // copy from the failed close has been explicitly discarded.
  menu(row("원본"),"rename");nameEntry("유지할 이름");
  expect(await flushPersonal()).toBe(false);
  click("#sheet-new");click("[data-list=s]");
  aux(tabs()[1]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(find("#tree-name")).toBeTruthy());
  key(find("#tree-name"),"Enter");
  expect(rows()).toHaveLength(2);
  expect(await flushPersonal()).toBe(false);
  aux(tabs()[1]);click("[data-answer=discard]");
  expect(tabs()).toHaveLength(1);
  expect(await flushPersonal()).toBe(false);
  conflict=false;
  click("#retry-save");
  expect(await flushPersonal()).toBe(true);
  await expectSaved(["유지할 이름"]);
  expect(find("#status").textContent).not.toContain("저장 취소를 확인하지 못했습니다");
});

test("F18 discard checks the latest queue and acknowledged names when delayed writes finish",async()=>{
  const {personalWriter}=await import("../../src/personal.js");
  const model=(name,collapsed=false)=>({version:1,items:[],folders:[{id:"f",name,parent:"",collapsed}]});
  const writer=()=>personalWriter({project:"queued",personal:{canvases:model("원본")}},()=>{});
  // A starts closed. A canceled copy should leave that folder as it was.
  // Edits made while the failed write is being reconciled still belong to the user.
  const pair=(autoCollapsed,userCollapsed=false)=>{
    const data=model("원본",userCollapsed);
    data.folders.unshift({id:"auto",name:"A",parent:"",collapsed:autoCollapsed});
    return data;
  };
  for (const action of ["revert","collapse","open"]) {
    let rejectProbe, restored, persisted;
    ipc.mockImplementation(async (cmd,{change})=>{
      if (change.canvases?.checkOnly) return new Promise((_,reject)=>{rejectProbe=reject;});
      if (change.canvases) throw Error("stale");
      restored=change.workspace;
      return {};
    });
    const first=personalWriter({project:"queued",personal:{canvases:pair(true)}},()=>{});
    first.edit("canvases",{...pair(false),items:[{id:"provisional",parent:"auto"}]});
    expect(await first.flush()).toBe(false);
    first.edit("canvases",pair(true));
    first.retryAfterDiscard();
    await vi.waitFor(()=>expect(rejectProbe).toBeTypeOf("function"));
    first.edit("canvases",pair(true,true));
    if (action==="revert") first.edit("canvases",pair(true));
    if (action==="open") first.edit("canvases",pair(false));
    first.edit("workspace",{selected:"o"});
    rejectProbe(Error("stale"));
    expect(await first.flush(),action).toBe(action==="revert");
    if (action!=="revert") {
      expect(first.failed("canvases")).toBe(true);
      ipc.mockImplementation(async (cmd,{change})=>{
        if (change.canvases && !change.canvases.checkOnly) persisted=change.canvases;
        if (change.workspace) restored=change.workspace;
        return {};
      });
      await first.retry();
      expect(persisted.folders.map(f=>f.collapsed)).toEqual(action==="open"?[false,false]:[true,true]);
    }
    expect(restored).toEqual({selected:"o"});
  }

  const second=writer();
  let resolveRename, fail=true;
  ipc.mockImplementation(async (cmd,{change})=>{
    if (change.workspace && fail) throw Error("workspace");
    if (change.canvases?.folders[0].name==="변경" && fail)
      return new Promise(resolve=>{resolveRename=resolve;});
    if (change.canvases && fail) throw Error("rename rejected");
    return {};
  });
  second.edit("workspace",{selected:"t"});
  expect(await second.flush()).toBe(false);
  second.edit("canvases",model("변경"));
  await vi.waitFor(()=>expect(resolveRename).toBeTypeOf("function"));
  second.edit("canvases",model("원본"));
  second.retryAfterDiscard();
  resolveRename({canvasRevision:"updated"});
  await second.flush();
  expect(second.failed("canvases")).toBe(true);
  fail=false;
  await second.retry();
  expect(await second.flush()).toBe(true);
  const last=ipc.mock.calls.findLast(([,args])=>args.change?.canvases);
  expect(last[1].change.canvases.folders[0].name).toBe("원본");
});

test("F18 discard restores only auto-expanded folders before settling a conflict",async()=>{
  let conflict=false;
  await open({},change=>{
    if (conflict && change.canvases) throw Error("another window");
    return {};
  });
  click("#sheet-new");
  click("[data-list=t]");
  addFolder("보관");save("저장본");
  fold("보관");
  expect(branch("보관").getAttribute("aria-expanded")).toBe("false");
  click("[data-list=o]");
  expect(await flushPersonal()).toBe(true);
  conflict=true;
  aux(tabs()[1]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
  expect(branch("보관").getAttribute("aria-expanded")).toBe("true");
  expect(await flushPersonal()).toBe(false);
  aux(tabs()[1]);click("[data-answer=discard]");
  expect(await flushPersonal()).toBe(true);
  expect(branch("보관").getAttribute("aria-expanded")).toBe("false");
  expect(tabs()).toHaveLength(1);
});

test("F18 a confirmed copy keeps its parent open if a later folder edit fails",async()=>{
  let hold=false, resolveCopy;
  await open({},change=>{
    if (hold && change.canvases) {
      if (!resolveCopy) return new Promise(resolve=>{resolveCopy=resolve;});
      throw Error("second write");
    }
    return {};
  });
  click("#sheet-new");click("[data-list=t]");
  addFolder("다른 폴더");addFolder("저장 위치");
  save("현재 배치");fold("저장 위치");
  click("[data-list=o]");
  expect(await flushPersonal()).toBe(true);
  hold=true;
  aux(tabs()[1]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(resolveCopy).toBeTypeOf("function"));
  key(find("#tree-name"),"Enter");
  fold("다른 폴더");
  resolveCopy({canvasRevision:"confirmed"});
  expect(await flushPersonal()).toBe(false);
  hold=false;
  aux(tabs()[1]);click("[data-answer=discard]");
  expect(await flushPersonal()).toBe(true);
  expect((await latest("canvases")).items).toHaveLength(2);
  expect(branch("저장 위치").getAttribute("aria-expanded")).toBe("true");
  expect(branch("다른 폴더").getAttribute("aria-expanded")).toBe("false");
});

test("F18 shift range excludes folder endpoints and collapsed descendants",async()=>{
  await open();
  addFolder("접힘");
  menu(branch("접힘"),"new");nameEntry("숨은 배치");
  menu(find("#tree"),"new");nameEntry("보이는 배치");
  fold("접힘");
  expect(row("숨은 배치")).toBeUndefined();
  click(row("보이는 배치"),{shiftKey:true});
  expect(branch("접힘").getAttribute("aria-pressed")).toBe("false");
  key(row("보이는 배치"),"Escape");
  click(row("보이는 배치"),{ctrlKey:true});
  click(branch("접힘"),{shiftKey:true});
  expect(branch("접힘").getAttribute("aria-pressed")).toBe("false");
  expect(row("보이는 배치").getAttribute("aria-pressed")).toBe("true");
  key(branch("접힘"),"Delete");
  expect(find("#canvas-delete-title").textContent).toContain("보이는 배치");
  click("#canvas-delete-confirm");
  await expectSaved(["숨은 배치"]);
  fold("접힘");
  expect(row("숨은 배치")).toBeTruthy();
});

test("F18 saved sheets restore by ID without copying visits or linked edits",async()=>{
  await open();
  click("[data-list=t]");
  find("[data-el=t] .rg-node").dispatchEvent(new MouseEvent("dblclick",{bubbles:true,button:0}));
  expect(all("#rg-board [data-sheet-index]")).toHaveLength(2);
  click("[data-list=o]");
  click("[data-camera=in]");
  save("출력 비교");
  expect(find(".rg-verification").hidden).toBe(true);
  expect(current().textContent.trim()).toBe("출력 비교");
  expect(rows()[0].textContent.trim()).toBe("출력 비교");
  doubleClick(row("출력 비교"));
  expect(tabs()).toHaveLength(2);
  expect(find("#visit-back").disabled).toBe(true);
  expect(all("[data-sheet-index]")).toHaveLength(1);
  expect(find("[data-el=o]")).toBeTruthy();
  key(find("#rg-board"),"Delete");
  expect(find("[data-el=o]")).toBeNull();
  click(tabs()[0]);
  expect(find("[data-el=o]")).toBeTruthy();
  const canvases=await latest("canvases"),workspace=await latest("workspace");
  expect(canvases.items[0].view.library).toBeUndefined();
  expect(canvases.items[0].view.navigation).toBeUndefined();
  expect(workspace.navigation.links).toEqual([canvases.items[0].id,canvases.items[0].id]);
  await open({workspace,canvases});
  expect(tabs().map(t=>t.textContent.trim())).toEqual(["출력 비교","출력 비교"]);
  expect(all("[data-sheet-index]")).toHaveLength(2);
  explorer(); doubleClick(row("출력 비교"));
  expect(find("[data-el=o]")).toBeTruthy();
  expect(await latest("visits")).toBeUndefined();
  await open();
  explorer(); expect(rows()).toHaveLength(0);
});

test("F18 inline rename and context creation preserve folder scope and prevent duplicates",async()=>{
  await open();
  addFolder("밸런스");
  menu(branch("밸런스"),"new"); nameEntry("첫 배치");
  expect(tabs()).toHaveLength(2);
  expect(branch("밸런스").querySelector(".rg-qty").textContent).toBe("1");
  menu(row("첫 배치"),"rename"); nameEntry("이름 <변경>");
  expect(current().textContent.trim()).toBe("이름 <변경>");
  menu(branch("밸런스"),"new"); nameEntry("이름 <변경>");
  expect(find("#tree-name").getAttribute("aria-invalid")).toBe("true");
  key(find("#tree-name"),"Escape");
  expect(rows()).toHaveLength(2);
  expect(rows().filter(e=>e.textContent.includes("변경"))).toHaveLength(1);
  expect(find("#tree .rg-tally")).toBeNull();
});

test("F18 selection moves a batch and deletion detaches open tabs only after confirmation",async()=>{
  await open();
  click("[data-list=t]"); save("A");
  click("#sheet-new"); click("[data-list=o]"); save("B");
  click("#sheet-new"); save("C");
  addFolder("정리");
  const dst=branch("정리").dataset.branch;
  const total=tabs().length;
  click(row("A"),{ctrlKey:true});click(row("B"),{shiftKey:true});
  expect(all("#tree [data-canvas][aria-pressed=true]")).toHaveLength(2);
  expect(tabs()).toHaveLength(total);
  menu(row("B"),"move");
  find("#canvas-destination").value=dst;
  click("#canvas-move-confirm");
  const stored=await latest("canvases");
  expect(stored.items.filter(i=>i.parent===dst).map(i=>i.name)).toEqual(["A","B"]);
  expect(branch("정리").querySelector(".rg-qty").textContent).toBe("2");
  menu(row("A"),"delete");
  expect(find("#canvas-delete").open).toBe(true);
  click("#canvas-delete-cancel");
  await expectSaved(["A","B","C"]);
  menu(row("A"),"delete"); click("#canvas-delete-confirm");
  await expectSaved(["C"]);
  expect(tabs()).toHaveLength(total);
  click(tabs()[0]);
  expect(find("[data-el=t]")).toBeTruthy();
  aux(tabs()[0]);
  expect(find("#unsaved").open).toBe(true);
  click("[data-answer=cancel]");
  expect(await latest("pins")).toBeUndefined();
});

test("F18 wheel closes the targeted tab and keeps unsaved work on cancel or failed save",async()=>{
  let fail=true;
  await open({},change=>{if(fail && change.canvases)throw Error("disk");return {}});
  click("[data-list=t]");
  click("#sheet-new");click("[data-list=o]");
  aux(tabs()[0]);
  expect(find("#unsaved").open).toBe(true);
  expect(find("#unsaved p")).toBeNull();
  click("[data-answer=cancel]");
  expect(tabs()).toHaveLength(2);
  aux(tabs()[0]);click("[data-answer=save]");
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
  expect(tabs()).toHaveLength(2);
  expect(find("[data-el=o]")).toBeTruthy();
  fail=false;
  find("#retry-save").click();await flushPersonal();
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(true));
  if(find("#unsaved").open) click("[data-answer=cancel]");
  aux(tabs()[0]);
  await vi.waitFor(()=>expect(tabs()).toHaveLength(1));
  const saved=await latest("canvases");
  expect(saved.items).toHaveLength(1);
  expect(saved.items[0].view.placed).toEqual(["t"]);
  aux(tabs()[0]);expect(tabs()).toHaveLength(1);
});

test("F18 folder move rejects cycles and duplicate names as one operation",async()=>{
  await open();
  addFolder("A");
  menu(branch("A"),"folder");nameEntry("B");
  const child=branch("B").dataset.branch;
  menu(branch("A"),"move");
  expect(Array.from(find("#canvas-destination").options).some(o=>o.value===child&&!o.disabled)).toBe(false);
  click("#canvas-move-cancel");
  menu(branch("B"),"new");nameEntry("동일");
  menu(find("#tree"),"new");nameEntry("동일");
  menu(find("#tree"),"new");nameEntry("유지");
  const old=await latest("canvases");
  const pair=rows().filter(el=>el.dataset.folder==="");
  expect(pair).toHaveLength(2);
  for(const b of pair) click(b,{ctrlKey:true});
  menu(pair[0],"move");
  find("#canvas-destination").value=child;
  click("#canvas-move-confirm");
  expect((await latest("canvases"))).toEqual(old);
  expect(find("#canvas-move-error").textContent).toBeTruthy();
  click("#canvas-move-cancel");
  menu(branch("A"),"delete");click("#canvas-delete-confirm");
  expect((await latest("canvases")).folders).toHaveLength(0);
  await expectSaved(["동일","유지"]);
});
