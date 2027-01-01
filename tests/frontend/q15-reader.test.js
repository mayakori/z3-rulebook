import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("article.html", "reader-q15");
const make = (id, kind = "note") => ({
  id,
  kind,
  name: id,
  file: id + ".md",
  text: "출력",
  nodes: [],
  notes: [],
});
const detail = (id, kind) => ({
  project: "abc",
  revision: 3,
  contentVersion: "r1",
  appZoom: 200,
  keybindings: [],
  doc: make(id, kind),
  nodes: [make("t", "node")],
  related: [],
  extras:
    id === "c"
      ? [
          {
            id: "sim",
            title: "강화",
            file: "sim.md",
            contentVersion: "sim-version",body:"공통 설명",bodyStart:8,
            runs: [{ line: 8, column: 1, text: "공통 설명" }],
            html: "<p>공통 설명</p>",
          },
        ]
      : [],
  runs:[{line:7,column:1,text:"설명 "}],
  body:"설명 [링크](other.md) [강화](sim.md)",bodyStart:7,
  documents:[make("t","node"),make("other"),make("sim")],
  html: '<p>설명 <a data-doc-link="other" href="#document">링크</a></p>',
  report: { issues: [], checks: {}, state: "none" },
});
test("Q15 readers follow document links in place and preserve position and the forward path on failure", async () => {
  let fail = false;
  const sent = [];
  let pins;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      constructor(name) {
        if (name.startsWith("rulegraph.favorites.")) pins = this;
      }
      postMessage(m) {
        sent.push(m);
      }
      close() {}
    },
  );
  vi.stubGlobal("__RULEGRAPH_CAPTION__", "상세");
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [Q15]");
  const compact = new EventTarget();
  compact.matches = false;
  vi.stubGlobal("matchMedia", () => compact);
  const zoom = Promise.withResolvers();
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd === "dev_zoom") return 200;
    if (cmd === "set_app_zoom") return zoom.promise;
    if (cmd === "read_article") return args.revision ? null : detail("c", "relation");
    if (cmd === "navigate_article") {
      if (fail) throw Error("연결 끊김");
      return args.id === "c" ? { ...detail("c", "relation"), revision: 4 } : detail(args.id);
    }
    return null;
  });
  await import("../../src/article.js");
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 200 }));
  expect(find(".reading")).toBeNull();
  zoom.resolve();
  await vi.waitFor(() => expect(find(".reading")).toBeTruthy());
  const status = find("#article-state");
  expect(find("footer #article-state")).toBe(status);
  compact.matches = true;
  compact.dispatchEvent(new Event("change"));
  expect(find("footer #article-state")).toBe(status);
  expect(status.textContent).toBe("c.md");
  const shown = async (id) => {
    await vi.waitFor(() => expect(find("#document-title").textContent).toBe(id));
    expect(find("#document-title").title).toBe(id);
  };
  const back = () => find("#article-back").click();
  const forward = () => find("#article-forward").click();
  expect(find("#article-back")?.disabled).toBe(true);
  const sync = (revision, keys = []) =>
    pins.onmessage({ data: { type: "state", revision, keys, readOnly: false } });
  const pin = () => document.body.dispatchEvent(new KeyboardEvent("keydown", {
    key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true,
  }));
  sync(2);
  expect(find("#article-star").disabled).toBe(true);
  expect(pin()).toBe(true);
  sync(3);
  expect(find("#article-star").hidden).toBe(true);
  expect(pin()).toBe(false);
  expect(sent.at(-1)).toMatchObject({ type: "toggle", sourceVersion: "r1", originVersion: "r1" });
  const acknowledge=()=>pins.onmessage({data:{type:"record",label:"reader-q15",token:crypto.randomUUID(),command:"고정 추가"}});
  acknowledge();
  find("#document-tabs [data-id=sim]").click();
  const extra = find(".markdown-host p [data-row]");
  document.getSelection().collapse(extra.firstChild, 1);
  extra.click();
  expect(find("#position-star").hidden).toBe(true);
  expect(pin()).toBe(false);
  expect(sent.at(-1)).toMatchObject({
    type: "toggle",
    sourceVersion: "sim-version",
    originVersion: "r1",
    item: { id: "sim", origin: "c", kind: "position" },
  });
  acknowledge();
  document.getSelection().removeAllRanges();
  back();
  expect(find("#document-tabs [aria-selected=true]").dataset.id).toBe("c");
  find("#rg-workbench").scrollTop = 44;
  find(".reading").scrollTop = 76;
  find(".facts").scrollTop = 12;
  // The last page is shorter while the favorite tools are hidden. Like a
  // real scroll container, clamp the offset at the time of assignment.
  let top = 144;
  Object.defineProperty(find("#body"), "scrollTop", {
    configurable: true,
    get: () => top,
    set: value => { top = Math.min(value, find("#pin-tools").hidden ? 110 : 144); },
  });
  const range = document.createRange();
  document.getSelection().removeAllRanges();
  range.selectNodeContents(find(".markdown-host p [data-row]").firstChild);
  document.getSelection().addRange(range);
  expect(document.getSelection().toString()).toBe("설명 ");
  find("[data-doc-link=sim]").click();
  await shown("sim");
  expect(find("footer #article-state")).toBe(status);
  expect(status.textContent).toBe("sim.md");
  compact.matches = false;
  compact.dispatchEvent(new Event("change"));
  expect(find("footer #article-state")).toBe(status);
  expect(find("#article-star").disabled).toBe(true);
  sync(3, [JSON.stringify(["note", "sim", null, null])]);
  expect(find("#article-star").disabled).toBe(false);
  expect(find(".reading").scrollTop).toBe(0);
  expect(find(".titlebar #document-title").textContent).toBe("sim");
  expect(document.title).toBe("sim — Z3 Rulebook [Q15]");
  expect(find("#rg-workbench").scrollTop).toBe(0);
  find("[data-doc-link=other]").click();
  await shown("other");
  back();
  await shown("sim");
  back();
  await shown("c");
  expect(find(".titlebar #document-title").textContent).toBe("c");
  expect(document.title).toBe("c — Z3 Rulebook [Q15]");
  expect(find("#rg-workbench").scrollTop).toBe(44);
  expect(find(".reading").scrollTop).toBe(76);
  expect(find(".facts").scrollTop).toBe(12);
  expect(find("#body").scrollTop).toBe(144);
  delete find("#body").scrollTop;
  sync(3);
  expect(find("#article-star").disabled).toBe(true);
  sync(4, [JSON.stringify(["relation", "c", null, null])]);
  expect(find("#article-star").disabled).toBe(false);
  expect(document.getSelection().toString()).toBe("설명 ");
  expect(pin()).toBe(true);
  fail = true;
  find("[data-doc-link=sim]").click();
  await vi.waitFor(() => expect(find("#article-state").textContent).toContain("연결 끊김"));
  expect(find("#article-forward").disabled).toBe(false);
  fail = false;
  forward();
  await shown("sim");
  back();
  await shown("c");
  find("[data-doc-link=other]").click();
  await shown("other");
  expect(find("#article-forward").disabled).toBe(true);
  expect(ipc.mock.calls.some(([c]) => c === "open_article")).toBe(false);
  back();
  await shown("c");
  const button = find(".markdown-host [data-doc-link=sim]");
  button.focus();
  ipc.mockResolvedValueOnce("reader-child");
  button.dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  await vi.waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("open_article", { id: "sim", project: "abc" }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const replacement = button.cloneNode(true);
  button.replaceWith(replacement);
  find("#article-back").focus();
  window.dispatchEvent(new CustomEvent("rulegraph-return", { detail: "reader-child" }));
  expect(document.activeElement).toBe(replacement);
  expect(find("#article-return")).toBeNull();
  ipc.mockRejectedValueOnce(Error("열 수 없는 창"));
  replacement.dispatchEvent(new MouseEvent("click",{bubbles:true,ctrlKey:true}));
  await vi.waitFor(() => expect(find("#article-state").textContent).toContain("열 수 없는 창"));
  expect(find("#article-state").title).toBe(find("#article-state").textContent);
});
