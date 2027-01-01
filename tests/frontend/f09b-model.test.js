import { expect, test } from "vitest";
import { emptySearch, findTargets, normalize, recordSearch, searchQuery } from "../../src/palette-model.js";

const match=(value,field,text,options)=>searchQuery(text,options).match(value,field);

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
  const clustered=lookup("ㅊㄽㅎ","find");
  expect(clustered).toMatchObject([{id:"c",hits:[{field:"name",text:"출력 상한",rank:0,indices:[0,1,3,4]}]}]);
  for (const query of ["ㅊㄹㅅㅎ","ㅊ ㄽㅎ","ᄎᄅᄉᄒ"])
    expect(lookup(query,"find")).toEqual(clustered);
  for (const [key,title] of Object.entries({
    ㄳ:"가수",ㄵ:"남자",ㄶ:"남해",ㄺ:"리그",ㄻ:"라면",ㄼ:"로봇",
    ㄽ:"라식",ㄾ:"루트",ㄿ:"램프",ㅀ:"라헬",ㅄ:"부산",
  })) expect(match(title,"name",key),key).toMatchObject([{rank:0,indices:[0,1]}]);
  expect(match("까따빠싸짜","name","ㄲㄸㅃㅆㅉ")).toMatchObject([{rank:0,indices:[0,1,2,3,4]}]);
  expect(match("가가","name","ㄲ")).toEqual([]);
  for (const field of ["text","formula","body","id","file"]) {
    expect(match("출력 상한",field,"ㅊㄽㅎ")).toEqual([]);
    expect(match("출력 상한",field,"cftg")).toEqual([]);
    expect(match("출력 상한",field,"ㅊ",{composing:true})).toEqual([]);
  }
  for (const field of ["name","heading"]) {
    expect(match("출력 상한",field,"ㅊ")).toEqual([]);
    expect(match("출력 상한",field,"ㅊ",{composing:true})).toMatchObject([{indices:[0]}]);
    expect(match("😀 출력 상한",field,"C FTG")).toMatchObject([{indices:[2,3,5,6]}]);
    expect(match("출력 상한",field," \t")).toEqual([]);
  }
  expect(match("공급", "body","공급망")).toMatchObject([{rank:5,indices:[0,1]}]);
  expect(match("100 kW × 1.3 = 130 kW","formula","13kW")).toMatchObject([{indices:[15,16,19,20]}]);
  expect(match("가가가","body","가가",{all:true})).toMatchObject([{indices:[0,1]},{indices:[1,2]}]);
  const repeated=[...docs,{id:"e",kind:"node",name:"CFTG"}];
  expect(findTargets({docs:repeated,mode:"find"},"cftg").map(row=>row.id)).toEqual(["e","c"]);
  expect(findTargets({docs,mode:"find"},"   ")).toEqual([]);
  expect(findTargets({docs,mode:"add"}," ").filter(row=>row.hits.length)).toEqual([]);
  expect(match("문서ㄽ","text","문서ㄽ")).toMatchObject([{indices:[0,1,2]}]);
  expect(normalize("ㅊ ㄽㅎ")).toBe("ㅊㄽㅎ");
  expect(recordSearch(emptySearch(),"ㅊㄽㅎ").items[0].text).toBe("ㅊㄽㅎ");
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
