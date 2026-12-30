import { expect, test, vi } from "vitest";
import { mount,find } from "./fixture.js";

const ipc = mount("article.html","reader-q14");
test("Q14 reader separates the title from a text position and never toggles during composition",async()=>{
  const sent=[];
  vi.stubGlobal("BroadcastChannel",class {
    postMessage(m){sent.push(m)}
    close(){}
  });
  const data={project:"project-q14",revision:1,keybindings:[],appZoom:200,doc:{id:"r",kind:"relation",
    nodes:[],name:"출력 상한",file:"r.md",text:"조건"},nodes:[],related:[],extras:[],
    html:"<p>기존 <strong>증기터빈</strong></p>",runs:[{line:8,column:1,text:"기존 "},{line:8,column:6,text:"증기터빈"}],
    report:{issues:[],checks:{},state:"none"}};
  ipc.mockImplementation(async cmd=>cmd==="read_article"?data:null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".markdown strong")).toBeTruthy());
  find("#article-star").click();
  expect(sent.at(-1).item).toMatchObject({id:"r",kind:"relation"});
  const text=find(".markdown strong").firstChild;
  document.getSelection().collapse(text,1);
  find(".markdown strong").dispatchEvent(new MouseEvent("click",{bubbles:true}));
  const send=(opts={})=>document.body.dispatchEvent(new KeyboardEvent("keydown",
    {key:"d",ctrlKey:true,bubbles:true,cancelable:true,...opts}));
  send();
  expect(sent.at(-1).item).toMatchObject({kind:"position",origin:"r",id:"r",point:{line:8,column:7}});
  const count=sent.length;send({isComposing:true});send({repeat:true});
  expect(sent).toHaveLength(count);
});
