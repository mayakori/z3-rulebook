import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";
const ipc = mount("article.html","reader-one");
test("F14 reads only the selected text from the named reader",async()=>{
  ipc.mockResolvedValue({
    project:"one",revision:5,doc:{id:"supply",name:"설계",kind:"note",file:"s.md"},
    nodes:[],extras:[],related:[],report:{state:"none",checks:{},issues:[]},
    body:"운송 비용\n\n다른 문단",bodyStart:5
  });
  const { readerControl }=await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".markdown-host p")).toBeTruthy());
  const query={command:"selection",project:"one",args:{documentId:"supply",revision:5}};
  expect(readerControl).toBeTypeOf("function");
  await expect(readerControl(query)).rejects.toThrow("TARGET_CHANGED");
  const range=document.createRange();
  range.selectNodeContents(find(".markdown-host p"));
  document.getSelection().addRange(range);
  const r=await readerControl(query);
  expect(r.content).toBe("운송 비용");
  await expect(readerControl({...query,project:"two"})).rejects.toThrow("TARGET_CHANGED");
  await expect(readerControl({...query,args:{...query.args,revision:4}})).rejects.toThrow("TARGET_CHANGED");
  HTMLElement.prototype.scrollIntoView ||= ()=>{};
  const locate={...query,command:"locate",args:{...query.args,line:7,bodyLine:3}};
  await expect(readerControl(locate)).resolves.toEqual({documentId:"supply",line:7,highlighted:true});
  expect(find(".cli-location").textContent).toBe("다른 문단");
  await expect(readerControl({...locate,args:{...locate.args,line:42}})).rejects.toThrow("APPLY_UNCONFIRMED");
  ipc.mockResolvedValue({
    project:"one",revision:6,doc:{id:"owner",name:"출력 상한",kind:"relation",file:"c.md",nodes:[],legacyNoteId:"guide"},
    nodes:[],related:[],report:{state:"none",checks:{},issues:[]},body:"",bodyStart:12,
    extras:[
      {id:"other",title:"첫 문서",file:"first.md",body:"다른 자료",bodyStart:7,contentVersion:"other1"},
      {id:"guide",title:"설계 의도",file:"guide.md",body:"운송 비용\n\n다른 문단",bodyStart:7,contentVersion:"guide1"},
    ],
  });
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe("출력 상한"));
  const detached={...locate,args:{documentId:"owner",tabId:"guide",revision:6,line:14,bodyLine:3}};
  await expect(readerControl({...locate,args:{documentId:"owner",revision:6}})).resolves.toMatchObject({documentId:"owner"});
  await expect(readerControl({...detached,args:{...detached.args,tabId:"other"}})).rejects.toThrow("TARGET_CHANGED");
  await expect(readerControl(detached)).resolves.toEqual({documentId:"owner",line:14,highlighted:true});
  expect(find("#document-tabs [aria-selected=true]").dataset.id).toBe("guide");
  expect(find(".cli-location").textContent).toBe("다른 문단");
});
