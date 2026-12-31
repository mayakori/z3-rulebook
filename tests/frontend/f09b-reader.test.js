import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html","reader-a");
test("F09B reader sends Ctrl P to main and finds text in every open description", async () => {
  ipc.mockImplementation(async (cmd,args)=>cmd==="read_article" && !args.revision ? {
    revision:1, project:"abc", doc:{id:"c",file:"c.md",kind:"relation",name:"출력 상한",text:"터빈은 130 kW 이하",nodes:[],notes:[]},
    nodes:[], related:[], extras:[{id:"sim",title:"계산",file:"sim.md",body:"공급망 계산",bodyStart:8}],
    report:{state:"none",issues:[],checks:{}}, body:"석유 공급망",bodyStart:6,appZoom:100,
  } : null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".reading")).toBeTruthy());
  find(".reading").focus();
  const press=(key,ctrlKey=false)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key,ctrlKey,bubbles:true,cancelable:true}));
  press("f",true);
  const input=find("#palette-query");
  expect(document.activeElement).toBe(input);
  input.value="공급망";input.dispatchEvent(new Event("input"));
  expect(find("[data-result=c]").textContent).toContain("6행");
  expect(find("[data-result=sim]").textContent).toContain("8행");
  expect(document.querySelectorAll("[data-result]")).toHaveLength(2);
  input.value="130kW";input.dispatchEvent(new Event("input"));
  expect(find("[data-result=c]")).toBeTruthy();
  press("Enter");
  expect(find(".original .palette-hit")).toBeTruthy();
  press("Escape");press("p",true);
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:"abc"});
});
