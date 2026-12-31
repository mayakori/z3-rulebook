import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("article.html","reader-body");
const article = {
  project:"body", revision:1, report:{state:"none",issues:[],checks:{}}, related:[], appZoom:100,
  nodes:[{id:"o",name:"석유 발전기"},{id:"t",name:"증기터빈"}],
  doc:{id:"c",name:"출력 상한",kind:"relation",file:"c.md",text:"두 설비를 비교한다.",nodes:["t","o"],notes:[]},
  documents:[{id:"d",name:"연료 비용",kind:"note",file:"d.md"}],
  bodyStart:7,contentVersion:"c1",
  body:"## 경계 사례\n\n발전 부지가 부족해도 **석유 공급망**에 투자한다.\n\n"+
    "😀 [연료 비용](d.md)을 확인한다.\n\n터빈 터빈 터빈\n\n가가가\n\n효율 130 kW와 130 kW",
  extras:[{id:"simulation",file:"sim.md",title:"강화율별 시뮬레이션",
    bodyStart:4,contentVersion:"s1",body:"| 비율 | 출력 |\n| --- | --- |\n| 30% | 130 kW |\n\n설계 자료 · 터빈"}],
};
const field=()=>find("#palette-query");
const press=(key,ctrlKey=false)=>document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown",{key,ctrlKey,bubbles:true,cancelable:true}));
function type(text){
  field().value=text;
  field().dispatchEvent(new Event("input",{bubbles:true}));
}
const ranges=()=>[...CSS.highlights.values()].flatMap(set=>[...set]);
const highlighted=()=>ranges().map(r=>r.toString()).join("").replaceAll(" ","");
const active=()=>find("#document-tabs [aria-selected=true]").dataset.id;
const rows=()=>[...document.querySelectorAll("#palette-results [data-result]")];
beforeEach(async()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  ipc.mockImplementation(async (cmd,args)=>{
    if(cmd==="read_article" && !args.revision) return article;
    if(cmd==="navigate_article") return {...article,revision:2,
      doc:{id:"d",name:"연료 비용",kind:"note",file:"d.md",nodes:[]},
      body:"배관 건설비를 고려한다.",contentVersion:"d1",extras:[]};
    return null;
  });
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".reading .markdown-host strong")).toBeTruthy());
  find(".reading").focus();
  press("f",true);
});
afterEach(()=>press("Escape"));

test("F09A reader finds formatted text across inline elements without replacing source nodes",()=>{
  const strong=find(".markdown-host strong");
  const original=strong.firstChild;
  type("경계 사례");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toBe("경계 사례");
  const scans=vi.spyOn(find(".markdown-host"),"querySelectorAll");
  try{
    type("부족해도 석유 공급망에");
    expect(scans.mock.calls.filter(([s])=>s==="[data-md-from]")).toHaveLength(1);
  }finally{scans.mockRestore();}
  expect(highlighted()).toBe("부족해도석유공급망에");
  expect(strong.firstChild).toBe(original);
  expect(find("#palette-evidence")).toBeNull();
  type("연료비용");
  expect(highlighted()).toBe("연료비용");
  expect(find(".markdown-host [data-doc-link=d]").textContent).toBe("연료 비용");
  press("Escape");
  expect(ranges()).toHaveLength(0);
  expect(strong.firstChild).toBe(original);
});

test("F09A reader searches attached titles and table cells and scrolls to the selected source",()=>{
  const previous=Element.prototype.scrollIntoView;
  const locations=[];
  Element.prototype.scrollIntoView=function(){locations.push(this);};
  try {
    type("시뮬레이션");
    expect(find("[data-result=simulation]")?.textContent).toContain("강화율별 시뮬레이션");
    expect(highlighted()).toBe("시뮬레이션");
    expect(ranges()[0].startContainer.parentElement.closest(".doc-tab").dataset.id).toBe("simulation");
    type("130kW");
    expect(rows().map(r=>r.dataset.result)).toEqual(["simulation","c","c"]);
    expect(active()).toBe("simulation");
    expect(highlighted()).toBe("130kW");
    expect(find("[data-result=simulation] .palette-snippet").textContent).toBe("130 kW");
    press("ArrowDown");
    expect(active()).toBe("c");
    expect(highlighted()).toBe("130kW".repeat(2));
    find("[data-result=simulation]").click();
    expect(locations.at(-1)).toBe(find(".markdown-host td:last-child"));
    expect(find(".markdown-host").dataset.matchLine).toBe("6");
    expect(find("#palette-popup").hidden).toBe(true);
    expect(find("#document-title").textContent).toBe("출력 상한");
    expect(ipc.mock.calls.some(([cmd])=>cmd==="open_article")).toBe(false);
    press("Escape");
    expect(active()).toBe("simulation");
    find("#article-back").click();
    expect(active()).toBe("c");
  } finally {
    if(previous) Element.prototype.scrollIntoView=previous;
    else delete Element.prototype.scrollIntoView;
  }
});

test("F09A reader follows hover and keyboard without confirming or losing the reading position",()=>{
  press("Escape");
  const reading=find(".reading"), outer=find("#body");
  reading.scrollTop=90;
  reading.scrollLeft=22;
  outer.scrollTop=40;
  const old=Element.prototype.scrollIntoView;
  const seen=[];
  Element.prototype.scrollIntoView=function(){
    seen.push(this);
    reading.scrollTop+=40;
    reading.scrollLeft=0;
    outer.scrollTop+=20;
  };
  try {
    press("f",true);
    type("130kW");
    const table=find("[data-result=simulation]");
    const phrase=find("[data-result=c]");
    const point=(el,x)=>el.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:x,clientY:13}));
    point(phrase,28);
    point(table,30);
    expect(seen.at(-1)).toBe(find(".markdown-host td:last-child"));
    expect(highlighted()).toBe("130kW");
    expect(table.ariaSelected).toBe("true");
    press("ArrowDown");
    expect(seen.at(-1)).toBe(find(".reading .markdown-host p:last-child"));
    expect(highlighted()).toBe("130kW".repeat(2));
    expect(phrase.ariaSelected).toBe("true");
    const n=seen.length;
    point(table,30);
    expect(seen).toHaveLength(n);
    point(table,31);
    expect(seen.at(-1)).toBe(find(".markdown-host td:last-child"));
    expect(highlighted()).toBe("130kW");
    expect(rows()).toHaveLength(3);
    expect(find("#article-back").disabled).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(find("#palette-popup").hidden).toBe(false);
    expect(ipc.mock.calls.some(([cmd])=>["open_article","navigate_article"].includes(cmd))).toBe(false);
    press("Escape");
    expect(active()).toBe("c");
    expect(find("#article-back").disabled).toBe(true);
    expect([reading.scrollTop,reading.scrollLeft,outer.scrollTop]).toEqual([90,22,40]);
    expect(document.activeElement).toBe(reading);
  } finally {
    if(old) Element.prototype.scrollIntoView=old;
    else delete Element.prototype.scrollIntoView;
  }
});

test("F09A preview places the actual matching line below the open search list",()=>{
  press("Escape");
  const reading=find(".reading");
  // The fixture mounts the HTML without its desktop stylesheets.
  reading.style.overflowY="auto";
  reading.scrollTop=460;
  press("f",true);
  const bounds=(top,bottom)=>new DOMRect(20,top,350,bottom-top);
  const pane=vi.spyOn(reading,"getBoundingClientRect").mockReturnValue(bounds(41,441));
  const popup=vi.spyOn(find("#palette-popup"),"getBoundingClientRect").mockReturnValue(bounds(41,200));
  const old=Range.prototype.getBoundingClientRect;
  Range.prototype.getBoundingClientRect=function(){
    const top=560-reading.scrollTop;
    return bounds(top,top+20);
  };
  try {
    type("부족해도");
    const line=ranges()[0].getBoundingClientRect();
    expect(line.top).toBeGreaterThanOrEqual(200);
    expect(line.bottom).toBeLessThanOrEqual(441);
    expect(find("#palette-popup").hidden).toBe(false);
    press("Escape");
    expect(reading.scrollTop).toBe(460);
  } finally {
    pane.mockRestore();
    popup.mockRestore();
    reading.style.removeProperty("overflow-y");
    if (old) Range.prototype.getBoundingClientRect=old;
    else delete Range.prototype.getBoundingClientRect;
  }
});

test("F09A the first hover after reopening search may reuse the previous coordinates",()=>{
  const hoverBody=()=>find("[data-result=c]").dispatchEvent(
    new PointerEvent("pointermove",{bubbles:true,clientX:167,clientY:157}));
  type("130kW");
  hoverBody();
  expect(find("[data-result=c]").ariaSelected).toBe("true");
  press("Escape");
  press("f",true);
  type("130kW");
  expect(find("[data-result=simulation]").ariaSelected).toBe("true");
  hoverBody();
  expect(find("[data-result=c]").ariaSelected).toBe("true");
  expect(document.activeElement).toBe(field());
});

test("F09A lists and highlights all reader occurrences across documents including overlaps",()=>{
  type("터빈");
  expect(rows()).toHaveLength(4);
  expect(rows().filter(r=>r.dataset.result==="c")).toHaveLength(3);
  expect(active()).toBe("simulation");
  expect(highlighted()).toBe("터빈");
  press("ArrowDown");
  expect(active()).toBe("c");
  expect(highlighted()).toBe("터빈".repeat(3));
  expect(find("[data-more]")).toBeNull();
  rows().find(r=>r.dataset.result==="simulation").click();
  expect(active()).toBe("simulation");
  expect(highlighted()).toBe("터빈");
  type("가가");
  expect(rows()).toHaveLength(2);
  expect(ranges().map(r=>[r.startOffset,r.endOffset])).toEqual([[0,2],[1,3]]);
  type("13kW");
  expect(rows()).toHaveLength(3);
  expect(highlighted()).toBe("13kW");
  press("ArrowDown");
  expect(highlighted()).toBe("13kW".repeat(2));
  type("일치하지않는문장");
  expect(ranges()).toHaveLength(0);
  press("Escape");
  expect(active()).toBe("simulation");
  find("#article-back").click();
  expect(active()).toBe("c");
});

test("F09A reader context names the linked nodes without indexing their records",()=>{
  type("경계");
  expect(find("[data-result=c] .palette-name small").textContent).toBe("증기터빈 · 석유 발전기");
  type("증기터빈");
  expect(find("[data-result=t]")).toBeNull();
  type("cftg");
  expect(find("[data-result=c] .palette-name")?.textContent).toContain("출력 상한");
  expect(field().value).toBe("cftg");
  type("ㅊㄽㅎ");
  expect(find("[data-result=c] .palette-name")?.textContent).toContain("출력 상한");
  expect(field().value).toBe("ㅊㄽㅎ");
});

test("F09A reader Tab and icon cycle only between find and the independent Codex draft",()=>{
  const tool=find("#palette-tool");
  const mode=()=>find("#command-palette").dataset.mode;
  type("공급망");
  press("Tab");
  expect(mode()).toBe("codex");
  expect(field().value).toBe("");
  type("초안");
  press("Tab");
  expect(mode()).toBe("find");
  expect(field().value).toBe("공급망");
  expect(highlighted()).toBe("공급망");
  tool.click();
  expect(mode()).toBe("codex");
  expect(field().value).toBe("초안");
  tool.click();
  expect(mode()).toBe("find");
  expect(document.activeElement).toBe(field());
  expect(tool.title).not.toContain("커맨드");
  expect(find("#command-palette").getAttribute("aria-label")).not.toContain("명령");
  expect(find("#palette-key-tip").textContent).not.toContain("명령");
  expect(ipc.mock.calls.some(([cmd])=>cmd==="palette_window")).toBe(false);
});

test("F09A reader switches the content index when opening a standalone note",async()=>{
  press("Escape");
  find(".markdown-host [data-doc-link=d]").click();
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe("연료 비용"));
  press("f",true);
  type("공급망");
  expect(find("[data-result]")).toBeNull();
  type("배관 건설비");
  expect(find("[data-result=d]")?.textContent).toContain("배관 건설비");
  expect(highlighted()).toBe("배관건설비");
});
