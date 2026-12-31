import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-escape");
Range.prototype.getClientRects ||= () => [];
Range.prototype.getBoundingClientRect ||= () => new DOMRect();
HTMLElement.prototype.scrollIntoView ||= () => {};

test("F16 Escape requests the current native window close after inner controls dismiss",async()=>{
  const data={
    project:"escape",revision:1,appZoom:100,contentVersion:"v1",
    doc:{id:"c",kind:"relation",name:"출력 상한",file:"c.md",nodes:[],text:"출력 상한"},
    report:{state:"none",issues:[],checks:{}},related:[],nodes:[],body:"증기터빈 출력",bodyStart:5,
    extras:[{id:"sim",title:"강화율",file:"sim.md",body:"석유 발전기",bodyStart:4,contentVersion:"v2"}],
  };
  ipc.mockImplementation(async (cmd,a)=>cmd==="read_article" && !a.revision ? data : null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe(data.doc.name));
  const press=(key,options={})=>document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...options}));
  const closes=()=>ipc.mock.calls.filter(([cmd,args])=>cmd==="caption_action" && args.action==="close");
  const second=find('#document-tabs [data-id="sim"]');
  second.click();
  find(".reading").focus();
  for(const options of [{repeat:true},{isComposing:true},{ctrlKey:true},{shiftKey:true},{altKey:true}])
    press("Escape",options);
  document.activeElement.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  press("Escape");
  document.activeElement.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  press("f",{ctrlKey:true});
  expect(document.activeElement).toBe(find("#palette-query"));
  press("Escape");
  expect(find("#palette-popup").hidden).toBe(true);
  const dialog=find("#reader-conflict");
  dialog.open=true;
  press("Escape");
  dialog.open=false;
  expect(closes()).toHaveLength(0);
  expect(press("Escape")).toBe(false);
  expect(closes()).toHaveLength(1);
  expect(find("#document-tabs [aria-selected=true]").dataset.id).toBe("sim");
  expect(find("#document-tabs").querySelectorAll("[role=tab]")).toHaveLength(2);
  press("Escape",{repeat:true});
  expect(closes()).toHaveLength(1);
  press("e",{ctrlKey:true});
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  find(".cm-content").focus();
  expect(press("Escape")).toBe(false);
  expect(closes()).toHaveLength(2);
  window.dispatchEvent(new Event("pagehide"));
});
