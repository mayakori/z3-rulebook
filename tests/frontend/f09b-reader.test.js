import { expect, onTestFinished, test, vi } from "vitest";
import { mountPage, find } from "./page-fixture.js";

const ipc = mountPage("article.html","reader-a");

function mockClipboard(writeText) {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  onTestFinished(() => {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete navigator.clipboard;
  });
}

test("F09B reader sends Ctrl P to main and finds text in every open description", async () => {
  mockClipboard(vi.fn().mockRejectedValue(new Error("clipboard permission denied")));
  ipc.mockImplementation(async (cmd,args)=>cmd==="read_article" && !args.revision ? {
    revision:1, project:"abc", doc:{id:"c",file:"c.md",kind:"relation",name:"출력 상한",text:"터빈은 130 kW 이하",nodes:[],notes:[]},
    nodes:[], related:[{id:"other",name:"강화 효과",text:"다른 문서에만 있는 구절"}],
    extras:[{id:"sim",title:"계산",file:"sim.md",body:"공급망 계산",bodyStart:8}],
    report:{state:"none",issues:[],checks:{}}, body:"석유 공급망",bodyStart:6,appZoom:100,
  } : null);
  await import("../../src/article.js");
  await vi.waitFor(()=>expect(find(".reading")).toBeTruthy());
  find(".reading").focus();
  const press=(key,options)=>document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true,...options}));
  expect(press("A",{shiftKey:true,code:"KeyA"})).toBe(true);
  expect(find("#command-palette").hasAttribute("data-open")).toBe(false);
  press("f",{ctrlKey:true});
  const input=find("#palette-query"), host=find("#command-palette"), tool=find("#palette-tool");
  const type=text=>{input.value=text;input.dispatchEvent(new Event("input"));};
  expect(document.activeElement).toBe(input);
  type("공급망");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toBe("석유 공급망");
  expect(find("[data-result=c]").textContent).toContain("6행");
  expect(find("[data-result=sim]").textContent).toContain("8행");
  expect(document.querySelectorAll("[data-result]")).toHaveLength(2);
  const searchIcon=tool.innerHTML;
  input.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  press("Tab");press("Tab",{shiftKey:true});tool.click();
  input.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  expect(host.dataset.mode).toBe("find");
  const draft="입력 초안";
  const cycles=[()=>press("Tab"),()=>press("Tab",{shiftKey:true}),()=>tool.click()];
  for (const [i,cycle] of cycles.entries()) {
    cycle();
    expect(host.dataset.mode).toBe("codex");
    expect(document.activeElement).toBe(input);
    expect(find("#palette-popup").hidden).toBe(true);
    expect(tool.innerHTML).not.toBe(searchIcon);
    expect.soft(tool.title).toBe("고급 검색으로 전환");
    expect(tool.getAttribute("aria-label")).toBe(tool.title);
    if (!i) {
      expect(input.value).toBe("");
      type(draft);
    }
    expect(input.value).toBe(draft);
    press("Enter");press("Enter",{ctrlKey:true});
    await vi.waitFor(()=>expect(find("#codex-focus")).toBeTruthy());
    await vi.waitFor(()=>expect(find("#codex-status").textContent).toContain("복사하지 못했습니다"));
    expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_focus")).toBe(false);
    cycle();
    expect(host.dataset.mode).toBe("find");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("공급망");
    expect(document.querySelectorAll("[data-result]")).toHaveLength(2);
    expect(tool.innerHTML).toBe(searchIcon);
    expect(tool.title).toBe("Codex 입력으로 전환");
    expect(tool.getAttribute("aria-label")).toBe(tool.title);
  }
  expect(host.getAttribute("aria-label")).toBe("고급 검색, Codex 입력");
  expect(find("#palette-key-tip").textContent).not.toContain("명령");
  expect(input.getAttribute("aria-keyshortcuts")).toContain("Shift+Tab");
  type("다른 문서에만 있는 구절");
  expect(find("[data-result]")).toBeNull();
  type("130kW");
  expect(find("[data-result=c]")).toBeTruthy();
  press("Enter");
  expect(find(".original .palette-hit")).toBeTruthy();
  press("Escape");
  expect(document.activeElement).toBe(find(".reading"));
  expect(host.dataset.mode).toBe("find");
  expect(tool.title).toBe("Codex 입력으로 전환");
  tool.click();
  expect(host.dataset.mode).toBe("codex");
  expect(input.value).toBe(draft);
  press("Escape");
  expect(document.activeElement).toBe(find(".reading"));
  expect(ipc.mock.calls.filter(([cmd])=>cmd!=="read_article")).toEqual([
    ["set_article_editing",{editing:false,reset:true}],
  ]);
  press("p",{ctrlKey:true});
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:"abc"});
});

test("F09B reader sends Ctrl P to main and searches only the displayed document", async()=>{
  // The single-document case still excludes linked claims that are not open.
  ipc.mockImplementation(async cmd=>cmd==="read_article" ? {
    revision:2,project:"single",appZoom:100,
    doc:{id:"c",file:"c.md",kind:"relation",name:"출력 상한 단독",text:"터빈은 130 kW 이하",nodes:[],notes:[]},
    nodes:[],related:[{id:"other",name:"강화 효과",text:"다른 문서에만 있는 구절"}],extras:[],
    report:{state:"none",issues:[],checks:{}},body:"석유 공급망",bodyStart:6,contentVersion:"c1",
  } : null);
  await import("../../src/article.js");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(find("#document-title").textContent).toBe("출력 상한 단독"));
  find(".reading").focus();
  const press=(key,ctrlKey=false)=>document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown",{key,ctrlKey,bubbles:true,cancelable:true}));
  press("f",true);
  const input=find("#palette-query");
  const search=text=>{input.value=text;input.dispatchEvent(new Event("input"));};
  expect(document.activeElement).toBe(input);
  search("공급망");
  expect(find("[data-result=c] .palette-snippet")?.textContent).toBe("석유 공급망");
  expect(document.querySelectorAll("[data-result]")).toHaveLength(1);
  search("다른 문서에만 있는 구절");
  expect(find("[data-result]")).toBeNull();
  search("130kW");
  expect(find("[data-result=c]")).toBeTruthy();
  press("Enter");
  expect(find(".original .palette-hit")).toBeTruthy();
  press("Escape");
  const writeText=vi.fn(async()=>{});
  mockClipboard(writeText);
  ipc.mockImplementation(async()=>null);
  press("f",true);press("Tab");
  await vi.waitFor(()=>expect(find("#codex-focus")).toBeTruthy());
  search("상세 질문");
  press("Enter",true);
  expect(writeText).not.toHaveBeenCalled();
  press("Enter",true);press("Enter");
  await vi.waitFor(()=>expect(ipc).toHaveBeenCalledWith("codex_focus",{project:"single"}));
  expect(writeText.mock.calls).toEqual([["상세 질문"]]);
  expect(ipc.mock.calls.some(([cmd])=>cmd==="codex_send" || cmd==="codex_connect" || cmd==="codex_open")).toBe(false);
  press("Escape");press("p",true);
  expect(ipc).toHaveBeenCalledWith("palette_window",{project:"single"});
});
