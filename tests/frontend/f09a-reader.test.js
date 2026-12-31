import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-repeated");
test("F09A a second occurrence scrolls to the chosen phrase and Escape restores the reader",async()=>{
  vi.stubGlobal("CSS",{...globalThis.CSS,highlights:new Map()});
  vi.stubGlobal("Highlight",Set);
  const text="증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다.";
  ipc.mockImplementation(async (cmd,a)=>cmd==="read_article" && !a.revision ? {
    revision:1, project:"reader-test", appZoom:100,
    doc:{id:"c",kind:"relation",name:"출력 상한",file:"c.md",nodes:["power"],notes:[],text},
    report:{state:"none",issues:[],checks:{}},related:[],nodes:[{id:"power",name:"총출력"}],
    extras:[{id:"many",name:"설비",title:"설비",file:"many.md",bodyStart:1,contentVersion:"m1",body:"가".repeat(256)}],
    body:"총출력",bodyStart:9,contentVersion:"v1",
  } : null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find("#statement .original")?.textContent).toBe(text));
  const facts=find(".facts"), statement=find("#statement"), reading=find(".reading");
  statement.scrollTop=21;
  facts.scrollTop=65;
  reading.scrollTop=90;
  reading.focus();
  const press=(key,ctrlKey=false)=>document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown",{key,ctrlKey,bubbles:true,cancelable:true}));
  const scrolled=[];
  const old=Element.prototype.scrollIntoView;
  const rangeBox=Range.prototype.getBoundingClientRect;
  Element.prototype.scrollIntoView=function(){scrolled.push(this);facts.scrollTop=120;statement.scrollTop=40;};
  const palette=find("#command-palette"),popup=find("#palette-popup");
  const hostBox=vi.spyOn(palette,"getBoundingClientRect").mockReturnValue(new DOMRect(100,0,340,240));
  const menuBox=vi.spyOn(popup,"getBoundingClientRect").mockReturnValue(new DOMRect(100,41,340,199));
  const rowBox=vi.spyOn(statement,"getBoundingClientRect").mockReturnValue(new DOMRect(0,41,540,40));
  statement.style.overflow="auto";
  const rects=Element.prototype.getClientRects;
  let top=50;
  const lines=vi.spyOn(Element.prototype,"getClientRects").mockImplementation(function(){
    return this.matches("#statement mark") ? [new DOMRect(140,top,54,20)] : rects.call(this);
  });
  try {
    press("f",true);
    const input=find("#palette-query");
    input.value="총출력";input.dispatchEvent(new Event("input"));
    expect(find("#palette-count").textContent).toContain("3건");
    expect(statement.style.paddingTop).toBe("");
    await vi.waitFor(()=>expect(palette.style.maskImage).toContain("url("));
    // Still behind the menu, but scrolled out of the statement's own viewport.
    top=96;
    statement.dispatchEvent(new Event("scroll"));
    await vi.waitFor(()=>expect(palette.style.maskImage).toBe(""));
    // A newly covered body range needs the same treatment, without a mark.
    const [bodyHit]=CSS.highlights.get("rulegraph-reader-find");
    expect(bodyHit.toString()).toBe("총출력");
    bodyHit.getClientRects=()=>[new DOMRect(180,134,54,20)];
    window.dispatchEvent(new Event("app-zoom"));
    await vi.waitFor(()=>expect(palette.style.maskImage).toContain("url("));
    press("Tab");
    expect(palette.style.maskImage).toBe("");
    top=50;
    press("Tab");
    await vi.waitFor(()=>expect(palette.style.maskImage).toContain("url("));
    expect(find("[data-more]")).toBeNull();
    const snippets=document.querySelectorAll(".palette-snippet");
    expect(snippets).toHaveLength(3);
    expect(document.querySelectorAll("[data-result=c]")).toHaveLength(3);
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[0]);
    press("ArrowDown");
    expect(snippets[1].closest("[aria-selected=true]")).toBeTruthy();
    expect(scrolled.at(-2)).toBe(statement.querySelectorAll(".doc-link")[1]);
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[1]);
    expect(document.activeElement).toBe(input);
    expect(find("#palette-popup").hidden).toBe(false);
    snippets[1].click();
    expect(palette.style.maskImage).toBe("");
    const words=[...statement.querySelectorAll(".original mark")];
    expect(words.map(m=>m.textContent)).toEqual(["총출력","총출력"]);
    expect(scrolled.at(-1)).toBe(words[1]);
    expect(find(".reading .markdown-host").textContent).toBe("총출력");
    press("Escape");
    expect(facts.scrollTop).toBe(65);
    expect(statement.scrollTop).toBe(21);
    expect(reading.scrollTop).toBe(90);
    expect(document.activeElement).toBe(reading);
    expect(find(".palette-hit")).toBeNull();
    expect(palette.style.maskImage).toBe("");

    // A single initial can match every syllable of one long, wrapped run.
    press("f",true);
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.dispatchEvent(new CompositionEvent("compositionupdate",{data:"ㄱ"}));
    const many=CSS.highlights.get("rulegraph-reader-find");
    expect(many.size).toBe(256);
    let y=500;
    const row=offset=>y+Math.floor(offset/16)*20;
    Range.prototype.getBoundingClientRect=function(){
      return new DOMRect(120,row(this.startOffset),280,row(this.endOffset)-row(this.startOffset)+20);
    };
    const measure=vi.fn(function(){return [this.getBoundingClientRect()];});
    for(const hit of many)hit.getClientRects=measure;
    await new Promise(requestAnimationFrame);
    expect(measure).not.toHaveBeenCalled();
    y=190;
    reading.dispatchEvent(new Event("scroll"));
    await vi.waitFor(()=>expect(palette.style.maskImage).toContain("url("));
    expect(measure.mock.calls.length).toBeLessThan(many.size);
    input.dispatchEvent(new CompositionEvent("compositionend"));
    press("Escape");
  } finally {
    if(rangeBox)Range.prototype.getBoundingClientRect=rangeBox;
    else delete Range.prototype.getBoundingClientRect;
    for(const spy of [lines,rowBox,menuBox,hostBox])spy.mockRestore();
    statement.style.removeProperty("overflow");
    if (old) Element.prototype.scrollIntoView=old;
    else delete Element.prototype.scrollIntoView;
  }
});
