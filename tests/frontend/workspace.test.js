import { beforeEach, expect, test, vi } from "vitest";
import { mountPage, find } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
beforeEach(async () => { await import("../../src/workspace.js"); });
const { locate, vacant } = await import("../../src/board.js");
const nodes = ["a", "b", "d", "e"].map((id, i) => ({
  id,
  name: ["증기터빈", "석유 발전기", "출력 강화", "증기터빈"][i],
  category: i === 2 ? "강화" : "설비",
  file: id + ".md",
  kind: "node",
  value: i + " kW",
  nodes: [],
  notes: [],
}));
const relation = {
  id: "c",
  name: "출력 상한",
  kind: "relation",
  file: "rule.md",
  nodes: ["a", "b", "d"],
  notes: [],
  text: "반드시 ≤",
  label: "출력 ≤",
};
const def = {
  id: "f",
  name: "정의",
  file: "f.md",
  kind: "definition",
  nodes: ["a"],
  text: "터빈이다",
  notes: [],
};
const data = () => ({
  folder: "발전 설비",
  watching: true,
  project: "abc",
  revision: 1,
  docs: [...nodes, relation, def],
  warnings: [],
  report: {
    state: "complete",
    message: "문제 1건",
    checks: {
      c: { status: "failed", detail: "오류" },
      f: { status: "verified", detail: "" },
    },
    issues: [
      {
        kind: "violation",
        targets: ["c"],
        related: ["f"],
        message: "<script>not html</script>",
        evidence: "10 kW",
      },
    ],
  },
});
async function start(doc = data()) {
  ipc.mockImplementation(async (cmd) => (cmd === "choose_folder" ? doc : null));
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
}
const count = (q) => document.querySelectorAll(q).length;

function expectIdleFooter() {
  expect(find("footer").hidden).toBe(false);
  expect(find("footer #status").textContent).toBe("");
  expect(find("footer #warnings").hidden).toBe(true);
  expect(find("footer #retry-save").hidden).toBe(true);
}

test("quiet footer and a single help button until warnings need attention", async () => {
  expect(find("#choose").textContent.trim()).toBe("폴더 열기");
  expect(find("#folder").hidden).toBe(true);
  expectIdleFooter();
  expect(count(".shortcuts, #placed")).toBe(0);
  expect(count("#refresh, #remove, .rg-header #help")).toBe(0);
  expect(count(".rg-window #help")).toBe(1);
  expect(count(".rg-window > footer > #help.corner-help")).toBe(1);
  expect(count(".rg-header #settings")).toBe(0);
  expect(find("#help").nextElementSibling).toBe(find("#settings"));
  expect(count('button[aria-label="설정"]')).toBe(1);
  expect(count(".rg-window > footer > #help + #settings.corner-help")).toBe(1);
  expect(find("#settings").textContent.trim()).toBe("");
  expect(find("#settings").getAttribute("aria-label")).toBe("설정");
  expect(find("#settings svg")).toBeTruthy();
  const help = find("#help-sheet");
  expect(help.open).toBe(false);
  // jsdom provides the dialog element, but no native modal behavior.
  help.showModal = vi.fn();
  find("#help").click();
  expect(help.showModal).toHaveBeenCalledOnce();
  delete help.showModal;
  await start({ ...data(), watching: false });
  expect(find("footer").hidden).toBe(false);
  expect(find("#status").textContent).toContain("자동 갱신");
  expect(find("#status").textContent).not.toContain("새로고침");
  ipc.mockImplementation(async (cmd, args) =>
    cmd === "refresh_folder" && args.force ? { ...data(), revision: 2 } : null,
  );
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6000);
  try {
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() =>
      expect(ipc).toHaveBeenCalledWith("refresh_folder", {
        project: "abc",
        revision: 1,
        force: true,
      }),
    );
    await vi.waitFor(expectIdleFooter);
  } finally {
    now.mockRestore();
  }
  await start();
  expectIdleFooter();
});

test("the header shows just the parent and folder and replaces both on a switch", async () => {
  await start({ ...data(), project: "path-a", folderParent: "examples", folder: "발전 설비 예시" });
  expect(find("#folder-path")?.textContent).toBe("examples\\발전 설비 예시");
  expect(find("#folder").textContent).toBe("발전 설비 예시");
  expect(find("#choose").title).toContain("examples\\발전 설비 예시");
  await start(null);
  expect(find("#folder-path").textContent).toBe("examples\\발전 설비 예시");
  await start({ ...data(), project: "path-b", folderParent: "다른 예시", folder: "발전 설비 예시" });
  expect(find("#folder-path").textContent).toBe("다른 예시\\발전 설비 예시");
  expect(find("#folder-path").title).toBe("다른 예시\\발전 설비 예시");
  await start({ ...data(), project: "path-c", folderParent: null });
  expect(find("#folder-path").textContent).toBe("발전 설비");
  expect(find("#choose").title).not.toContain("다른 예시");
});

test("switching folders keeps the current view until another folder opens", async () => {
  await start({ ...data(), project: "first" });
  const change = find("#choose");
  expect(change.textContent.trim()).toBe("폴더 변경");
  expect(change.parentElement).toBe(find("#folder-path").parentElement);
  expect(find("#folder-path").contains(find("#folder"))).toBe(true);
  expect(change.getAttribute("aria-label")).toBe("폴더 변경");
  expect(change.querySelector("span").classList.contains("rg-sr")).toBe(true);
  expect(change.querySelector("svg")).not.toBeNull();
  expect(change.title).toContain("발전 설비");
  expect(find("#folder").hidden).toBe(false);
  expect(find("#folder").textContent).toBe("발전 설비");
  find("[data-list=a]").click();
  find("[data-group=설비]").click();
  expect(find("#find")).toBeNull();
  const checkOriginal = () => {
    expect(find("#folder").textContent).toBe("발전 설비");
    expect(find("[data-group=설비]").ariaExpanded).toBe("false");
    expect(find(".rg-active").dataset.el).toBe("a");
    expect(count(".rg-vertex")).toBe(3);
  };

  await start(null);
  expect(ipc).toHaveBeenCalledWith("choose_folder", {});
  checkOriginal();

  ipc.mockImplementation(async (cmd) => {
    if (cmd === "choose_folder") throw new Error("접근 불가");
    return null;
  });
  change.click();
  await vi.waitFor(() => expect(change.disabled).toBe(false));
  expect(find("#status").textContent).toContain("접근 불가");
  checkOriginal();

  // A repeated node ID in a different project must not inherit selection or placement.
  await start({
    ...data(),
    project: "second",
    folder: "제작 실험",
    docs: [{ ...nodes[0], name: "광석" }],
    report: { state: "none", message: "결과 없음", checks: {}, issues: [] },
  });
  expect(change.textContent.trim()).toBe("폴더 변경");
  expect(find("#folder").textContent).toBe("제작 실험");
  expect(document.title).toBe("제작 실험 — Z3 Rulebook");
  expect(find("#rg-lib").textContent).toContain("광석");
  expect(find("[data-group=설비]").ariaExpanded).toBe("true");
  expect(count(".rg-vertex, .rg-mark, .rg-active")).toBe(0);
  expect(find("#summary").textContent).toBe("결과 없음");
  expectIdleFooter();
});

test("search, direct neighbours, one hub for a three-way rule, and navigation", async () => {
  await start();
  expect(count(".rg-vertex")).toBe(0);
  expect(count(".rg-lib-item .flag")).toBe(3);
  expect(count(".entry-name small")).toBe(2);
  const board = find("#rg-board"), field = find("#palette-query");
  board.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"f",ctrlKey:true}));
  field.value = "석유발";
  field.dispatchEvent(new Event("input"));
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(count("#palette-results [data-result]")).toBe(1);
  expect(count("#rg-lib .rg-lib-item")).toBe(4);
  field.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"Escape"}));
  find("[data-list=b]").click();
  expect(count(".rg-vertex")).toBe(3);
  expect(count(".rg-mark")).toBe(1);
  expect(count("[data-wire=c] path")).toBe(3);
  expect(count("#rg-wires circle")).toBe(0);
  find("[data-mark=c]").click();
  expect(find("[data-rule=c]").getAttribute("aria-pressed")).toBe("true");
  expect(find("#rg-inspect script")).toBeNull();
  find("[data-open=c]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", { project: "abc", id: "c" });
  find("#rg-board").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Delete", bubbles: true }),
  );
  expect(count(".rg-vertex")).toBe(2);
  expect(count("[data-wire=c] path")).toBe(2);
  expect(count("#rg-wires circle")).toBe(0);
  expect(find("[data-mark=c]").textContent).toContain("+1");
  expect(find("#summary").textContent).toBe("문제 1건");
  expectIdleFooter();
});

test("refresh removes stale highlights, retains selection, and never remaps a deleted ID", async () => {
  const initial = data();
  initial.project = "other";
  await start(initial);
  find("[data-list=a]").click();
  expect(count(".rg-active")).toBe(1);
  expect(find("[data-rule=f] .badge").textContent).toBe("관련 근거");
  const fresh = data();
  fresh.project = "other";
  fresh.revision = 2;
  fresh.docs = fresh.docs.filter((d) => d.id !== "b");
  fresh.report = {
    state: "stale",
    message: "재검증 필요",
    checks: {},
    issues: [],
  };
  ipc.mockImplementation(async (cmd) =>
    cmd === "refresh_folder" ? fresh : null,
  );
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() =>
    expect(find("#summary").textContent).toBe("재검증 필요"),
  );
  expect(ipc).toHaveBeenCalledWith("refresh_folder", {
    project: "other",
    revision: 1,
    force: false,
  });
  expect(count(".rg-mark.rg-err")).toBe(0);
  expect(find("[data-el=b]").textContent).toContain("삭제됨");
  expect(find("[data-el=a]").classList.contains("rg-active")).toBe(true);
  expect(count(".flag")).toBe(0);
});

test("untrusted text stays inert, conflicting nodes are visible but cannot be selected", async () => {
  const folder = data();
  folder.project = "new";
  folder.docs[0] = { ...nodes[0], name: '<svg onload="x">', conflict: true };
  folder.docs[1] = { ...nodes[1], category: "<script>not html</script>" };
  folder.warnings = ["ID 충돌"];
  await start(folder);
  expect(find("[data-list=a]").disabled).toBe(true);
  expect(find("#rg-lib").textContent).toContain("<svg");
  expect(find("#rg-lib [onload],#rg-lib script")).toBeNull();
  expect(find("#warnings").hidden).toBe(false);
  expect(find("footer").hidden).toBe(false);
  find("[data-list=d]").dispatchEvent(
    new MouseEvent("click", { bubbles: true, altKey: true }),
  );
  expect(count(".rg-vertex")).toBe(1);
});

test("new cards occupy empty space and never displace previous nodes", () => {
  const positions = [];
  for (let i = 0; i < 36; i++) {
    const next = locate({ x: 0, y: 0 }, positions);
    expect(vacant(next, positions)).toBe(true);
    positions.push(next);
  }
  expect(positions[0]).toEqual({ x: 0, y: 0 });
  expect(vacant({ x: 1, y: -2 }, positions)).toBe(false);
});

// WORKSPACE.WHEEL keeps its original CI selector. F08-007 routes the Ctrl
// gesture through the app and leaves plain wheel zoom inside the canvas.
test("wheel zoom belongs to the canvas, with or without Ctrl", async () => {
  await start({ ...data(), project: "zoom" });
  const board = find("#rg-board");
  const ratio = () => find(".rg-ratio").textContent;
  const wheel = (el, dy, ctrlKey = false) => {
    const ev = new WheelEvent("wheel", {
      clientX: 240,
      clientY: 190,
      deltaY: dy,
      ctrlKey,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  expect(ratio()).toBe("100%");
  expect(wheel(board, -120)).toBe(true);
  expect(ratio()).toBe("110%");
  expect(wheel(find("#rg-inspect"), 120)).toBe(false);
  expect(wheel(find("#rg-lib"), 120)).toBe(false);
  expect(wheel(board, 0)).toBe(false);
  expect(ratio()).toBe("110%");
  expect(ipc.mock.calls.some(([cmd]) => cmd === "set_app_zoom")).toBe(false);
  expect(wheel(board, 120, true)).toBe(true);
  expect(ratio()).toBe("110%");
  expect(wheel(find("#rg-inspect"), -120, true)).toBe(true);
  expect(wheel(find("#rg-lib"), -120, true)).toBe(true);
  expect(wheel(board, 120, true)).toBe(true);
  expect(wheel(board, 0, true)).toBe(false);
  const {waitForZoom}=await import("../../src/app-zoom.js");
  await waitForZoom();
  expect(ipc.mock.calls.filter(([cmd])=>cmd==="set_app_zoom").map(([,args])=>args.percent))
    .toEqual([90,100,110,100]);
  expect(ratio()).toBe("110%");
  expect(wheel(board,120)).toBe(true);
  expect(ratio()).toBe("100%");
});

test("the node's own prose and linked definition have separate document targets", async () => {
  const folder = { ...data(), project: "node" };
  folder.docs[0] = {
    ...nodes[0],
    notes:["guide"],
    intro: {
      definition: "기본 정의",
      description: "설명",
      excerpt: "<img onerror=oops> 본문",
    },
  };
  await start(folder);
  find("[data-list=a]").click();
  const view = find("#rg-inspect");
  expect(view.textContent).not.toContain("추가 세부 문서 1개");
  expect(view.textContent).toContain("기본 정의");
  expect(view.textContent).toContain("설명");
  expect(view.textContent).toContain("<img onerror=oops> 본문");
  expect(view.querySelector("img")).toBeNull();
  expect(view.querySelector("[data-rule=f]").textContent).toContain("터빈이다");
  find("[data-node-open=a]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "node",
    id: "a",
    node: true,
  });
  find("[data-open=f]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", {
    project: "node",
    id: "f",
  });
});
