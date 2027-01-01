import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html", "reader-any");
const doc = {
  id: "c",
  name: "출력 상한",
  text: "<img onerror=oops> 원문",
  nodes: ["t"],
  file: "출력.md",
};
function expectSourceInFooterOnly(id, file) {
  expect(find(".facts .source")).toBeNull();
  expect(find(".facts").textContent).not.toContain(file);
  expect(find(".facts").textContent).not.toContain("ID · " + id);
  expect(find("#article-state").textContent).toBe(file);
  expect(find("#document-tabs [aria-selected=true]").dataset.id).toBe(id);
}

test("detail presents protected Markdown, AI evidence and related references separately", async () => {
  ipc.mockResolvedValue({
    project: "first",
    revision: 3,
    doc,
    nodes: [{ id: "t", name: "증기터빈", value: "130 kW" }],
    report: {
      state: "complete",
      message: "1건",
      checks: { c: { status: "failed", detail: "비교 실패" } },
      issues: [
        {
          kind: "violation",
          targets: ["c"],
          related: ["b"],
          message: "출력 문제",
          evidence: "<b>10 kW</b>",
        },
      ],
    },
    body:"## 사용자 의도\n\n설명",bodyStart:9,
    extras: [{id:"sim",title:"추가 자료",body:"30%",file:"sim.md",bodyStart:5}],
    related: [{ id: "b", name: "강화 효과" }],
  });
  await import("../../src/article.js");
  await vi.waitFor(() => expect(find(".original")?.textContent).toBe(doc.text));
  expect(find(".original img")).toBeNull();
  expect(find(".facts").textContent).toContain("<b>10 kW</b>");
  expect(find(".verdict .comparison").textContent).toBe("<b>10 kW</b>");
  expect(find(".verdict b")).toBeNull();
  expect(find(".verdict").textContent).not.toContain("계산 근거");
  expect(find(".markdown-host h2").textContent).toBe("사용자 의도");
  expectSourceInFooterOnly(doc.id, doc.file);
  find("[role=tab][data-id=sim]").click();
  expect(find(".markdown-host").textContent).toContain("30%");
  expectSourceInFooterOnly("sim","sim.md");
  find("[data-doc-link=t]").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "t",
    node: true,
  });
  find(".verdict [data-doc-link=b]").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "b",
  });
});

test("reader refresh respects native window focus", async () => {
  let revision=10;
  ipc.mockImplementation(async cmd=>cmd==="read_article" ? {
    project:"first",revision,doc,contentVersion:String(revision),runs:[],body:String(revision),bodyStart:1,
    nodes:[],extras:[],related:[],report:{state:"none",issues:[],checks:{}},
  } : null);
  await import("../../src/article.js");
  const refresh=async()=>{
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(()=>expect(find(".markdown-host")?.textContent).toContain(String(revision)));
  };
  await refresh();
  const pane=find(".reading");
  pane.focus();
  await new Promise(resolve=>setTimeout(resolve,0));
  const request=vi.spyOn(pane,"focus");
  const active=vi.spyOn(document,"hasFocus").mockReturnValue(false);
  try {
    expect(document.activeElement).toBe(pane);
    revision++;
    await refresh();
    expect(request).not.toHaveBeenCalled();
    active.mockReturnValue(true);
    revision++;
    await refresh();
    expect(request).toHaveBeenCalled();
  } finally {
    active.mockRestore();
    request.mockRestore();
  }
});

test("node details keep the original description, explanations and linked claims separate", async () => {
  ipc.mockResolvedValue({
    project: "first",
    revision: 4,
    doc: {
      id: "t",
      name: "터빈",
      kind: "node",
      category: "설비",
      value: "100 kW",
      file: "터빈.md",
      intro: {
        definition: "증기로 발전합니다.",
        description: "<img onerror=bad> 설명",
      },
    },
    nodes: [],
    report: {
      state: "complete",
      checks: { d: { status: "consistent" }, c: { status: "failed" } },
      issues: [
        {
          kind: "violation",
          targets: ["c"],
          related: [],
          message: "출력 상한",
          evidence: "반례",
        },
      ],
    },
    body:"## 사용 조건\n\n증기 필요",bodyStart:9,
    extras:[{id:"supply",title:"공급량",body:"10 kg/s",file:"supply.md",bodyStart:5}],
    related: [
      { ...doc, kind: "relation" },
      { id: "d", name: "터빈 정의", text: "정의 원문", kind: "definition" },
    ],
  });
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() =>
    expect(find(".facts").textContent).toContain("증기로 발전합니다."),
  );
  expect(find(".reading").textContent).toContain("<img onerror=bad> 설명");
  expect(find(".reading img, .facts img")).toBeNull();
  expect(find(".markdown-host h2").textContent).toBe("사용 조건");
  expectSourceInFooterOnly("t","터빈.md");
  find("[role=tab][data-id=supply]").click();
  expect(find(".markdown-host").textContent).toContain("10 kg/s");
  expectSourceInFooterOnly("supply", "supply.md");
  expect(find("[data-doc-link=d]").closest(".related").textContent).toContain("정의 원문");
  expect(find("[data-doc-link=c]").closest(".related").textContent).toContain("제약 위반");
  find("[data-doc-link=c]").dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "c",
  });
});

test("shared notes keep claim references without repeating the file and ID in the panel", async () => {
  const note = {id:"sim", kind:"note", name:"추가 자료", file:"sim.md"};
  ipc.mockResolvedValue({
    project:"first", revision:5, doc:note, body:"30%", bodyStart:5,
    nodes:[], extras:[], related:[doc], report:{state:"complete",checks:{},issues:[]},
  });
  await import("../../src/article.js");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(find("#document-title").textContent).toBe(note.name));
  expect(find(".facts [data-doc-link=c]").textContent).toBe(doc.name);
  expectSourceInFooterOnly(note.id, note.file);
});
