import { afterEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";
import { findTargets } from "../../src/palette-model.js";

const ipc = mount("workspace.html", "main");
const { control, flushPersonal } = await import("../../src/workspace.js");
const field = find("#palette-query");
const press = (key, ctrlKey=false) => document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown", {key, ctrlKey, cancelable:true, bubbles:true}));
function type(text) {
  field.value = text;
  field.dispatchEvent(new Event("input",{bubbles:true}));
}
const searches = () => ipc.mock.calls.filter(([cmd,a])=>cmd==="save_personal" && a.change.search);
const node = (id, name) => ({id, name, kind:"node", category:"설비", nodes:[], notes:[], file:id+".md"});
let catalog;
async function open(issues=[]) {
  catalog = {
    project:crypto.randomUUID(), folder:"발전", revision:1, warnings:[], watching:true,
    personal:{appZoom:100}, report:{issues,checks:{},state:"none",message:"검사 완료"},
    docs:[
      {...node("t","증기터빈"),intro:{definition:"팽창하는 증기로 회전축을 돌린다."}},
      node("o","석유 발전기"),
      {...node("c","출력 상한"),kind:"relation",nodes:["t","o"],
        text:"증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다."},
      {...node("def","증기터빈 정의"),kind:"definition",nodes:["t"],text:"팽창하는 증기로 발전한다."},
    ],
  };
  ipc.mockImplementation(async cmd=>cmd==="choose_folder" ? catalog : cmd==="open_article" ? "reader-cap" : null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  find("#rg-board").focus();
}
async function confirmed(text) {
  press("f",true);
  type(text);
  press("Enter");
  await vi.waitFor(()=>expect(find("#palette-popup").hidden).toBe(true));
}
async function launch() {
  const button=find("#palette-evidence [data-open=c]");
  button.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));
  button.focus();
  button.click();
  await vi.waitFor(()=>expect(ipc).toHaveBeenCalledWith("open_article", {id:"c",project:catalog.project}));
  await flushPersonal();
}
const returned = () => window.dispatchEvent(new CustomEvent("rulegraph-return",{detail:"reader-cap"}));
afterEach(async()=>{
  press("Escape");
  await flushPersonal();
  window.dispatchEvent(new CustomEvent("rulegraph-released",{detail:"reader-cap"}));
});

test("F09A returns to the exact confirmed search without a second history write",async()=>{
  await open();
  await confirmed("출력 상한");
  await launch();
  const saved=searches().length;
  expect(saved).toBeGreaterThan(0);
  returned();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("출력 상한");
  expect(find("#palette-popup").hidden).toBe(false);
  expect(find("[data-result=c]").ariaSelected).toBe("true");
  expect((await control({command:"state",project:catalog.project})).placed).toEqual([]);
  await flushPersonal();
  expect(searches()).toHaveLength(saved);
});

test("F09A a newer query survives an older reader returning",async()=>{
  await open();
  await confirmed("출력 상한");
  await launch();
  press("f",true);
  type("ㅈㄱㅌㅂ");
  returned();
  expect(field.value).toBe("ㅈㄱㅌㅂ");
  expect(document.activeElement).toBe(field);
  expect([...document.querySelectorAll("[data-result]")].map(b=>b.dataset.result)).toEqual(["t","def"]);
  expect(find("[data-temporary]")).toBeNull();
});

test("F09A expanded definition hits show the chosen source even for a placed node",async()=>{
  await open();
  find("[data-list=t]").click();
  const before = await control({command:"state",project:catalog.project});
  press("f",true);
  type("증기");
  find("[data-result=t] [data-more]").click();
  find("[data-result=t] .palette-snippet").dispatchEvent(new PointerEvent("pointermove",{
    bubbles:true, clientX:25, clientY:40,
  }));
  expect(find("#palette-evidence div")?.textContent).toBe("팽창하는 증기로 회전축을 돌린다.");
  expect(document.activeElement).toBe(field);
  await flushPersonal();
  expect(searches()).toHaveLength(0);
  find("[data-result=t] .palette-snippet").click();
  await vi.waitFor(()=>expect(find("#palette-popup").hidden).toBe(true));
  expect(find("#palette-evidence div")?.textContent).toBe("팽창하는 증기로 회전축을 돌린다.");
  expect(find("#palette-evidence [data-node-open=t]")).toBeTruthy();
  expect((await control({command:"state",project:catalog.project})).placed).toEqual(before.placed);
});

test("F09A fuzzy unit hits stay within the closest matching occurrence",()=>{
  const docs=[{id:"b",name:"강화 효과",kind:"relation",nodes:["t","u"],text:"강화 후 출력"}];
  const report={issues:[{targets:["b"],evidence:"100 kW × 1.3 = 130 kW"}]};
  const [row]=findTargets({docs, report, mode:"find"},"13kW");
  expect(row.hits[0].indices).toEqual([15,16,19,20]);
});

test("F09A a changed comparison cannot be confirmed as its old occurrence",async()=>{
  const issue=evidence=>({targets:["c"],related:[],message:"출력 초과",kind:"violation",evidence});
  await open([issue("130 kW > 125 kW")]);
  press("f",true);
  type("130kW");
  expect(find("[data-result=c]")).toBeTruthy();
  const next={...catalog,revision:2,report:{...catalog.report,issues:[issue("130 kW > 127 kW")]}};
  ipc.mockImplementation(async name=>name==="refresh_folder" ? next : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("[data-result=c]")?.textContent).toContain("127"));
  expect(find("[data-result=c]").ariaSelected).toBe("false");
  press("Enter");
  await flushPersonal();
  expect(searches()).toEqual([]);
});

test("F09A moving between phrases invalidates an earlier pending confirmation",async()=>{
  await open();
  press("f",true);
  type("총출력");
  find("[data-result=c] [data-more]").click();
  const check=Promise.withResolvers();
  ipc.mockImplementation(async (name,args)=>name==="refresh_folder" && args.force ? check.promise : null);
  find("[data-result=c] [data-hit='1']").click();
  find("[data-result=c] [data-hit='0']").dispatchEvent(new PointerEvent("pointermove",{
    bubbles:true,clientX:15,clientY:40,
  }));
  check.resolve(null);
  await vi.waitFor(async()=>expect(await control({command:"flush",project:catalog.project})).toEqual({flushed:true}));
  expect(find("#palette-popup").hidden).toBe(false);
  expect(searches()).toHaveLength(0);
  press("Enter");
  await vi.waitFor(()=>expect(find("#palette-popup").hidden).toBe(true));
});

test("F09A a vanished phrase is not a confirmed empty search",async()=>{
  await open();
  press("f",true);
  type("총출력");
  expect(find("[data-result=c]")).toBeTruthy();
  const next={...catalog,revision:2,docs:catalog.docs.map(d=>d.id==="c" ? {...d,text:"상한 적용"} : d)};
  ipc.mockImplementation(async name=>name==="refresh_folder" ? next : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("[data-result=c]")).toBeNull());
  press("Enter");
  await flushPersonal();
  expect(searches()).toHaveLength(0);
  type("다른 검색어");
  press("Enter");
  await flushPersonal();
  expect(searches().at(-1)[1].change.search.items.map(r=>r.text)).toEqual(["다른 검색어"]);
});

const compose = (phase, data="") => field.dispatchEvent(
  new CompositionEvent("composition"+phase,{data,bubbles:true}));
const results = () => [...document.querySelectorAll("#palette-results [data-result]")].map(r=>r.dataset.result);

test("F09A previews an uncommitted first consonant without changing the IME selection",async()=>{
  await open();
  press("f",true);
  type("130kW");
  field.select();
  compose("start");
  compose("update","ㅈ");
  // 증기터빈 starts with ㅈ, 석유 발전기 has a later match in 전.
  expect(results()).toEqual(["t","def","o"]);
  expect(find("[data-result=o] mark").textContent).toBe("전");
  expect(field.value).toBe("130kW");
  expect([field.selectionStart,field.selectionEnd]).toEqual([0,5]);
  compose("update","ㅈㄱㅌㅂ");
  expect(results()).toEqual(["t","def"]);
  expect(find("[data-result=t] .palette-name mark").textContent).toBe("증");
  expect(find("[data-result=t] .palette-name").textContent).toContain("증기터빈");
  press("Enter");
  press("Tab");
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(document.activeElement).toBe(field);
  compose("end");
  expect(results()).toEqual([]);
  await flushPersonal();
  expect(searches()).toEqual([]);
});

test("F09A replaces only the composing range and ignores duplicate input notifications",async()=>{
  await open();
  press("p",true);
  type("ㅈㅇㅌㅂ");
  field.setSelectionRange(1,2);
  compose("start");
  compose("update","ㄱ");
  expect(results()).toEqual(["t","def"]);
  expect(field.value).toBe("ㅈㅇㅌㅂ");
  const row=find("[data-result=t]");
  type("ㅈㄱㅌㅂ");
  expect(find("[data-result=t]")).toBe(row);
  compose("end","ㄱ");
  expect(field.value).toBe("ㅈㄱㅌㅂ");
  expect(find("[data-result=t]")).toBe(row);
  press("Escape");
  expect((await control({command:"state",project:catalog.project})).placed).toEqual([]);
});

test("F09A Korean IME jamo forms match titles at their original syllables",()=>{
  const docs=[node("t","증기터빈"),node("g","가속"),{...node("o","설비"),intro:{definition:"증기터빈"}}];
  const matches=q=>findTargets({docs,mode:"find"},q).map(r=>[r.id,r.hits[0].indices]);
  expect(matches("ᄌᄀᄐᄇ")).toEqual([["t",[0,1,2,3]]]);
  expect(matches("ㄳ")).toEqual([["g",[0,1]]]);
  expect(matches("ㅈ")).toEqual([]);
  const cap={...node("c","출력 상한"),kind:"relation",nodes:[]};
  for (const query of ["ㅊㄽㅎ","ㅊㄹㅅㅎ","cftg"]) {
    const [row]=findTargets({docs:[cap],mode:"find"},query);
    expect(row.hits[0].indices).toEqual([0,1,3,4]);
  }
});

test("F09A accepts Dubeolsik initials typed in English while keeping literal matches",async()=>{
  await open();
  press("f",true);
  type("wrxq");
  expect(results()).toEqual(["t","def"]);
  expect(field.value).toBe("wrxq");
  expect([...document.querySelectorAll("[data-result=t] mark")].map(el=>el.textContent).join("")).toBe("증기터빈");
  type("WRXQ");
  expect(results()).toEqual(["t","def"]);
  type("tdqwr");
  expect(results()).toEqual(["o"]);
  press("Escape");
  press("p",true);
  type("wrxq");
  expect(results()).toEqual(["t","def"]);
  const docs=[node("t","증기터빈"),node("en","WRXQ"),node("gg","까치"),node("g","가치")];
  const ids=text=>findTargets({docs,mode:"find"},text).map(row=>row.id);
  expect(ids("wrxq")).toEqual(["en","t"]);
  expect(ids("Rc")[0]).toBe("gg");
  expect(ids("rc")).toEqual(["g"]);
  expect(ids("w")).toEqual(["en"]);
  expect(ids("130kW")).toEqual([]);
});
