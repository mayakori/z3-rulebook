import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html", "reader-f05");

test("F05 reader uses its own context and the same command for link and key", async () => {
  const bindings = [
    { command: "app.zoomIn", key: "F7", when: "detailView && !rulesView" },
    { command: "document.open", key: "F4" },
    { command: "node.hide", key: "F7" },
  ];
  ipc.mockImplementation(async (cmd) => cmd === "read_article" ? {
    project: "power", revision: 1, keybindings: bindings,
    doc: { id: "c", name: "출력 상한", file: "c.md", nodes: ["t"], text: "상한" },
    nodes: [{ id: "t", name: "증기터빈" }], related: [], html: "", extras: [],
    report: { state: "none", message: "없음", checks: {}, issues: [] },
  } : null);
  await import("../../src/article.js");
  await vi.waitFor(() => expect(find("[data-doc-link=t]")).toBeTruthy());
  const key = (key, opts = {}) => document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }),
  );
  expect(key("Delete")).toBe(true);
  expect(key("F4")).toBe(true);
  expect(key("=", { ctrlKey: true })).toBe(true);
  expect(key("F7")).toBe(false);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 110 }));
  find(".proof-details").open=true;
  const link = find("[data-doc-link=t]");
  const open=()=>link.dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  open();
  link.focus();
  expect(key("F4")).toBe(false);
  key("F4", { repeat: true });
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "open_article")).toEqual([
    ["open_article", { project: "power", id: "t", node: true }],
    ["open_article", { project: "power", id: "t", node: true }],
  ]);
  const { shortcuts } = await import("../../src/common.js");
  expect(shortcuts.commands.get("node.hide")).toBeUndefined();
  expect(shortcuts.commands.get("folder.open")).toBeUndefined();
  ipc.mockRejectedValueOnce(Error("연결할 수 없는 문서"));
  open();
  await vi.waitFor(() => expect(find("#article-state").title).toContain("연결할 수 없는 문서"));
  expect(find("#article-state").textContent).toBe(find("#article-state").title);
});
