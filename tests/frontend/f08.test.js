import { afterEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";
const ipc = mount("workspace.html","main");
const originalChannel = globalThis.BroadcastChannel;
const { flushPersonal, control } = await import("../../src/workspace.js");
const press = (key, el = find("#rg-board")) => el.dispatchEvent(new KeyboardEvent("keydown",
  { key, ctrlKey:true, bubbles:true, cancelable:true }));
const node = id => ({id,kind:"node",name:"이름-"+id,category:"설비",file:id+".md",nodes:[],notes:[]});
const docs = [node("t"), node("o"), node("s")];
const card = id => find("[data-el="+id+"]");
const open = async () => {
  let channel;
  const sent=[];
  globalThis.BroadcastChannel = class {
    constructor(name) { if (name.includes(".favorites.")) channel=this; }
    postMessage(msg) {sent.push(msg);}
    close() {}
  };
  const data={project:crypto.randomUUID(),folder:"설비",docs,revision:1,watching:true,warnings:[],
    report:{issues:[],checks:{},state:"none",message:"없음"},personal:{appZoom:200}};
  ipc.mockImplementation(async name=>name==="choose_folder"?data:null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  const send=(label,type,extra={})=>channel.onmessage({data:{type,label,revision:1,...extra}});
  const toggle=(label,id)=>{
    send(label,"toggle",{item:node(id)});
    return sent.findLast(m=>m.type==="record" && m.label===label)?.token;
  };
  return {toggle, send, sent, data};
};
const pinNode = id => {
  find("#list-select").click();
  const row=find("[data-list="+id+"]");
  row.click();
  press("d",row);
  find("#list-select").click();
};
const pins=()=>Array.from(document.querySelectorAll("[data-pin-id]"),b=>b.dataset.pinId);
afterEach(async ()=>{
  await flushPersonal();
  window.dispatchEvent(new Event("blur"));
  globalThis.BroadcastChannel = originalChannel;
});
test("F08 reader pinning leaves main undo and redo independent",async()=>{
  const {toggle,send}=await open();
  find("[data-list=t]").click();
  const token=toggle("reader-one","o");
  send("reader-two","toggle",{item:node("o"),expected:false});
  find("#favorites-tab").click();
  expect(pins()).toEqual(["o"]);
  press("z");
  expect(card("t")).toBeNull();
  expect(pins()).toEqual(["o"]);
  expect(token).toBeTruthy();
  toggle("reader-two","s");
  send("reader-two","undo",{token});
  expect(pins()).toEqual(["o","s"]);
  send("reader-one","undo",{token});
  expect(pins()).toEqual(["s"]);
  press("y");
  expect(card("t")).toBeTruthy();
  send("reader-one","redo",{token});
  expect(pins()).toEqual(["o","s"]);
});

test("F08 removing a pin in the reader records only the confirmed removal in that window",async()=>{
  const {toggle,send,sent}=await open();
  find("#favorites-tab").click();
  toggle("reader-a","o");
  const request={item:node("o"),pinRevision:sent.findLast(m=>m.type==="state").pinRevision};
  send("reader-b","unpin",request);
  const records=()=>sent.filter(m=>m.type==="record" && m.label==="reader-b");
  expect(records()).toHaveLength(1);
  const {token,command}=records()[0];
  expect(command).toBe("고정 해제");
  expect(pins()).toEqual([]);
  press("z");
  expect(pins()).toEqual([]);
  send("reader-b","undo",{token});
  expect(pins()).toEqual(["o"]);
  send("reader-b","unpin",request);
  expect(records()).toHaveLength(1);
  expect(pins()).toEqual(["o"]);
  send("reader-b","redo",{token});
  expect(pins()).toEqual([]);
});

test("F08 pin undo merges different keys and defers later changes of the same key",async()=>{
  const {toggle,send}=await open();
  pinNode("t");
  toggle("reader-a","o");
  find("#favorites-tab").click();
  press("z"); expect(pins()).toEqual(["o"]);
  press("y"); expect(pins()).toEqual(["t","o"]);
  const off=toggle("reader-a","t");
  const on=toggle("reader-b","t");
  press("z");
  expect(pins()).toEqual(["o","t"]);
  expect(find("#work-notice").textContent).toContain("보류");
  send("reader-b","undo",{token:on});
  send("reader-a","undo",{token:off});
  press("z"); expect(pins()).toEqual(["o"]);
});

test("F08 undo of an added pin keeps the later order of other pins",async()=>{
  const {pinHistory}=await import("../../src/pin-history.js");
  const {moveItem,togglePins}=await import("../../src/favorite-model.js");
  const [t,o,s]=docs.map(d=>({...d,folder:""}));
  let model={version:1,folders:[],items:[t,o]};
  const edits=pinHistory({current:()=>model,publish:next=>{model=next;},blocked:()=>false});
  const capture=next=>{
    const step=edits.capture(next,"고정 추가");
    model=next;
    return step;
  };
  const reader=capture(togglePins(model,[s]));
  const reorder=capture(moveItem(model,o,"",0));
  reader.apply(false);
  expect(model.items.map(p=>p.id)).toEqual(["o","t"]);
  reader.apply(true);
  expect(model.items.map(p=>p.id)).toEqual(["o","t","s"]);
  reorder.apply(false);
  expect(model.items.map(p=>p.id)).toEqual(["t","o","s"]);
  const point={...t,kind:"position",origin:"t",point:{line:10,column:1,left:"",right:"A"}};
  const mark=capture(togglePins(model,[point]));
  const moved={...point,point:{...point.point,right:"B"}};
  model={...model,items:[t,o,s,moved]};
  expect(()=>mark.apply(false)).toThrow(/충돌/);
  expect(model.items.at(-1).point.right).toBe("B");
});

test("F08 replacing only the sheet keeps document pin receipts valid",async()=>{
  const {toggle,send,data}=await open();
  const token=toggle("reader-a","o");
  ipc.mockImplementation(async cmd=>cmd==="refresh_folder"?data:null);
  await control({command:"sync",project:data.project,args:{personal:true,replaceSheet:true}});
  find("#favorites-tab").click();
  expect(pins()).toEqual(["o"]);
  send("reader-a","undo",{token});
  expect(pins()).toEqual([]);
});

test("F08 feedback uses one plain command and does not capture text input",async()=>{
  await open();
  find("[data-list=t]").click();
  find("#palette-query").focus();
  expect(press("z",find("#palette-query"))).toBe(true);
  expect(card("t")).toBeTruthy();
  find("#rg-board").focus();
  press("z");
  const toast=find("#work-notice");
  expect(toast.textContent).toMatch(/^실행 취소\s*배치$/);
  expect(toast.querySelector("button")).toBeNull();
  expect(toast.textContent).not.toContain("이름");
  press("y");
  expect(find("#work-notice")).toBe(toast);
  expect(toast.textContent).toMatch(/^다시 실행\s*배치$/);
  expect(card("t")).toBeTruthy();
});

test("F08 fades the current command before hiding and cancels obsolete completions",async()=>{
  await open();
  find("[data-list=t]").click();
  const toast=find("#work-notice");
  const animations=[];
  toast.animate=vi.fn((frames, options)=>{
    const animation={frames,options,cancel:vi.fn()};
    animations.push(animation);
    return animation;
  });
  vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
  try {
    press("z");
    vi.advanceTimersByTime(2700);
    expect(animations).toHaveLength(1);
    expect(animations[0].frames.map(frame=>frame.opacity)).toEqual([1,0]);
    expect(animations[0].options.duration).toBeGreaterThan(0);
    expect(toast.hidden).toBe(false);
    const obsolete=animations[0].onfinish;
    press("y");
    expect(animations[0].cancel).toHaveBeenCalledOnce();
    obsolete();
    expect(toast.hidden).toBe(false);
    expect(toast.textContent).toBe("다시 실행 배치");
    vi.advanceTimersByTime(2700);
    expect(animations).toHaveLength(2);
    expect(toast.hidden).toBe(false);
    animations[1].onfinish();
    expect(toast.hidden).toBe(true);
    press("z");
    find("[data-list=o]").click();
    expect(animations).toHaveLength(3);
    expect(toast.hidden).toBe(false);
    animations[2].onfinish();
    expect(toast.hidden).toBe(true);
  } finally {
    delete toast.animate;
    vi.useRealTimers();
  }
});

test("F08 closing a tab retires only its layout and leaves global pins",async()=>{
  await open();
  const dialog=find("#unsaved");
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new Event("close"));};
  pinNode("o");
  find("[data-list=t]").click();
  find("#sheet-new").click();
  find("[data-work-tab='0']").click();
  find("[data-close-tab='0']").click();
  expect(find("#unsaved").open).toBe(true);
  find('[data-answer="discard"]').click();
  expect(document.querySelectorAll("[data-work-tab]")).toHaveLength(1);
  press("z");
  find("#favorites-tab").click();
  expect(pins()).toEqual([]);
  expect(card("t")).toBeNull();
  press("y");expect(pins()).toEqual(["o"]);
  expect(find("#work-redo").disabled).toBe(true);
});

test("F08 a new sheet branch discards operations on unreachable forward sheets",async()=>{
  await open();
  find("[data-list=t]").click();
  pinNode("o");
  const enter = () => find("[data-el=t] button").dispatchEvent(new MouseEvent("dblclick",{bubbles:true,button:0}));
  enter();
  find("[data-list=s]").click();
  expect(card("s")).toBeTruthy();
  find("#visit-back").click();
  enter();
  expect(find("#visit-forward").disabled).toBe(true);
  press("z");
  find("#favorites-tab").click();
  expect(pins()).toEqual([]);
  expect(card("t")).toBeTruthy();
});

test("F08 a fresh pin branch at capacity can still undo the oldest active receipt",async()=>{
  const {toggle,send,sent}=await open();
  const tokens=Array.from({length:256},()=>toggle("reader-a","t"));
  const undo=token=>send("reader-a","undo",{token});
  undo(tokens.pop());
  undo(toggle("reader-a","o"));
  for (const token of tokens.reverse()) undo(token);
  expect(sent.at(-1)).toMatchObject({type:"applied", token:tokens.at(-1)});
  find("#favorites-tab").click();
  expect(pins()).toEqual([]);
},20000);

test("F08 neutral wheel gesture preserves the old redo branch",async()=>{
  const {graphHistory}=await import("../../src/graph-history.js");
  const actions=new Map(), restore=vi.fn(), page={};
  const h=graphHistory({commands:{register:c=>actions.set(c.id,c)},current:()=>({page}),
    graph:{dragging:()=>false,restoreCamera:restore},list:{dragging:()=>false}});
  const c=z=>({x:0,y:0,z});
  h.camera(c(1),c(2));actions.get("graph.undo").run();
  h.camera(c(1),c(1.1),true,100);
  h.camera(c(1.1),c(1),true,160);
  expect(actions.get("graph.redo").enabled({rulesView:true,boardFocused:true})).toBe(true);
  actions.get("graph.redo").run();expect(restore).toHaveBeenLastCalledWith(c(2));
});
