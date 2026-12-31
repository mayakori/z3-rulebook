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
});
