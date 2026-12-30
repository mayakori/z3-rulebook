import { expect, test } from "vitest";
import { findTargets, recordSearch } from "../../src/palette-model.js";

test("F09B ranks title initials and arithmetic without matching descriptions",()=>{
  const docs=[
    {id:"t",kind:"node",name:"증기터빈",value:"130 kW",intro:{definition:"증기로 구동",description:"공급망"}},
    {id:"o",kind:"node",name:"석유 발전기"},
    {id:"c",kind:"relation",name:"출력 상한",text:"출력 제한",label:"공급망",nodes:["t","o"]},
    {id:"d",kind:"definition",name:"증기터빈 정의",text:"증기로 구동",nodes:["t"]},
    {id:"n",kind:"note",name:"공급망"},
  ];
  const lookup=(q,mode="command")=>findTargets({docs,mode,report:{issues:[{targets:["c"],evidence:"130 kW > 120 kW"}]}},q);
  expect(lookup("ㅈㄱㅌㅂ").map(r=>r.id)).toEqual(["t","d"]);
  expect(lookup("ㅅㅇㅂㅈㄱ").map(r=>r.id)).toEqual(["o"]);
  expect(lookup("공급망")).toEqual([]);
  expect(lookup("130kW").map(r=>r.id)).toEqual(["c"]);
  expect(lookup("13kW")[0].hits[0].indices).toEqual([0,1,4,5]);
  expect(lookup("증기로","find").map(r=>r.id)).toEqual(["t","d"]);
  expect(lookup("구동","find").map(r=>r.id)).toEqual(["t","d"]);
  for (const mode of ["command","add"]) {
    // '증기로' also matches the prefix '증기' of the node name under Q05.
    expect(lookup("증기로",mode).find(r=>r.id==="t").hits.map(h=>h.field)).toEqual(["name"]);
    expect(lookup("구동",mode).map(r=>r.id)).toEqual(["d"]);
  }
});
test("F09B deduplicates confirmed queries and retains one hundred independently of commands",()=>{
  let history={version:1,paused:false,items:[],commands:[]};
  for(let i=0;i<101;i++) history=recordSearch(history,"검색 "+i);
  expect(history.items).toHaveLength(100);
  expect(history.items.at(-1).text).toBe("검색 1");
  history=recordSearch(recordSearch(history,"130 kW"),"130KW");
  expect(history.items[0].text).toBe("130KW");
  expect(history.items[1].text).toBe("검색 100");
  history.paused=true;
  expect(recordSearch(history,"다른 검색어")).toEqual(history);
});
