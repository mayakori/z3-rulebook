import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-verdict");
find("#body").innerHTML='<aside class="facts"></aside><article class="markdown-host"></article>';
const { renderFacts }=await import("../../src/reader-facts.js");
const { ic }=await import("../../src/common.js");
const all=selector=>[...document.querySelectorAll(selector)];
const texts=selector=>all(selector).map(el=>el.textContent);

function expectVerificationIcon(name){
  const heading=find(".facts > h2:first-child");
  const expected=document.createElement("span");
  expected.innerHTML=ic(name);
  expect(heading.textContent).toBe("검증 결과");
  expect([...heading.querySelectorAll("svg")].map(icon=>icon.outerHTML)).toEqual([expected.innerHTML]);
  if(name==="warn")expect(heading.querySelector("svg").outerHTML).toBe(find("#reader-verdict").innerHTML);
}

// Use the unmodified sample report and the shape returned by read_article.
function load(path){
  const {engine,runId,scopes,checks:bindings,queries,issues}=JSON.parse(
    readFileSync(resolve(import.meta.dirname,"../../docs",path),"utf8"));
  const checks=Object.fromEntries(Object.keys(bindings).map(id=>[id,{
    status:issues.some(issue=>issue.targets.includes(id)) ? "failed" : "consistent",
  }]));
  return {state:"complete",checks,issues,z3:{engine,runId,scopes,bindings,queries}};
}
function sample(){
  return {
    doc:{id:"c",kind:"relation",name:"출력 상한",text:"같은 대수",nodes:["t","o"]},
    nodes:[{id:"t",name:"증기터빈"},{id:"o",name:"석유 발전기"}],
    related:[{id:"b",kind:"relation",name:"강화 효과",nodes:["u","t"],text:"기본 출력이 30% 증가한다."}],
    report:load("examples/발전 설비 예시/.gamerules/verification.json"),
  };
}

test("F16 shows the reported excess, outputs and linked conditions above the full evidence",()=>{
  const data=sample();
  const [issue]=data.report.issues;
  renderFacts(data);
  const summary=find(".facts .verdict");
  expect(summary.querySelector("strong").textContent).toBe("허용 상한보다 5 kW 높습니다.");
  expect(summary.querySelector("strong .bad").textContent).toBe("5 kW");
  expect(summary.textContent).not.toMatch(/계산 근거|강화 선택 가능|항상|>/);
  expect(summary.textContent).toContain("1대");
  expect(texts(".comparison .measure dt")).toEqual(["증기터빈 출력","허용 상한"]);
  expect(texts(".comparison .measure dd:first-of-type")).toEqual(["130 kW","125 kW"]);
  const [output,limit]=all(".comparison .measure .condition");
  expect(output.textContent).toBe("기본 100 kW · 강화 효과 30%");
  expect(output.querySelector("button.doc-link[data-doc-link=b]").textContent).toBe("강화 효과");
  expect(limit.textContent).toBe("석유 발전기 120 kW + 5 kW × 1대");
  expect(find(".proof-details").open).toBe(false);
  expect(find(".proof-details .incident").textContent).toContain(issue.message);
  expect(find(".proof-details .incident").textContent).toContain(issue.evidence);
  expect(find(".proof-details [data-doc-link=b]").textContent).toBe("강화 효과");
  expect(find("#reader-verdict").getAttribute("aria-label")).toBe("위반");
  expectVerificationIcon("warn");
  data.report.message="제약 위반 1건";
  renderFacts({...data,doc:data.related[0],related:[data.doc],nodes:[]});
  expect(find(".facts > .line").textContent).toContain("양립 확인");
  expect(find(".facts > .line").textContent).not.toContain("제약 위반 1건");
  expect(find(".facts").textContent).toContain("이 명제를 참조한 검증");
  expect(find(".facts").textContent).not.toContain("관련 근거로 연결됨");
  expect(find("#reader-verdict svg")).toBeNull();
  expectVerificationIcon("check");
});

test("F16 keeps reported counts and units and declines ambiguous comparisons",()=>{
  const data=sample();
  const [issue]=data.report.issues;
  const query=data.report.z3.queries[issue.queryId];
  issue.message="터빈 A가 출력 상한을 1.5 MW 초과합니다.";
  issue.evidence="각 3대, 기본 10 MW에 30% 강화. 터빈 A 39 MW > 허용 상한 37.5 MW (발전기 B 36 MW + 0.5 MW × 3대).";
  data.nodes[0].name="터빈 A";
  data.nodes[1].name="발전기 B";
  Object.assign(query.model.count,{value:"3"});
  Object.assign(query.model.steam,{label:"터빈 A 총출력",unit:"MW",value:"39"});
  Object.assign(query.model.oil,{label:"발전기 B 총출력",unit:"MW",value:"36"});
  data.report.z3.bindings.c.when="두 설비가 가동 중일 때";
  renderFacts(data);
  expect(find(".verdict strong").textContent).toBe("허용 상한보다 1.5 MW 높습니다.");
  expect(texts(".measure dd:first-of-type")).toEqual(["39 MW","37.5 MW"]);
  expect(find(".verdict").textContent).toContain("3대");
  expect(find(".verdict").textContent).toContain("두 설비가 가동 중일 때");
  expect(find(".verdict").textContent).not.toMatch(/kW|증기터빈|석유 발전기/);
  const [source]=data.related;
  for(const changed of [{name:"강화 비용"},{nodes:["u","other"]},{text:"기본 출력이 130% 증가한다."}]){
    data.related=[{...source,...changed}];
    renderFacts(data);
    expect(find(".verdict .condition [data-doc-link]")).toBeNull();
    expect(find(".verdict [data-doc-link=b]").textContent).toBe(data.related[0].name);
  }
  data.related=[];
  renderFacts(data);
  expect(find(".verdict [data-doc-link]")).toBeNull();
  expect(find(".verdict").textContent).toContain("30%");
  const model=query.model;
  for(const mismatch of [
    {...model,count:{...model.count,value:"8"}},
    {...model,another:{...model.count,value:"8"}},
    {...model,another:{...model.steam,value:"32"}},
    {...model,steam:{...model.steam,step:1}},
    {...model,upgraded:{...model.upgraded,value:"false"}},
    undefined,
  ]){
    query.model=mismatch;
    renderFacts(data);
    expect(find(".verdict .comparison").textContent).toBe(issue.evidence);
    expect(find(".verdict strong").textContent).toBe(issue.message);
  }
  query.model=model;
  issue.evidence+=" <img onerror=oops> 추가 조건";
  renderFacts(data);
  expect(find(".verdict .comparison").textContent).toBe(issue.evidence);
  expect(find(".facts img")).toBeNull();
  delete data.report.z3.scopes;
  renderFacts(data);
  expect(find(".verdict .comparison").textContent).toBe(issue.evidence);
});

test("F16 highlights the visible comparison values at the original search offsets",async()=>{
  const data={...sample(),project:"power",revision:1,contentVersion:"c1",extras:[],body:"설명",bodyStart:3};
  ipc.mockImplementation(async cmd=>cmd==="read_article" ? data : null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe(data.doc.name));
  const input=find("#palette-query");
  const press=key=>input.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));
  input.focus();
  function paint(text,count=1){
    input.value=text;
    input.dispatchEvent(new Event("input",{bubbles:true}));
    expect(all("#palette-results [data-result=c]")).toHaveLength(count);
    expect(find("#palette-evidence")).toBeNull();
  }
  for(const [query,cell] of [["130kW",0],["125 kW",1]]){
    paint(query);
    const value=all(".comparison .measure dd:first-of-type")[cell];
    expect(texts(".facts .palette-hit")).toEqual([query.slice(0,3),"kW"]);
    expect(value.contains(find(".facts .palette-hit"))).toBe(true);
    expect(find(".proof-details .palette-hit")).toBeNull();
  }
  paint("30%");
  expect(find(".condition .palette-hit").textContent).toBe("30%");
  paint("석유");
  expect(texts(".facts .palette-hit")).toEqual(["석유"]);
  expect(find(".condition .palette-hit")).toBeTruthy();
  const previous=HTMLElement.prototype.scrollIntoView;
  let target;
  HTMLElement.prototype.scrollIntoView=function(){target=this;};
  try{
    paint("1대",2);
    expect(target).toBe(find(".count .palette-hit"));
    press("ArrowDown");
    expect(target).toBe(find(".condition .palette-hit"));
  }finally{
    if(previous)HTMLElement.prototype.scrollIntoView=previous;
    else delete HTMLElement.prototype.scrollIntoView;
  }
  expect(texts(".comparison .palette-hit")).toEqual(["1대","1대"]);
  expect(find(".proof-details .palette-hit")).toBeNull();
  expect(find(".proof-details").open).toBe(false);
  paint(">");
  expect(find(".proof-details").open).toBe(true);
  expect(find(".proof-details .incident .palette-hit").textContent).toBe(">");
  paint("130kW");
  expect(find(".proof-details").open).toBe(false);
  paint("130 kW >");
  expect(find(".proof-details").open).toBe(true);
  expect(texts(".proof-details .palette-hit")).toEqual(["130","kW",">"]);
  expect(find(".comparison .palette-hit")).toBeNull();
  press("Escape");
  expect(find(".proof-details").open).toBe(false);
  expect(find(".facts .palette-hit")).toBeNull();
  // A confirmed result can be scrolled before pressing the evidence or its
  // link. Dismissing the palette must not move the target under the pointer.
  for(const selector of [".incident > p",".incident [data-doc-link=b]"]){
    find(".proof-details").open=false;
    find(".facts").scrollTop=4;
    input.blur();
    input.focus();
    paint("130 kW >");
    press("Enter");
    expect(find(".proof-details").open).toBe(true);
    find(".facts").scrollTop=148;
    const target=find(selector);
    target.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0}));
    expect(find(".proof-details").open).toBe(true);
    expect(find(".facts").scrollTop).toBe(148);
    expect(find(".facts .palette-hit")).toBeNull();
    if(target.matches("button")){
      target.dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
      expect(ipc).toHaveBeenCalledWith("open_article",{project:data.project,id:"b"});
    }
  }
  window.dispatchEvent(new Event("pagehide"));
});

test("F16 keeps conflicts, uncertain and outdated reports distinct from an excess",()=>{
  const data=sample();
  const report=load("verification-examples/energy-v2.json");
  const doc={id:"goal",kind:"relation",name:"최소 발전량",nodes:[]};
  const related=[{id:"eff-t",name:"터빈 효율"},{id:"eff-g",name:"발전기 효율"}];
  renderFacts({doc,related,report,nodes:[]});
  expect(find("#reader-verdict").title).toBe("명제 간 모순");
  expectVerificationIcon("warn");
  expect(find(".verdict strong").textContent).toBe(report.issues[0].message);
  expect(find(".verdict .comparison").textContent).toBe(report.issues[0].evidence);
  expect(find(".verdict").textContent).toContain(report.z3.scopes.cycle.context);
  expect(texts(".verdict [data-doc-link]")).toEqual(["터빈 효율","발전기 효율"]);
  expect(find(".verdict").textContent).not.toContain("계산 근거");
  for(const [state,title] of [["stale","재검증 필요"],["pending","갱신 대기"],["none","결과 없음"]]){
    renderFacts({...data,report:{...data.report,state,message:title}});
    expect(find("#reader-verdict").title).toBe(title);
    expectVerificationIcon("check");
    expect(find(".facts > .line").textContent.trim()).toBe(title);
    expect(find(".verdict, .incident, #reader-verdict svg")).toBeNull();
  }
  renderFacts({...data,report:{...data.report,state:"invalid",message:"잘못된 버전"}});
  expectVerificationIcon("check");
  expect(find(".facts > .line").textContent).toContain("잘못된 버전");
  const unknown=load("verification-examples/unknown-v2.json");
  unknown.checks.c.status="unknown";
  renderFacts({...data,report:unknown});
  expect(find("#reader-verdict").title).toBe("미판정");
  expectVerificationIcon("check");
  expect(find(".verdict, .incident, #reader-verdict svg")).toBeNull();
  const passed=load("verification-examples/pass-v2.json");
  passed.checks.c.status="satisfied";
  renderFacts({...data,report:passed});
  expectVerificationIcon("check");
});
