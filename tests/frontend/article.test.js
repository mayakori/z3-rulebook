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
    html: "<h2>사용자 의도</h2><p>설명</p>",
    extras: [{ title: "추가 자료", html: "<p>30%</p>" }],
    related: [{ id: "b", name: "강화 효과" }],
  });
  await import("../../src/article.js");
  await vi.waitFor(() => expect(find(".original")?.textContent).toBe(doc.text));
  expect(find(".original img")).toBeNull();
  expect(find(".facts").textContent).toContain("<b>10 kW</b>");
  expect(find(".markdown h2").textContent).toBe("사용자 의도");
  expect(find(".extra").textContent).toContain("30%");
  find("[data-node-open=t]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "t",
    node: true,
  });
  find("[data-open=b]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "b",
  });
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
    html: "<h2>사용 조건</h2><p>증기 필요</p>",
    extras: [{ title: "공급량", html: "<p>10 kg/s</p>" }],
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
  expect(find(".markdown h2").textContent).toBe("사용 조건");
  expect(find(".extra").textContent).toContain("10 kg/s");
  expect(find("[data-open=d]").textContent).toContain("정의 원문");
  expect(find("[data-open=c]").textContent).toContain("제약 위반");
  find("[data-open=c]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "first",
    id: "c",
  });
});
