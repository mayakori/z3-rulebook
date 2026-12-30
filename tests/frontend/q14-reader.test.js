import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html", "reader-q14");
test("Q14 reader separates the title from a text position and never toggles during composition", async () => {
  const sent = [];
  let channel;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      constructor() {
        channel = this;
      }
      postMessage(m) {
        sent.push(m);
      }
      close() {}
    },
  );
  const data = {
    project: "project-q14",
    revision: 1,
    keybindings: [],
    appZoom: 200,
    doc: { id: "r", kind: "relation", nodes: [], name: "출력 상한", file: "r.md", text: "조건" },
    nodes: [],
    related: [],
    extras: [
      {
        id: "guide",
        title: "출력 계산",
        file: "guide.md",
        html: "<p>[이미지 열기 불가] 사진</p><p>전력 비교</p>",
        runs: [{ line: 12, column: 1, text: "전력 비교" }],
      },
    ],
    html: "<p>기존 <strong>증기터빈</strong></p>",
    runs: [
      { line: 8, column: 1, text: "기존 " },
      { line: 8, column: 6, text: "증기터빈" },
    ],
    report: { issues: [], checks: {}, state: "none" },
  };
  ipc.mockImplementation(async (cmd) => (cmd === "read_article" ? data : null));
  await import("../../src/article.js");
  await vi.waitFor(() => expect(find(".markdown strong")).toBeTruthy());
  expect(sent.at(-1)).toMatchObject({ type: "ready", label: "reader-q14", revision: 1 });
  expect(find("#article-star").disabled).toBe(true);
  const state = (revision, keys = [], readOnly = false) =>
    channel.onmessage({ data: { type: "state", revision, keys, readOnly, pinRevision: "session-42" } });
  state(0);
  find("#article-star").click();
  expect(sent.some((m) => m.type === "toggle")).toBe(false);
  state(1);
  expect(find("#article-star").hidden).toBe(true);
  find("#article-star").click();
  expect(sent.some((m) => m.type === "toggle")).toBe(false);
  const acknowledge = () => channel.onmessage({data:{type:"record", label:"reader-q14",token:crypto.randomUUID(),command:"고정 추가"}});
  const send = (opts = {}) =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "d",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...opts,
      }),
    );
  send();
  expect(sent.at(-1).item).toMatchObject({ id: "r", kind: "relation" });
  acknowledge();
  const text = find(".markdown strong").firstChild;
  document.getSelection().collapse(text, 1);
  find(".markdown strong").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(find("#position-star").hidden).toBe(true);
  send();
  expect(sent.at(-1).item).toMatchObject({
    kind: "position",
    origin: "r",
    id: "r",
    point: { line: 8, column: 7 },
  });
  const count = sent.length;
  send({ isComposing: true });
  send({ repeat: true });
  expect(sent).toHaveLength(count);
  acknowledge();
  const extra = find(".extra .markdown p:last-child");
  document.getSelection().collapse(extra.firstChild, 2);
  extra.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  send();
  expect(sent.at(-1).item).toMatchObject({
    kind: "position",
    id: "guide",
    origin: "r",
    point: { line: 12, column: 3 },
  });
  acknowledge();
  state(1, [JSON.stringify(["position", "r", 8, 7])]);
  expect(find(".saved-position")).toBeTruthy();
  const reveal = vi.fn();
  find(".favorite-caret").scrollIntoView = reveal;
  const restored = sent.at(-1).item;
  channel.onmessage({ data: { type: "locate", item: restored } });
  await vi.waitFor(() => expect(reveal.mock.calls.length).toBeGreaterThan(1));
  expect(sent.at(-1)).toMatchObject({ type: "located", point: restored.point, lost: false });
  state(1, [], true);
  expect(find("#position-star").disabled).toBe(true);
  expect(find("#position-state").textContent).toContain("읽기 전용");
  const last = sent.length;
  send();
  expect(sent).toHaveLength(last);
  state(1);
  expect(find("#position-star").disabled).toBe(true);
  find("#position-star").click();
  expect(sent).toHaveLength(last);
  send();
  expect(sent.at(-1)).toMatchObject({ type: "toggle", item: restored, revision: 1 });
  acknowledge();
  state(1, [JSON.stringify(["position", "guide", 12, 3])]);
  expect(find("#position-star").hidden).toBe(false);
  send();
  expect(sent.at(-1)).toMatchObject({ type: "unpin", item: restored, pinRevision: "session-42" });
  acknowledge();
  state(1, [JSON.stringify(["position", "guide", 12, 3])]);
  find("#position-star").click();
  expect(sent.at(-1)).toMatchObject({ type: "unpin", item: restored, pinRevision: "session-42" });
  acknowledge();
  find("#body").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  send();
  expect(sent.at(-1)).toMatchObject({ type: "toggle", item: { id: "r", kind: "relation" } });
  acknowledge();
  state(1, [JSON.stringify(["relation", "r", null, null])]);
  send();
  expect(sent.at(-1)).toMatchObject({ type: "unpin", pinRevision: "session-42", item: { id: "r" } });
});
