import { BroadcastChannel } from "node:worker_threads";
import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc=mount("article.html","reader-match");
const title="출력 상한";
const doc={id:"c",kind:"relation",name:title,file:"c.md",text:"총출력은 상한 이하",notes:[],nodes:[]};
const evidence="증기터빈 130 kW > 상한 125 kW";
const data={doc,project:"isolated",revision:1,contentVersion:"v1",appZoom:100,
  report:{state:"complete",issues:[{targets:["c"],related:[],kind:"violation",evidence,message:title}],checks:{}},
  nodes:[],related:[],extras:[],body:"130 kW",bodyStart:9};

test("F09A only the addressed reader highlights the opening comparison without a new search",async()=>{
  vi.stubGlobal("BroadcastChannel",BroadcastChannel);
  ipc.mockImplementation(async (cmd,args)=>cmd==="read_article" && !args.revision ? data : null);
  const send = label => {
    const box=new BroadcastChannel("rulegraph.find.isolated."+label);
    box.postMessage({id:"c",query:"130kW",version:"v1",spot:0,field:"formula",start:5});
    box.close();
  };
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find("#statement .original")?.textContent).toBe(doc.text));
  send("reader-other");
  await new Promise(resolve=>setTimeout(resolve,15));
  expect(find(".facts mark")).toBeNull();
  send("reader-match");
  await vi.waitFor(()=>expect(find(".facts .verdict .comparison .palette-hit")).toBeTruthy());
  expect([...document.querySelectorAll(".facts mark")].map(m=>m.textContent)).toEqual(["130","kW"]);
  expect(find(".reading mark")).toBeNull();
  expect(find(".markdown-host").hasAttribute("data-match-line")).toBe(false);
  expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  expect(find("#palette-query").value).toBe("");
  window.dispatchEvent(new Event("pagehide"));
});
