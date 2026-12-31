import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-repeated");
test("F09A a second occurrence scrolls to the chosen phrase and Escape restores the reader",async()=>{
  const text="증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다.";
  ipc.mockImplementation(async (cmd,a)=>cmd==="read_article" && !a.revision ? {
    revision:1, project:"reader-test", appZoom:100,
    doc:{id:"c",kind:"relation",name:"출력 상한",file:"c.md",nodes:[],notes:[],text},
    report:{state:"none",issues:[],checks:{}},related:[],nodes:[],extras:[],body:"총출력",bodyStart:9,contentVersion:"v1",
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
  Element.prototype.scrollIntoView=function(){scrolled.push(this);facts.scrollTop=120;statement.scrollTop=40;};
  try {
    press("f",true);
    const input=find("#palette-query");
    input.value="총출력";input.dispatchEvent(new Event("input"));
    expect(find("#palette-count").textContent).toContain("3건");
    expect(find("[data-more]")).toBeNull();
    const snippets=document.querySelectorAll(".palette-snippet");
    expect(snippets).toHaveLength(3);
    expect(document.querySelectorAll("[data-result=c]")).toHaveLength(3);
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[0]);
    press("ArrowDown");
    expect(snippets[1].closest("[aria-selected=true]")).toBeTruthy();
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[1]);
    expect(document.activeElement).toBe(input);
    expect(find("#palette-popup").hidden).toBe(false);
    snippets[1].click();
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
  } finally {
    if (old) Element.prototype.scrollIntoView=old;
    else delete Element.prototype.scrollIntoView;
  }
});
