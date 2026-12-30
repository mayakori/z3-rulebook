import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { flushPersonal } = await import("../../src/workspace.js");
const all = s => [...document.querySelectorAll(s)];
const key = (el, k, flags = {ctrlKey:true}) => el.dispatchEvent(new KeyboardEvent("keydown",
  {key:k, bubbles:true, cancelable:true, ...flags}));
const button = id => find('[data-list="'+id+'"]');
const pin = id => find('[data-pin-id="'+id+'"]');
const ids = () => all("[data-pin-id]").map(b=>b.dataset.pinId);
const click = (b, opts) => b.dispatchEvent(new MouseEvent("click",{bubbles:true,...opts}));
const doc = (id,name) => ({id,name,kind:"node",category:"설비",nodes:[],notes:[],file:id+".md"});
const docs = [doc("a","가"),doc("b","나"),doc("d","다"),
  {...doc("c","출력 상한"),kind:"relation",nodes:["a","b"],text:"조건"}];
const board = find("#rg-board");
async function open(pins=null,source=docs) {
  const data = {project:crypto.randomUUID(),folder:"발전",revision:1,watching:true,warnings:[],
    docs:source,report:{issues:[],checks:{},state:"none",message:"없음"},personal:{appZoom:200,pins}};
  ipc.mockImplementation(async name=>name==="choose_folder"?data:null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
}
const toggle = () => key(board,"d");
const fav = () => find("#favorites-tab").click();
beforeEach(async()=>{await open();});
afterEach(async()=>{window.dispatchEvent(new Event("blur"));await flushPersonal();});

test("Q14 mixed selection adds only missing pins then removes all with one undo per gesture", async()=>{
  find('[data-star="a"]').click();
  button("a").click();
  find('[data-rule="c"]').click();
  expect(toggle()).toBe(false);
  fav();
  expect(ids()).toEqual(["a","c"]);
  toggle();expect(ids()).toEqual([]);
  key(board,"z");expect(ids()).toEqual(["a","c"]);
  key(board,"z");expect(ids()).toEqual(["a"]);
  key(board,"y");expect(ids()).toEqual(["a","c"]);
  expect(key(find("#find"),"d")).toBe(true);
  expect(key(board,"d",{ctrlKey:true,repeat:true})).toBe(true);
  expect(ids()).toEqual(["a","c"]);
  await flushPersonal();
  const saved = ipc.mock.calls.filter(([cmd,args])=>cmd==="save_personal"&&args.change.pins).at(-1)[1].change.pins;
  await open(saved,[doc("a","가 변경"),doc("x","출력 상한")]);fav();
  expect(ids()).toEqual(["a","c"]);
  expect(pin("a").textContent).toContain("가 변경");
  expect(pin("c").textContent).toContain("삭제됨");
});

test("Q14 list picks follow library order and moving a favorite never reorders sources",()=>{
  click(button("d"),{ctrlKey:true});click(button("a"),{ctrlKey:true});
  key(button("a"),"d");fav();expect(ids()).toEqual(["a","d"]);
  key(pin("d"),"ArrowUp",{altKey:true});expect(ids()).toEqual(["d","a"]);
  expect(all("[data-list]").map(b=>b.dataset.list)).toEqual(["a","b","d"]);
  key(pin("d"),"z");expect(ids()).toEqual(["a","d"]);
  expect(all(".rg-node")).toHaveLength(0);
});

test("Q14 folder hierarchy preserves children and rejects duplicate siblings",async()=>{
  const { folderEdit, emptyPins }=await import("../../src/favorite-model.js");
  let s=folderEdit(emptyPins(),{op:"create",id:"p",name:"설비",parent:""});
  s=folderEdit(s,{op:"create",id:"k",name:"출력",parent:"p"});
  expect(()=>folderEdit(s,{op:"create",id:"dup",name:"출력",parent:"p"})).toThrow();
  s.items=[{id:"a",kind:"node",name:"가",folder:"p"}];
  const next=folderEdit(s,{op:"dissolve",id:"p"});
  expect(next.items[0].folder).toBe("");
  expect(next.folders).toMatchObject([{id:"k",parent:""}]);
  expect(s.items[0].folder).toBe("p");
});

test("Q14 submitting the folder form creates a folder and rejects a duplicate name",()=>{
  fav();
  const create=()=>{
    find("#favorite-new").click();
    find("#favorite-title").value="설비";
    find("#favorite-form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  };
  create();
  expect(find("[data-pin-folder]")?.textContent).toContain("설비");
  expect(find("#favorite-form").hidden).toBe(true);
  create();
  expect(find("#favorite-form").hidden).toBe(false);
  expect(find("#favorite-form [role=alert]").textContent).toMatch(/이름/);
  key(find("#favorite-title"),"Escape",{});
  expect(find("#favorite-form").hidden).toBe(true);
});

test("Q14 anchors follow the original right side and reject ambiguous or removed text",async()=>{
  const { pointAt, relocate }=await import("../../src/favorite-model.js");
  const runs=[{line:30,column:1,text:"기존 증기터빈"}];
  const a=pointAt(runs[0],3);
  expect(a).toMatchObject({line:30,column:4});
  expect(relocate(a,[{line:35,column:1,text:"기존 고압 증기터빈"}])).toMatchObject({line:35,column:7});
  expect(relocate(a,[{line:30,column:1,text:"기존 설비"}])).toBeNull();
  expect(relocate(a,[{...runs[0],line:31},{...runs[0],line:33}])).toBeNull();
});

test("Q14 folder placement deduplicates claims with positions and skips missing IDs",async()=>{
  const { placement }=await import("../../src/favorite-model.js");
  const byId=new Map(docs.map(d=>[d.id,d]));
  const result=placement([{id:"a",kind:"node"},{id:"c",kind:"relation"},
    {id:"c",origin:"c",kind:"position",point:{line:1,column:1}},{id:"z",kind:"node"}],byId);
  expect(result).toMatchObject({nodes:["a","b"],claims:["c"],skipped:1});
});
