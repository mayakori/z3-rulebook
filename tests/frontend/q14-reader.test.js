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
        body:"[이미지 열기 불가] 사진\n\n전력 비교",bodyStart:10,contentVersion:"guide-v1",
        title: "출력 계산",
        file: "guide.md",
        html: "<p>[이미지 열기 불가] 사진</p><p>전력 비교</p>",
        runs: [{ line: 12, column: 1, text: "전력 비교" }],
      },
    ],
    body:"기존 **증기터빈**",bodyStart:8,contentVersion:"q14-v1",
    runs: [
      { line: 8, column: 1, text: "기존 " },
      { line: 8, column: 6, text: "증기터빈" },
    ],
    report: { issues: [], checks: {}, state: "none" },
  };
  ipc.mockImplementation(async (cmd) => (cmd === "read_article" ? data : null));
  await import("../../src/article.js");
  await vi.waitFor(() => expect(find(".markdown-host strong")).toBeTruthy());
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
  const text = find(".markdown-host strong [data-row]").firstChild;
  document.getSelection().collapse(text, 1);
  find(".markdown-host strong").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(find("#position-state").textContent).not.toContain("Esc로 위치 선택 해제");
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
  find("[role=tab][data-id=guide]").click();
  const extra = find(".markdown-host p:last-child [data-row]");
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
  const restored = sent.at(-1).item;
  find("[role=tab][data-id=r]").click();
  state(1, [JSON.stringify(["position", "r", 8, 7])]);
  find("#body").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(ipc).toHaveBeenCalledWith("caption_action", { action:"close" });
  // The mocked native close leaves this test window mounted.
  find(".reading").click();
  expect(find(".saved-position")).toBeTruthy();
  const reveal = vi.fn();
  find(".favorite-caret").scrollIntoView = reveal;
  channel.onmessage({ data: { type: "locate", item: restored } });
  expect(find("[role=tab][aria-selected=true]").dataset.id).toBe("guide");
  expect(document.activeElement).toBe(find(".markdown-host"));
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
  // The reader now closes on Escape. Clear the passive text target in
  // the reading margin before toggling the whole document instead.
  find(".reading").click();
  expect(find("#position-state").textContent).toContain("문서 전체 고정");
  send();
  expect(sent.at(-1)).toMatchObject({ type: "toggle", item: { id: "r", kind: "relation" } });
  acknowledge();
  state(1, [JSON.stringify(["relation", "r", null, null])]);
  send();
  expect(sent.at(-1)).toMatchObject({ type: "unpin", pinRevision: "session-42", item: { id: "r" } });
});
