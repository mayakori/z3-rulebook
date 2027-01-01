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
  Element.prototype.scrollIntoView=vi.fn(function(){scrolled.push(this);facts.scrollTop=120;statement.scrollTop=40;});
  const palette=find("#command-palette"),popup=find("#palette-popup");
  const hostBox=vi.spyOn(palette,"getBoundingClientRect").mockReturnValue(new DOMRect(100,0,340,240));
  const menuBox=vi.spyOn(popup,"getBoundingClientRect").mockReturnValue(new DOMRect(100,41,340,199));
  const rowBox=vi.spyOn(statement,"getBoundingClientRect").mockReturnValue(new DOMRect(0,41,540,40));
  const rects=Element.prototype.getClientRects;
  const lines=vi.spyOn(Element.prototype,"getClientRects").mockImplementation(function(){
    return this.matches("#statement mark") ? [new DOMRect(140,50,54,20)] : rects.call(this);
  });
  // Place the original and body hits underneath the open list in jsdom.
  async function expectOpaque(){
    await new Promise(requestAnimationFrame);
    expect(popup.hidden).toBe(false);
    for(const el of [palette,popup]){
      expect(el.style.maskImage).toBe("");
      expect(el.style.opacity).toBe("");
    }
    expect(find("#palette-count").style.textAlign).toBe("");
    expect(statement.style.paddingTop).toBe("");
    expect(document.activeElement).toBe(find("#palette-query"));
  }
  try {
    press("f",true);
    const input=find("#palette-query");
    input.value="총출력";input.dispatchEvent(new Event("input"));
    expect(find("#palette-count").textContent).toContain("3건");
    const [bodyHit]=CSS.highlights.get("rulegraph-reader-find");
    expect(bodyHit.toString()).toBe("총출력");
    bodyHit.getClientRects=()=>[new DOMRect(180,134,54,20)];
    await expectOpaque();
    statement.dispatchEvent(new Event("scroll"));
    reading.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("app-zoom"));
    await expectOpaque();
    press("Tab");
    expect(popup.hidden).toBe(true);
    press("Tab");
    await expectOpaque();
    expect(find("[data-more]")).toBeNull();
    const snippets=document.querySelectorAll(".palette-snippet");
    expect(snippets).toHaveLength(3);
    expect(document.querySelectorAll("[data-result=c]")).toHaveLength(3);
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[0]);
    press("ArrowDown");
    expect(snippets[1].closest("[aria-selected=true]")).toBeTruthy();
    expect(scrolled.at(-2)).toBe(statement.querySelectorAll(".doc-link")[1]);
    expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[1]);
    expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith(expect.objectContaining({
      block:"nearest",inline:"nearest",container:"nearest",
    }));
    await expectOpaque();
    for(const i of [0,1]){
      snippets[i].dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:160,clientY:90+i*40}));
      expect(snippets[i].closest("[aria-selected=true]")).toBeTruthy();
      expect(scrolled.at(-1)).toBe(statement.querySelectorAll(".original mark")[i]);
      await expectOpaque();
    }
    snippets[1].click();
    expect(popup.hidden).toBe(true);
    const words=[...statement.querySelectorAll(".original mark")];
    expect(words.map(m=>m.textContent)).toEqual(["총출력","총출력"]);
    expect(scrolled.at(-1)).toBe(words[1]);
    expect(document.activeElement).toBe(words[1].closest(".doc-link"));
    expect(find(".reading .markdown-host").textContent).toBe("총출력");
    press("Escape");
    expect(facts.scrollTop).toBe(65);
    expect(statement.scrollTop).toBe(21);
    expect(reading.scrollTop).toBe(90);
    expect(document.activeElement).toBe(reading);
    expect(find(".palette-hit")).toBeNull();
    expect(statement.style.paddingTop).toBe("");

    // A single initial can match every syllable of one long, wrapped run.
    press("f",true);
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.dispatchEvent(new CompositionEvent("compositionupdate",{data:"ㄱ"}));
    const many=CSS.highlights.get("rulegraph-reader-find");
    expect(many.size).toBe(256);
    const measure=vi.fn(()=>[new DOMRect(120,190,20,20)]);
    for(const hit of many)hit.getClientRects=measure;
    reading.dispatchEvent(new Event("scroll"));
    await expectOpaque();
    expect(measure).not.toHaveBeenCalled();
    input.dispatchEvent(new CompositionEvent("compositionend"));
    press("Escape");
  } finally {
    for(const spy of [lines,rowBox,menuBox,hostBox])spy.mockRestore();
    if (old) Element.prototype.scrollIntoView=old;
    else delete Element.prototype.scrollIntoView;
  }
});
