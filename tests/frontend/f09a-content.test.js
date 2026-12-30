import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("article.html","reader-body");
const article = {
  project:"body", revision:1, report:{state:"none",issues:[],checks:{}}, nodes:[], related:[], appZoom:100,
  doc:{id:"c",name:"출력 상한",kind:"relation",file:"c.md",text:"두 설비를 비교한다.",nodes:[],notes:[]},
  html:'<h2>경계 사례</h2><p>발전 부지가 부족해도 <strong>석유 공급망</strong>에 투자한다.</p>'+
    '<p>😀 <a href="#document" data-doc-link="d">연료 비용</a>을 확인한다.</p>',
  extras:[{id:"simulation",file:"sim.md",title:"강화율별 시뮬레이션",
    html:'<table><tr><td>30%</td><td>130 kW</td></tr></table><p>설계 자료</p>'}],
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
beforeEach(async()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  ipc.mockImplementation(async (cmd,args)=>{
    if(cmd==="read_article" && !args.revision) return article;
    if(cmd==="navigate_article") return {...article,revision:2,
      doc:{id:"d",name:"연료 비용",kind:"note",file:"d.md",nodes:[]},
      html:"<p>배관 건설비를 고려한다.</p>",extras:[]};
    return null;
  });
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".reading .markdown")).toBeTruthy());
  find(".reading").focus();
  press("f",true);
});
afterEach(()=>press("Escape"));

test("F09A reader finds formatted text across inline elements without replacing source nodes",()=>{
  const strong=find(".markdown strong");
  const original=strong.firstChild;
  type("경계 사례");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toBe("경계 사례");
  type("부족해도 석유 공급망에");
  expect(highlighted()).toBe("부족해도석유공급망에");
  expect(strong.firstChild).toBe(original);
  expect(find("#palette-evidence")).toBeNull();
  type("연료비용");
  expect(highlighted()).toBe("연료비용");
  expect(find(".markdown [data-doc-link=d]").textContent).toBe("연료 비용");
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
    type("130kW");
    expect(highlighted()).toBe("130kW");
    expect(find("[data-result=simulation] .palette-snippet").textContent).toBe("130 kW");
    press("Enter");
    expect(locations.at(-1)).toBe(find(".extra td:last-child"));
    expect(find("#palette-popup").hidden).toBe(true);
    expect(find("#document-title").textContent).toBe("출력 상한");
    expect(ipc.mock.calls.some(([cmd])=>cmd==="open_article")).toBe(false);
  } finally {
    if(previous) Element.prototype.scrollIntoView=previous;
    else delete Element.prototype.scrollIntoView;
  }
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
  find(".markdown [data-doc-link=d]").click();
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe("연료 비용"));
  press("f",true);
  type("공급망");
  expect(find("[data-result]")).toBeNull();
  type("배관 건설비");
  expect(find("[data-result=d]")?.textContent).toContain("배관 건설비");
  expect(highlighted()).toBe("배관건설비");
});
