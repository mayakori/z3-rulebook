import { expect, test, vi } from "vitest";
import { find, mountPage } from "./page-fixture.js";

const ipc=mountPage("article.html","reader-escape");
vi.stubGlobal("__RULEGRAPH_CAPTION__","상세");
Range.prototype.getClientRects ||= () => [];
Range.prototype.getBoundingClientRect ||= () => new DOMRect();
HTMLElement.prototype.scrollIntoView ||= () => {};

const data={
  project:"escape",revision:1,appZoom:100,contentVersion:"v1",
  doc:{id:"c",kind:"relation",name:"출력 상한",file:"c.md",nodes:[],text:"출력 상한"},
  report:{state:"none",issues:[],checks:{}},related:[],nodes:[],body:"증기터빈 출력",bodyStart:5,
  extras:[{id:"sim",title:"강화율",file:"sim.md",body:"석유 발전기",bodyStart:4,contentVersion:"v2"}],
};

test("F16 reload resets the native edit guard and failed close replies can be retried",async()=>{
  // The WebView reloaded with an editing flag and pending request left in Rust.
  let guarded=true,pending=true,closed=0,interrupt=true;
  const opening=Promise.withResolvers(),replies=[];
  ipc.mockImplementation(async(cmd,args)=>{
    if(cmd==="read_article")return args.revision ? null : data;
    if(cmd==="set_article_editing"){
      if(args.reset)pending=false;
      guarded=args.editing;
      if(guarded)await opening.promise;
    }
    if(cmd==="caption_action" && args.action==="close"){
      if(!guarded)closed++;
      else if(!pending){
        pending=true;
        window.dispatchEvent(new CustomEvent("finish-body-edit",{detail:"reader"}));
      }
    }
    if(cmd==="finish_article_edit"){
      replies.push(args);
      if(!pending || args.proceed && guarded)throw Error("편집 상태 확인 필요");
      if(interrupt){interrupt=false;throw Error("응답 전송 실패");}
      pending=false;
      if(args.proceed)closed++;
    }
  });
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe(data.doc.name));
  expect(ipc).toHaveBeenCalledWith("set_article_editing",{editing:false,reset:true});
  expect([guarded,pending]).toEqual([false,false]);
  const close=()=>find(".titlebar [data-action=close]").click();
  close();
  expect(closed).toBe(1);

  // Click again while the new editor's native registration is still settling.
  find("#body-edit").click();
  await vi.waitFor(()=>expect(guarded).toBe(true));
  close();
  expect(find(".cm-content")).toBeNull();
  expect(replies).toEqual([]);
  opening.resolve();
  await vi.waitFor(()=>expect(replies).toEqual([{action:"reader",proceed:true},{action:"reader",proceed:false}]));
  expect([guarded,pending,closed]).toEqual([false,false,1]);
  expect(find("#article-state").textContent).toContain("응답 전송 실패");
  find("#body-edit").click();
  await vi.waitFor(()=>expect(find(".cm-content")).toBeTruthy());
  close();
  await vi.waitFor(()=>expect(closed).toBe(2));
  expect(replies.at(-1)).toEqual({action:"reader",proceed:true});
  expect([guarded,pending]).toEqual([false,false]);
  expect(find(".cm-content, dialog[open]")).toBeNull();
});

test("F16 Escape requests the current native window close after inner controls dismiss",async()=>{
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
