import { $ } from "./common.js";
import { invoke } from "./project.js";
import { bindTravel } from "./navigation.js";

// Document IDs, not fragment targets or scroll actions, form the two stacks.
export function installReaderNavigation({ current, display, status }) {
  const back = [],
    forward = [];
  let changing = false,
    channel,
    project;
  let generation = 0;
  const body = $("#body");
  const remember = () => ({
    id: current().doc.id,
    name: current().doc.name,
    top: body.scrollTop,
    reading: body.querySelector(".reading")?.scrollTop ?? 0,
    facts: body.querySelector(".facts")?.scrollTop ?? 0,
  });
  function controls() {
    for (const [id, stack, title] of [
      ["back", back, "이전 문서"],
      ["forward", forward, "다음 문서"],
    ]) {
      const button = $("#article-" + id);
      button.disabled = changing || !stack.length;
      button.title = title + (stack.length ? " · " + stack.at(-1).name : "");
    }
  }
  function visit(doc) {
    channel?.postMessage({ type: "visit", id: doc.id });
  }
  function bind(data) {
    if (project === data.project) return;
    channel?.close();
    project = data.project;
    back.length = forward.length = 0;
    if (typeof BroadcastChannel !== "undefined")
      channel = new BroadcastChannel("rulegraph.visits." + project);
    controls();
    const label = window.__TAURI__.window.getCurrentWindow().label;
    const key = "rulegraph.reader." + project + "." + label;
    if (!sessionStorage.getItem(key)) {
      visit(data.doc);
      sessionStorage.setItem(key, "1");
    }
  }
  async function navigate(id, dir) {
    if (changing || !current() || !id || id === current().doc.id) return;
    const previous = remember();
    changing = true;
    generation++;
    controls();
    try {
      const data = await invoke("navigate_article", { project, from: previous.id, id });
      if (data?.project !== project || data.doc.id !== id) throw Error("문서가 변경되었습니다.");
      const position = dir === "back" ? back.pop() : dir === "forward" ? forward.pop() : null;
      if (dir === "back") forward.push(previous);
      else {
        back.push(previous);
        if (!dir) forward.length = 0;
      }
      display(data, position || {});
      if (!dir) visit(data.doc);
      body.querySelector(".reading")?.focus({ preventScroll: true });
    } catch (err) {
      status.textContent = "이동할 수 없습니다. " + String(err);
      status.title = status.textContent;
    } finally {
      changing = false;
      controls();
    }
  }
  const stack = (dir) => (dir === "back" ? back : forward);
  bindTravel(
    "article",
    (dir) => !changing && !!stack(dir).length,
    (dir) => navigate(stack(dir).at(-1)?.id, dir),
  );
  body.addEventListener(
    "click",
    (ev) => {
      const link = ev.target.closest("a[data-doc-link]");
      if (!link) return;
      ev.preventDefault();
      void navigate(link.dataset.docLink);
    },
    true,
  );
  body.addEventListener("auxclick", (ev) => {
    if (ev.target.closest("a[data-doc-link]")) ev.preventDefault();
  });
  $("#article-return").onclick = async () => {
    try {
      await invoke("return_to_origin");
    } catch (err) {
      status.textContent = String(err);
    }
  };
  window.addEventListener("pagehide", () => channel?.close(), { once: true });
  return { bind, pending: () => changing, generation: () => generation };
}
