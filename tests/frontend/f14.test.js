import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";
const ipc = mount("workspace.html","main");
const workspace = await import("../../src/workspace.js");
test("F14 AI guide is available without a folder and copies only its Markdown", async () => {
  const panel = find("#help-sheet #ai-guide");
  expect(panel).not.toBeNull();
  const source = find("#ai-guide-source");
  const copy = find("#ai-guide-copy");
  const feedback = find("#ai-guide-status");
  const guide = "# 데이터 작성 안내\n\n<예시>\n종류: 정의명제";
  const writeText = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error("denied"));
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    ipc.mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async (cmd) => cmd === "ai_data_guide" ? guide : null);
    panel.querySelector("summary").click();
    await vi.waitFor(() => expect(feedback.textContent).toContain("다시 열어"));
    expect(copy.disabled).toBe(true);
    panel.querySelector("summary").click();
    panel.querySelector("summary").click();
    await vi.waitFor(() => expect(source.value).toBe(guide));
    expect(source.readOnly).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    copy.click();
    await vi.waitFor(() => expect(feedback.textContent).toContain("복사했습니다"));
    expect(writeText).toHaveBeenCalledWith(guide);
    copy.click();
    await vi.waitFor(() => expect(feedback.textContent).toContain("Ctrl+C"));
    expect(source.selectionStart).toBe(0);
    expect(source.selectionEnd).toBe(guide.length);
    expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["ai_data_guide", "ai_data_guide"]);
  } finally {
    panel.open = false;
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete navigator.clipboard;
  }
});

async function start() {
  const data = {project:crypto.randomUUID(),revision:4,watching:true,folder:"발전 설비",warnings:[],
    report:{state:"none",message:"결과 없음",issues:[],checks:{}},
    docs:["t","o"].map((id,i)=>({id,name:i?"석유 발전기":"증기터빈",nodes:[],notes:[],kind:"node",value:"",category:"설비",file:id+".md"}))};
  ipc.mockImplementation(async cmd => cmd==="choose_folder"?data:null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  expect(workspace.control).toBeTypeOf("function");
  return (command,args={},project=data.project)=>workspace.control({command,args,project});
}
test("F14 explicit UI actions preserve unrelated nodes and report the final state",async()=>{
  const call=await start();
  await call("node.show",{ids:["t","o"]});
  await call("selection.set",{id:"o"});
  await call("node.hide",{id:"t"});
  const s=await call("state");
  expect(s.selected).toEqual(["o"]);
  expect(s.hidden).toContain("t");
  expect(s.placed).toEqual(["o"]);
  expect(find('[data-el="t"]')).toBeNull();
  expect(find('[data-el="o"].rg-active')).toBeTruthy();
});
test("F14 stale projects and unknown nodes never affect the open sheet",async()=>{
  const call=await start();
  const before=await call("state");
  await expect(call("node.show",{ids:["o"]},"pb")).rejects.toThrow("TARGET_CHANGED");
  await expect(call("node.show",{ids:["t","absent"]})).rejects.toThrow();
  expect((await call("state")).placed).toEqual(before.placed);
});
test("F14 opening a document requires a concrete reader receipt",async()=>{
  const call=await start();
  await expect(call("document.open",{documentId:"t"})).rejects.toThrow("APPLY_UNCONFIRMED");
  ipc.mockImplementation(async cmd=>cmd==="open_article"?"reader-123":null);
  const receipt=await call("document.open",{documentId:"t"});
  expect(receipt.windowId).toBe("reader-123");
  expect((await call("state")).placed).toEqual([]);
});

test("F14 list filtering and graph position use public state without changing the selected ID",async()=>{
  const call=await start();
  await call("node.show",{ids:["t","o"]});
  await call("selection.set",{id:"t"});
  await call("node.move",{id:"o",x:370,y:120});
  await call("graph.zoomSet",{percent:135});
  const result=await call("search.set",{query:"석유"});
  expect(result.query).toBe("석유");
  expect(find("#palette-query").value).toBe("석유");
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(find("#find")).toBeNull();
  expect(find("#palette-results [data-result=o]")).toBeTruthy();
  expect(find("#palette-results [data-result=t]")).toBeNull();
  expect((await call("state")).selected).toEqual(["t"]);
  expect(find("[data-list=t]")).toBeTruthy();
  await call("category.set",{category:"설비",folded:true});
  const data=await call("state");
  expect(data.folded).toContain("설비");
  expect(data.selected).toEqual(["t"]);
  expect(data.board.positions).toContainEqual(["o",{x:370,y:120}]);
  expect(data.board.camera.z).toBeCloseTo(1.35);
  expect(data.query).toBe("");
  await call("search.set",{query:"증기"});
  expect((await call("search.set",{query:""})).query).toBe("");
});
test("F14 settings use the normal command and modal exclusion",async()=>{
  const call=await start(), dialog=find("#settings-sheet");
  dialog.showModal=()=>{dialog.open=true};
  dialog.close=()=>{dialog.open=false};
  await call("settings.open");
  expect(dialog.open).toBe(true);
  await expect(call("selection.set",{id:"o"})).rejects.toThrow("BUSY");
  await call("dialog.close",{dialog:"settings"});
  expect(dialog.open).toBe(false);
});

test("F14 refresh after commit waits for background poll without replaying the edit",async()=>{
  const call=await start();
  const {project}=await call("state");
  let release;
  const polling=new Promise(resolve=>{release=resolve});
  ipc.mockImplementationOnce(()=>polling).mockImplementation(async cmd=>cmd==="refresh_folder"?{
    project,folder:"갱신 후",revision:5,watching:true,warnings:[],docs:[],
    report:{message:"갱신 중",issues:[],checks:{},state:"pending"}
  }:null);
  window.dispatchEvent(new Event("focus"));
  const after=call("sync");
  release(null);
  await expect(after).resolves.toMatchObject({project});
  expect(find("#folder").textContent).toEqual("갱신 후");
});
