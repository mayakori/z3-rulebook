import { afterEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { control, flushPersonal } = await import("../../src/workspace.js");
const all = s => [...document.querySelectorAll(s)];
const node = (id, name) => ({id, name, kind:"node", category:"설비", nodes:[], notes:[], file:id+".md"});
const claim = (id, name, nodes) => ({ ...node(id,name),kind:"relation",nodes,text:name+" 원문" });
const docs = [node("t","증기터빈"),node("o","석유 발전기"),node("s","증기"),node("f","석유"),
  claim("oil","석유 공급 조건",["f","o"]),claim("steam","증기 공급 조건",["s","t"]),
  claim("cap","출력 상한",["t","o"])];
let data;
const field = () => find("#palette-query");
const resultIds = () => all("#palette-results [data-result]").map(el=>el.dataset.result);
const press = (key, more = {}, el = document.activeElement) => el.dispatchEvent(
  new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...more}));
const input = (value) => {
  field().value = value;
  field().dispatchEvent(new Event("input",{bubbles:true}));
};
const snapshot = () => control({command:"state",project:data.project});
const stateKeys = () => ipc.mock.calls.filter(([c])=>c==="save_personal").map(([,args])=>Object.keys(args.change)[0]);
async function open(personal = {}) {
  data = { project:crypto.randomUUID(),folder:"발전",docs,watching:true,revision:1,warnings:[],
    report:{issues:[],checks:{},state:"none",message:"없음"},personal:{appZoom:100,...personal} };
  ipc.mockImplementation(async c=>c==="choose_folder" ? data : null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  find("#rg-board").focus();
  expect(field()).toBeTruthy();
  // jsdom does not register dispatched pointer events as active hardware.
  for (const el of [field(),find("#palette-tool")]) {
    const captured=new Set();
    vi.spyOn(el,"setPointerCapture").mockImplementation(id=>captured.add(id));
    vi.spyOn(el,"hasPointerCapture").mockImplementation(id=>captured.has(id));
    vi.spyOn(el,"releasePointerCapture").mockImplementation(id=>captured.delete(id));
  }
}
afterEach(async()=>{
  press("Escape");
  await flushPersonal();
  window.dispatchEvent(new Event("blur"));
  vi.restoreAllMocks();
});

test("F09B Shift A opens the add picker and only Enter places the chosen node",async()=>{
  await open();
  const chord={code:"KeyA",shiftKey:true};
  const board=find("#rg-board");
  expect(press("a",{code:"KeyA"})).toBe(true);
  expect(press("A",{...chord,isComposing:true})).toBe(true);
  press("f",{ctrlKey:true});
  expect(document.activeElement).toBe(field());
  expect(press("A",chord)).toBe(true);
  expect(find("#command-palette").dataset.mode).toBe("find");
  press("Escape");
  board.focus();
  expect(press("A",chord)).toBe(false);
  expect(document.activeElement).toBe(field());
  expect(field().placeholder).toBe("추가할 노드 또는 명제 선택");
  expect(find("[data-operation]")).toBeNull();
  expect(resultIds()).toContain("t");
  input("증기터빈");
  expect(press("A",chord)).toBe(true);
  expect(field().value).toBe("증기터빈");
  expect((await snapshot()).placed).toEqual([]);
  press("Escape");
  expect(document.activeElement).toBe(board);
  expect((await snapshot()).placed).toEqual([]);
  expect(press("ㅁ",chord)).toBe(false);
  input("석유 발전기");
  press("Enter");
  expect((await snapshot()).placed).toEqual(["o"]);
});

test("F09B add shortcut follows the active keymap in commands and help",async()=>{
  await open();
  const {shortcuts}=await import("../../src/common.js");
  const help=find("#help-sheet");
  const keys=()=>all("[data-operation=add] kbd").map(k=>k.textContent);
  press("p",{ctrlKey:true});
  expect(keys()).toEqual(["Shift","A"]);
  press("Escape");
  try {
    shortcuts.applyKeybindings([{command:"node.add",key:"F8"}]);
    expect(press("A",{shiftKey:true})).toBe(true);
    press("p",{ctrlKey:true});
    expect(keys()).toEqual(["F8"]);
    press("Escape");
    expect(press("F8")).toBe(false);
    expect(field().placeholder).toBe("추가할 노드 또는 명제 선택");
    press("Escape");
    help.showModal=()=>{help.open=true;}; // jsdom lacks native dialogs
    find("#help").click();
    expect(find('[data-help-command="node.add"]').textContent).toBe("F8");
  } finally {
    help.open=false;
    delete help.showModal;
    shortcuts.applyKeybindings([]);
  }
});

test("F09B favorites a temporary card by shortcut without committing the preview",async()=>{
  await open();
  find("#favorites-tab").click();
  find("#rg-board").focus();
  press("p",{ctrlKey:true});input("공급망");
  const context=()=>find("[data-el=f]").dispatchEvent(new PointerEvent("pointerdown",{
    button:2,bubbles:true,cancelable:true,isPrimary:true,pointerId:9,clientX:215,clientY:200,
  }));
  context();
  expect(find("[data-graph-action=detail]")).toBe(document.activeElement);
  expect(find("[data-graph-action=favorite]")).toBeNull();
  press("Escape");
  expect(document.activeElement).toBe(field());
  context();
  const board=find("#rg-board");
  const capture=vi.spyOn(board,"setPointerCapture").mockImplementation(()=>{});
  pointer("pointerdown",find("[data-el=o]"),330,208);
  pointer("pointerup",board,330,208);
  expect(capture).not.toHaveBeenCalled();
  expect(find(".rg-graph-menu")).toBeNull();
  expect(document.activeElement).toBe(field());
  expect((await snapshot()).placed).toEqual([]);
  expect(stateKeys()).not.toContain("search");
  context();
  ipc.mockImplementation(async cmd=>cmd==="refresh_folder" ? {
    ...structuredClone(data),revision:2,report:{...data.report,message:"보고서 갱신"},
  } : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find(".rg-graph-menu")).toBeNull());
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("공급망");
  context();
  press("d",{ctrlKey:true});
  expect(document.activeElement).toBe(field());
  expect(all("[data-pin-id]").map(el=>el.dataset.pinId)).toEqual(["f"]);
  expect((await snapshot()).placed).toEqual([]);
  context();
  expect(find("[data-graph-action=favorite]").textContent).toContain("해제");
  find("[data-graph-action=favorite]").click();
  expect(find("[data-pin-id]")).toBeNull();
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("공급망");
  expect(all("[data-temporary]")).toHaveLength(2);
  press("Escape");
  expect((await snapshot()).placed).toEqual([]);
});

test("F08 restores the committed camera before undo and redo from the palette tool",async()=>{
  await open();
  const ratio=()=>find(".rg-ratio").textContent;
  const initial=ratio();
  find("[data-camera=in]").click();
  const enlarged=ratio();
  expect(enlarged).not.toBe(initial);
  const preview=()=>{
    find("#rg-board").focus();
    press("p",{ctrlKey:true});
    input("공급망");
    expect(find("[data-el=o]")).toBeTruthy();
    // The query keeps its own edit history.
    press("z",{ctrlKey:true});
    expect(find("[data-el=o]")).toBeTruthy();
    expect(document.activeElement).toBe(field());
    // Shift+Tab moves focus back from the query to the preceding tool.
    press("Tab",{shiftKey:true});
    find("#palette-tool").focus();
    expect(document.activeElement).toBe(find("#palette-tool"));
  };
  preview();
  press("z",{ctrlKey:true});
  press("Escape");
  expect(ratio()).toBe(initial);
  expect(find("#work-undo").disabled).toBe(true);
  expect(find("#work-redo").disabled).toBe(false);
  preview();
  press("y",{ctrlKey:true});
  press("Escape");
  expect(ratio()).toBe(enlarged);
  expect(find("#work-redo").disabled).toBe(true);
  expect(find("#work-undo").disabled).toBe(false);
  expect((await snapshot()).placed).toEqual([]);
});

test("F09B previews just one relation without writing and undoes the committed pair",async()=>{
  await open();
  const before = await snapshot();
  press("p",{ctrlKey:true});
  expect(document.activeElement).toBe(field());
  input("공급망");
  expect(resultIds()).toEqual(["oil","steam"]);
  expect(all("[data-el]").map(el=>el.dataset.el).sort()).toEqual(["f","o"]);
  expect(find("[data-mark=oil]")).toBeTruthy();
  press("ArrowDown");
  expect(find("[data-el=o]")).toBeNull();
  expect(find("[data-mark=steam]")).toBeTruthy();
  press("Enter",{shiftKey:true});press("Enter",{ctrlKey:true});
  expect(await snapshot()).toEqual(before);
  expect(stateKeys()).toEqual([]);
  press("Enter");
  expect((await snapshot()).selected.sort()).toEqual(["s","t"]);
  expect(document.activeElement).toBe(find("#rg-board"));
  await flushPersonal();
  expect(stateKeys()).toEqual(expect.arrayContaining(["workspace","search"]));
  expect(stateKeys()).not.toContain("visits");
  press("z",{ctrlKey:true});
  expect((await snapshot()).placed).toEqual([]);
  expect(find("#work-notice").textContent).toBe("실행 취소 배치");
  press("p",{ctrlKey:true});
  input("공급망");
  expect(find("[data-el=o]")).toBeTruthy();
  press("Escape");
  expect((await snapshot()).placed).toEqual([]);
  press("y",{ctrlKey:true});
  expect((await snapshot()).placed.sort()).toEqual(["s","t"]);
  expect(find("#work-notice").textContent).toBe("다시 실행 배치");
});

test("F09B drags a closed prompt as a caption and opens only on click",async()=>{
  await open();
  const host=find("#command-palette"), tool=find("#palette-tool");
  const dragCalls=()=>ipc.mock.calls.filter(([cmd,a])=>cmd==="caption_action" && a.action==="drag");
  const send=(el,type,x,options={})=>el.dispatchEvent(new PointerEvent(type,{
    bubbles:true,cancelable:true,pointerId:6,isPrimary:true,clientX:x,clientY:20,
    buttons:type==="pointerup" ? 0 : 1,...options,
  }));
  const click=el=>el.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,detail:1}));
  const isOpen=()=>host.hasAttribute("data-open");
  for (const target of [field(),tool]) {
    const before=dragCalls().length;
    expect(send(target,"pointerdown",100)).toBe(false);
    expect(target.hasPointerCapture(6)).toBe(true);
    expect(isOpen()).toBe(false);
    send(target,"pointermove",104);
    expect(dragCalls()).toHaveLength(before);
    send(target,"pointermove",105);
    expect(target.hasPointerCapture(6)).toBe(false);
    send(target,"pointermove",130);
    send(target,"pointerup",100);
    click(target);
    expect(dragCalls()).toHaveLength(before+1);
    expect(isOpen()).toBe(false);
  }
  find("#list-select").focus();
  send(field(),"pointerdown",80);
  send(field(),"pointerup",83);
  expect(isOpen()).toBe(false);
  click(field());
  expect(isOpen()).toBe(true);
  expect(document.activeElement).toBe(field());
  input("공급망");
  expect(send(field(),"pointerdown",80)).toBe(true);
  send(field(),"pointermove",108);
  send(field(),"pointerup",108);
  expect(dragCalls()).toHaveLength(2);
  expect(field().value).toBe("공급망");
  press("Escape");
  expect(document.activeElement).toBe(find("#list-select"));
  for (const cancel of ["pointercancel","lostpointercapture","blur"]) {
    send(field(),"pointerdown",80);
    if (cancel==="blur") window.dispatchEvent(new Event("blur"));
    else send(field(),cancel,80);
    send(field(),"pointermove",110);
    send(field(),"pointerup",110);
    click(field());
    expect(isOpen()).toBe(false);
  }
  expect(dragCalls()).toHaveLength(2);
  send(tool,"pointerdown",40);
  send(tool,"pointerup",40);
  click(tool);
  expect(host.dataset.mode).toBe("find");
  expect(document.activeElement).toBe(field());
});

test("F09B fits two new cards above the zoom tools on a short stacked canvas",async()=>{
  await open();
  const board=find("#rg-board"), popup=find("#palette-popup");
  const w=vi.spyOn(board,"clientWidth","get").mockReturnValue(480);
  const h=vi.spyOn(board,"clientHeight","get").mockReturnValue(146);
  const box=vi.spyOn(popup,"getBoundingClientRect").mockReturnValue({bottom:32});
  try {
    press("p",{ctrlKey:true});input("공급망");
    expect(parseInt(find(".rg-ratio").textContent)).toBeGreaterThanOrEqual(90);
    const cards=all("[data-el]");
    expect(cards[0].style.top).toBe(cards[1].style.top);
    expect(cards[0].style.left).not.toBe(cards[1].style.left);
    press("Escape");
  } finally {
    for (const mock of [w,h,box]) mock.mockRestore();
  }
});

test("F09B unplaced find results show the original sentence once and leave the sheet alone",async()=>{
  await open();
  press("f",{ctrlKey:true});input("공급망");
  const match=find("#palette-evidence");
  expect(match.querySelector("strong").textContent).toBe("석유 공급 조건");
  expect(match.querySelector("div").textContent).toBe("석유 공급 조건 원문");
  expect(match.querySelector("[data-open]").dataset.open).toBe("oil");
  expect((await snapshot()).placed).toEqual([]);
});

test("F09B shows unplaced search evidence while the library stays folded",async()=>{
  await open();
  const search=async()=>{
    press("f",{ctrlKey:true});input("석유 발전기");press("Enter");
    await vi.waitFor(()=>expect(find("#palette-popup").hidden).toBe(true));
    expect(find("#library .palette-hit")).toBeNull();
    expect(find("#palette-evidence strong").textContent).toBe("석유 발전기");
    expect((await snapshot()).placed).toEqual([]);
    press("Escape");
  };
  for (const id of ["#favorites-tab","#recent-tab"]) {
    find(id).click();
    await search();
    expect(find(id).getAttribute("aria-selected")).toBe("true");
  }
  find("#elements-tab").click();
  find("#rg-board").focus();
  press("b",{ctrlKey:true});
  try {
    expect(find("#library").hidden).toBe(true);
    expect(find("[data-list=o]")).toBeTruthy();
    await search();
    expect(find("#library").hidden).toBe(true);
    vi.spyOn(find(".rg-window"),"getBoundingClientRect").mockReturnValue({left:0,width:1200,right:1200});
    vi.spyOn(find(".project-slot"),"getBoundingClientRect").mockReturnValue({right:180});
    vi.spyOn(find(".rg-scene"),"getBoundingClientRect").mockReturnValue({left:0,right:240,height:580});
    press("p",{ctrlKey:true});
    expect(find("#command-palette").style.left).toBe("180px");
    expect(parseFloat(find("#command-palette").style.width)).toBeGreaterThanOrEqual(90);
  } finally {
    press("Escape");
    if (find("#library").hidden) find("#library-toggle").click();
  }
});

test("F09B cycles one input and never records IME or Codex drafts",async()=>{
  await open();
  press("p",{ctrlKey:true});input("공급망");
  field().dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  press("Enter");press("Tab");
  expect(find("#command-palette").dataset.mode).toBe("command");
  field().dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  press("Tab");
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(resultIds()).toEqual(["oil","steam"]);
  expect(all("[data-el]")).toHaveLength(0);
  press("Tab");
  expect(find("#command-palette").dataset.mode).toBe("codex");
  expect(field().value).toBe("");
  input("임시 문장");press("Enter");press("Enter",{ctrlKey:true});press("Tab");
  expect(field().value).toBe("공급망");
  expect(document.activeElement).toBe(field());
  press("Tab");press("Tab");
  expect(field().value).toBe("임시 문장");
  press("Escape");
  expect((await snapshot()).placed).toEqual([]);
  expect(stateKeys()).toEqual([]);
});

test("F09B scopes hidden results and changes only the active sheet",async()=>{
  await open();
  await control({command:"node.show",project:data.project,args:{ids:["o"]}});
  await control({command:"node.hide",project:data.project,args:{ids:["o"]}});
  press("p",{ctrlKey:true});input("공급망");
  expect(resultIds()).toEqual(["steam"]);
  press("Escape");find("#sheet-new").click();
  press("p",{ctrlKey:true});input("공급망");
  expect(resultIds()).toEqual(["oil","steam"]);
  find("[data-result=oil]").click();
  expect((await snapshot()).placed.sort()).toEqual(["f","o"]);
  all("[data-work-tab]")[0].click();
  expect((await snapshot()).placed).toEqual([]);
  expect((await snapshot()).hidden).toEqual(["o"]);
});

test("F09B Esc restores the caller and a no-op does not steal focus",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const before=await snapshot();
  const request=()=>window.dispatchEvent(new CustomEvent("rulegraph-palette",{detail:{project:data.project,reader:"reader-a"}}));
  request();input("석유");press("Escape");
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:data.project,reader:"reader-a"});
  expect(await snapshot()).toEqual(before);
  ipc.mockClear();request();input("증기터빈");press("Enter");
  expect((await snapshot()).selected).toEqual(["t"]);
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:data.project,reader:"reader-a"});
  ipc.mockClear();request();input("석유");press("Enter");
  expect((await snapshot()).selected).toEqual(["f"]);
  expect(ipc).not.toHaveBeenCalledWith("palette_window",expect.anything());
});

test("F09B handles recent commands, zero hits, preview card clicks and safe removal",async()=>{
  await open();
  press("p",{ctrlKey:true});
  expect(find("[data-operation=add]")).toBeTruthy();
  input("일치없는검색");press("Enter");press("Escape");
  press("p",{ctrlKey:true});press("Enter");
  expect(field().value).toBe("일치없는검색");
  input("공급망");find("[data-el=o] button").click();
  expect((await snapshot()).placed).toEqual(["o"]);
  press("p",{ctrlKey:true});input("제거");press("Enter");
  expect(resultIds()).toEqual(["o"]);
  press("Enter");
  expect((await snapshot()).hidden).toEqual([]);
  expect((await snapshot()).placed).toEqual([]);
  press("p",{ctrlKey:true});input("석유 발전기");
  expect(resultIds()).toContain("o");
});

function pointer(type,target,x,y,options={}) {
  target.dispatchEvent(new PointerEvent(type,{
    clientX:x,clientY:y,bubbles:true,cancelable:true,isPrimary:true,button:0,pointerId:5,...options,
  }));
}
test("F09B temporary drags preserve card spacing and undo with their displaced neighbors",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const board=find("#rg-board"), before=await snapshot();
  board.setPointerCapture=()=>{};
  board.hasPointerCapture=()=>false;
  press("p",{ctrlKey:true},board);
  input("석유 발전기");
  const source=find("[data-el=o]"), target=find("[data-el=t]");
  const delta=axis=>parseFloat(target.style[axis])-parseFloat(source.style[axis]);
  const z=parseInt(find(".rg-ratio").textContent)/100;
  const [dx,dy]=[delta("left")*z,delta("top")*z];
  pointer("pointerdown",source,0,0);
  pointer("pointermove",board,dx,dy);
  expect((await snapshot()).board).toEqual(before.board);
  pointer("pointerup",board,dx,dy);
  const result=await snapshot(), points=new Map(result.board.positions);
  expect(result.selected).toEqual(["o"]);
  expect(Math.abs(points.get("o").x-points.get("t").x)>=160 ||
    Math.abs(points.get("o").y-points.get("t").y)>=64).toBe(true);
  press("z",{ctrlKey:true},board);
  expect((await snapshot()).board.positions).toEqual(before.board.positions);
});

test("F09B only saves final label positions when a preview drag returns home",async()=>{
  await open();
  const board=find("#rg-board");
  board.setPointerCapture=()=>{};
  board.hasPointerCapture=()=>false;
  press("p",{ctrlKey:true},board);input("공급망");
  pointer("pointerdown",find("[data-mark=oil]"),340,200);
  pointer("pointermove",board,390,200);
  pointer("pointermove",board,340,200);
  pointer("pointerup",board,340,200);
  const result=await snapshot();
  expect(result.selected.sort()).toEqual(["f","o"]);
  expect(result.board.labels).toEqual([]);
});

test("F09B modified card drags select the restored sheet without committing previews",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const board=find("#rg-board"), before=await snapshot();
  board.setPointerCapture=()=>{};
  board.hasPointerCapture=()=>false;
  for (const modifier of [{shiftKey:true},{ctrlKey:true}]) {
    press("p",{ctrlKey:true},board);input("석유 발전기");
    pointer("pointerdown",find("[data-el=t]"),360,233,modifier);
    pointer("pointermove",board,390,263,modifier);
    expect(find(".rg-marquee")).toBeTruthy();
    expect(find("[data-el=o]")).toBeNull();
    pointer("pointerup",board,390,263,modifier);
    expect((await snapshot()).board.positions).toEqual(before.board.positions);
  }
});

test("F09B accepts the same IDs after a metadata-only folder refresh",async()=>{
  await open();
  ipc.mockImplementation(async cmd=>cmd==="refresh_folder" ? {
    ...structuredClone(data),revision:2,warnings:["원본 외 경고"],
  } : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#warnings").hidden).toBe(false));
  press("p",{ctrlKey:true});input("공급망");press("Enter");
  expect((await snapshot()).selected.sort()).toEqual(["f","o"]);
});

test("F09B removes transient cards on zero hits but keeps the last camera until Escape",async()=>{
  await open();
  await control({command:"node.show",project:data.project,args:{ids:["t","o"]}});
  await control({command:"node.move",project:data.project,args:{id:"o",x:4000,y:0}});
  find("[data-camera=reset]").click();
  find("#rg-board").focus();
  const world=find("#rg-world"), start=world.style.transform;
  press("p",{ctrlKey:true});input("석유 발전기");
  const moved=world.style.transform;
  expect(moved).not.toBe(start);
  input("결과없음");
  expect(world.style.transform).toBe(moved);
  expect(all(".palette-preview")).toHaveLength(0);
  press("Escape");
  expect(world.style.transform).toBe(start);
});

test("F09B asks once before connecting to an existing node",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const original=await snapshot(), dialog=find("#palette-confirm");
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  press("p",{ctrlKey:true});input("증기 공급 조건");press("Enter");
  await vi.waitFor(()=>expect(dialog.open).toBe(true));
  find("#palette-confirm [data-no]").click();
  expect(await snapshot()).toEqual(original);
  expect(document.activeElement).toBe(field());
  press("Enter");
  await vi.waitFor(()=>expect(dialog.open).toBe(true));
  find("#palette-confirm [data-yes]").click();
  expect((await snapshot()).placed.sort()).toEqual(["s","t"]);
});

test("F09B checks for source removal even before the next periodic refresh",async()=>{
  await open();
  press("p",{ctrlKey:true});input("공급망");
  ipc.mockImplementation(async(cmd,args)=>cmd==="refresh_folder" && args.force
    ? {...data,revision:2,docs:docs.filter(d=>d.id!=="oil")} : null);
  press("Enter");
  expect((await snapshot()).placed).toEqual([]);
  expect(find("[data-result=oil]")?.getAttribute("aria-disabled")).toBe("true");
  expect(stateKeys()).toEqual([]);
});

test("F09B forbids commit while a CLI catalog replacement is pending",async()=>{
  await open();
  press("p",{ctrlKey:true});input("공급망");
  const sync=Promise.withResolvers();
  ipc.mockImplementation(async cmd=>cmd==="refresh_folder" ? sync.promise : null);
  const applying=control({command:"sync",args:{},project:data.project});
  press("Enter");
  const edits=stateKeys();
  sync.resolve({...data,revision:2,docs:docs.filter(d=>d.id!=="oil")});
  await applying;
  expect(edits).toEqual([]);
  expect((await snapshot()).placed).toEqual([]);
});

test("F09B pending refresh prevents stale and superseded commits",async()=>{
  await open();
  const deferred=Promise.withResolvers();
  ipc.mockImplementation(async name=>name==="refresh_folder" ? deferred.promise : null);
  press("p",{ctrlKey:true});input("공급망");
  window.dispatchEvent(new Event("focus"));
  press("Enter");
  expect(stateKeys()).toEqual([]);
  deferred.resolve({...data,revision:2,docs:docs.filter(x=>x.id!=="oil")});
  await vi.waitFor(()=>expect(find("[data-result=oil]")?.getAttribute("aria-disabled")).toBe("true"));
  expect((await snapshot()).placed).toEqual([]);
  expect(stateKeys()).toEqual([]);
  const later=Promise.withResolvers();
  ipc.mockImplementation(async name=>name==="refresh_folder" ? later.promise : null);
  input("증기 공급 조건");
  window.dispatchEvent(new Event("focus"));
  press("Enter");input("증기");later.resolve(null);
  expect((await snapshot()).placed).toEqual([]);
});

test("F09B restores the actual card or mark after replacing preview elements",async()=>{
  await open();
  await control({command:"node.show",project:data.project,args:{ids:["t","o"]}});
  for (const target of ["[data-el=t] button","[data-mark=cap]"]) {
    find(target).focus();
    press("p",{ctrlKey:true});input("공급망");press("Escape");
    expect(document.activeElement).toBe(find(target));
  }
  find("#list-select").focus();
  pointer("pointerdown",field(),110,10);
  field().focus();input("석유");press("Escape");
  expect(document.activeElement).toBe(find("#list-select"));
});

test("F09B revalidates external deletions before committing",async()=>{
  await open();
  press("p",{ctrlKey:true});input("공급망");
  ipc.mockImplementation(async cmd=>cmd==="refresh_folder" ? {...data,revision:2,docs:docs.filter(d=>d.id!=="oil")} : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("[data-result=oil]")?.getAttribute("aria-disabled")).toBe("true"));
  press("Enter");
  expect((await snapshot()).placed).toEqual([]);
  input("공급");
  expect(resultIds()).toEqual(["steam"]);
});

test("F09C sends only concise references once through the injected boundary",async()=>{
  const {createSender}=await import("../../src/codex.js");
  const send=vi.fn(async()=>{});
  const submit=createSender(send);
  const ref={kind:"node",id:"t",name:"증기터빈"};
  const items=[{ref,text:"원문"}];
  await submit("  ",items);
  await Promise.all([submit("질문",items),submit("질문",items)]);
  expect(send.mock.calls).toEqual([[{question:"질문",references:[ref]}]]);
});

test("F09C connects explicitly and submits one question to the bound folder",async()=>{
  await open();
  const threadId=crypto.randomUUID();
  const answer=Promise.withResolvers();
  let connected=false;
  ipc.mockImplementation(async (cmd,args)=>{
    if(cmd==="codex_connect") {
      expect(args.project).toBe(data.project);
      connected=true;
      return {threadId};
    }
    if(cmd==="codex_status")return connected?{threadId}:null;
    if(cmd==="codex_send")return answer.promise;
    return null;
  });
  const enter=()=>press("Enter");
  press("P",{ctrlKey:true,shiftKey:true});
  input("질문");
  expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_send")).toBe(false);
  find("#codex-connect").click();
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  expect(find("#codex-status").textContent).not.toContain(threadId.slice(0,8));
  press("Enter",{ctrlKey:true});
  expect(find("#codex-review").textContent).toContain(threadId);
  press("Enter",{ctrlKey:true});
  enter(); enter();
  const calls=ipc.mock.calls.filter(([cmd])=>cmd==="codex_send");
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toMatchObject({project:data.project,threadId,question:"질문",references:[]});
  calls[0][1].receipt.onmessage("turn");
  expect(find("#codex-status").textContent).toContain("요청 접수");
  answer.resolve({threadId,answer:"<b>완료</b>"});
  await vi.waitFor(()=>expect(find("#codex-status").textContent).toContain("<b>완료</b>"));
  expect(find("#codex-status b")).toBeNull();
  const line=find("#codex-status .codex-session");
  expect(line.querySelector("#codex-open")).toBeTruthy();
  expect(line.textContent).toBe("Codex에서 열기");
  expect(line.querySelector("[title],.codex-id,.codex-notice")).toBeNull();
  expect(line.previousElementSibling).toBe(find(".codex-answer"));
  expect(line.contains(find(".codex-answer"))).toBe(false);
  find("#codex-open").click();
  expect(ipc).toHaveBeenCalledWith("codex_open",{project:data.project,threadId});
  expect(field().value).toBe("질문");
});

test("F09C isolates in-flight questions and preserves disconnect warnings",async()=>{
  const pending=Promise.withResolvers();
  let attempts=0;
  async function start(threadId){
    await open();
    let live={threadId};
    ipc.mockImplementation(async cmd=>{
      if(cmd==="codex_status")return live;
      if(cmd==="codex_send"){
        if(++attempts===1)return pending.promise;
        live=null;
        throw "전송 결과가 불확실합니다.";
      }
      return null;
    });
    press("P",{ctrlKey:true,shiftKey:true});
    await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
    input("질문");
    press("Enter");
  }
  await start("first");
  press("Escape");
  vi.restoreAllMocks();
  await start("second");
  expect(attempts).toBe(2);
  await vi.waitFor(()=>expect(find("#codex-connect")).toBeTruthy());
  pending.resolve({threadId:"first",answer:"late"});
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(find("#codex-status").textContent).toContain("불확실");
  expect(find("#codex-status").textContent).not.toContain("late");
});

test("F09C first Enter connects and sends the selected references once",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const connect=Promise.withResolvers();
  const threadId=crypto.randomUUID();
  const calls=name=>ipc.mock.calls.filter(([cmd])=>cmd===name);
  ipc.mockImplementation(async cmd=>{
    if(cmd==="codex_connect")return connect.promise;
    if(cmd==="codex_send")return {threadId,answer:"완료"};
    return null;
  });
  press("`",{ctrlKey:true});
  input(" ");
  press("Enter");
  input("첫 질문");
  press("Enter",{isComposing:true});
  press("Enter",{ctrlKey:true});
  press("Enter",{ctrlKey:true});
  expect(calls("codex_connect")).toHaveLength(0);
  press("Enter");press("Enter");
  expect(calls("codex_connect")).toEqual([["codex_connect",{project:data.project}]]);
  expect(calls("codex_send")).toHaveLength(0);
  connect.resolve({threadId});
  await vi.waitFor(()=>expect(find(".codex-answer")?.textContent).toBe("완료"));
  expect(calls("codex_send")).toHaveLength(1);
  expect(calls("codex_send")[0][1]).toMatchObject({project:data.project,threadId,
    question:"첫 질문",references:[{id:"t",kind:"node"}]});
  input("후속 질문");
  press("Enter");
  expect(calls("codex_connect")).toHaveLength(1);
  expect(calls("codex_send")[1][1]).toMatchObject({threadId,question:"후속 질문"});
});

test("F09C cancels pending automatic sends on edits or connection failure",async()=>{
  await open();
  const show=()=>press("P",{ctrlKey:true,shiftKey:true});
  show();
  input("초안");
  const wait=Promise.withResolvers();
  let attempts=0;
  ipc.mockImplementation(async cmd=>{
    if(cmd==="codex_connect"){
      if (++attempts===1) throw "연결 실패";
      return wait.promise;
    }
    return null;
  });
  press("Enter");
  await vi.waitFor(()=>expect(find("#codex-status").textContent).toContain("연결 실패"));
  expect(attempts).toBe(1);
  expect(field().value).toBe("초안");
  press("Enter");
  expect(attempts).toBe(2);
  input("수정");
  wait.resolve({threadId:"new"});
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  expect(field().value).toBe("수정");
  expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_send")).toBe(false);
});

async function cancelConnection(cancel){
  await open();
  const wait=Promise.withResolvers();
  ipc.mockImplementation(async cmd=>cmd==="codex_connect"?wait.promise:null);
  const show=()=>press("P",{ctrlKey:true,shiftKey:true});
  show();
  input("초안");
  press("Enter");
  expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_connect")).toBe(true);
  cancel(show);
  wait.resolve({threadId:"new"});
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_send")).toBe(false);
}

test("F09C cancels automatic send when composition starts during connection",async()=>{
  try {
    await cancelConnection(()=>field().dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true})));
  } finally {
    field().dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  }
});

test("F09C reopening a closed draft never revives a pending send",async()=>{
  await cancelConnection(show=>{press("Escape");show();});
});

test("F09C app controls keep the editing session visible during a node move",async()=>{
  await open();
  press("P",{ctrlKey:true,shiftKey:true});
  input("배치");
  expect(find("#codex-status").textContent).toContain("앱 제어");
  await control({command:"node.show",project:data.project,args:{ids:["t"]}});
  await control({command:"node.move",project:data.project,args:{id:"t",x:124,y:100}});
  expect(find("#codex-tray").hidden).toBe(false);
  expect(field().value).toBe("배치");
  expect(find("[data-el=t]").style.left).toBe("124px");
});

test("F09C queues different questions with frozen attachments and cancels waiting turns",async()=>{
  await open();
  await control({command:"selection.set",project:data.project,args:{id:"t"}});
  const first=Promise.withResolvers(),second=Promise.withResolvers();
  const sent=[];
  const threadId="queue";
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="codex_status")return {threadId};
    if(cmd==="codex_send"){
      sent.push(args);
      return sent.length===1 ? first.promise : second.promise;
    }
  });
  press("`",{ctrlKey:true});
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  input("먼저");press("Enter");press("Enter");
  input("다음");press("Enter");
  find(".codex-item button:last-child").click();
  input("취소");press("Enter");
  input("편집 중");
  expect(sent).toHaveLength(1);
  expect(all(".codex-waiting")).toHaveLength(2);
  expect(find("#codex-status").textContent).toContain("대기 2건");
  all(".codex-waiting button")[1].click();
  expect(all(".codex-waiting")).toHaveLength(1);
  first.resolve({threadId,answer:"첫 답변"});
  await vi.waitFor(()=>expect(sent).toHaveLength(2));
  expect(sent[1]).toMatchObject({question:"다음",references:[{id:"t"}]});
  second.resolve({threadId,answer:"둘째 답변"});
  await vi.waitFor(()=>expect(find(".codex-answer")?.textContent).toContain("둘째 답변"));
  expect(find(".codex-answer").textContent).toContain("첫 답변");
  expect(field().value).toBe("편집 중");
  expect(sent).toHaveLength(2);
});

test("F09C serializes requests from two windows and stops on failure",async()=>{
  const {turnQueue}=await import("../../src/codex.js");
  const log=[];
  const gate=Promise.withResolvers();
  const a=turnQueue("same"),b=turnQueue("same");
  const first=a(async()=>{log.push(1);await gate.promise;});
  const second=b(async()=>{log.push(2);});
  const third=a(async()=>{log.push(3);});
  expect(log).toEqual([1]);
  gate.resolve();
  await Promise.all([first,second,third]);
  expect(log).toEqual([1,2,3]);
  await open();
  const failed=Promise.withResolvers();
  ipc.mockImplementation(async cmd=>cmd==="codex_status"?{threadId:"x"}:cmd==="codex_send"?failed.promise:null);
  press("P",{ctrlKey:true,shiftKey:true});
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  for(const text of ["첫 요청","이어서 수정"]){input(text);press("Enter");}
  failed.reject("전송 결과가 불확실합니다.");
  await vi.waitFor(()=>expect(find("#codex-status").textContent).toContain("불확실"));
  expect(find("#codex-status").textContent).toContain("미전송 1건");
  expect(ipc.mock.calls.filter(([cmd])=>cmd==="codex_send")).toHaveLength(1);
});

test("F09C connection cancellation belongs to the original request",async()=>{
  await open();
  const pending=Promise.withResolvers();
  const threadId="ready";
  const sent=[];
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="codex_connect")return pending.promise;
    if(cmd==="codex_send"){sent.push(args.question);return {threadId,answer:"확인"};}
    return null;
  });
  const show=()=>press("P",{ctrlKey:true,shiftKey:true});
  show();input("취소");press("Enter");press("Escape");
  show();input("유지");press("Enter");
  pending.resolve({threadId});
  await vi.waitFor(()=>expect(find(".codex-answer")).toBeTruthy());
  expect(sent).toEqual(["유지"]);
});

test("F09C failure blocks waiting jobs in sibling windows only until resubmission",async()=>{
  const {turnQueue}=await import("../../src/codex.js");
  const a=turnQueue("shared"),b=turnQueue("shared");
  const log=[];
  const first=a(async()=>false);
  const second=b(async blocked=>log.push(blocked));
  await Promise.all([first,second]);
  await b(async blocked=>log.push(blocked));
  expect(log).toEqual([true,false]);
});

test("F09C closing after auto submission cannot enqueue the same pending edit",async()=>{
  await open();
  const answer=Promise.withResolvers();
  ipc.mockImplementation(async cmd=>cmd==="codex_connect"?{threadId:"active"}:
    cmd==="codex_send"?answer.promise:null);
  const show=()=>press("P",{ctrlKey:true,shiftKey:true});
  show();input("수정");press("Enter");
  await vi.waitFor(()=>expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_send")).toBe(true));
  press("Escape");show();press("Enter");
  const count=all(".codex-waiting").length;
  answer.resolve({threadId:"active",answer:"완료"});
  await vi.waitFor(()=>expect(find("#codex-open")).toBeTruthy());
  expect(count).toBe(0);
  expect(ipc.mock.calls.filter(([cmd])=>cmd==="codex_send")).toHaveLength(1);
});
