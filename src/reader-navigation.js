import { $, root } from "./common.js";
import { invoke } from "./project.js";
import { bindTravel } from "./navigation.js";

// The framed reader scrolls below the fixed caption at narrow widths.
export function readerScrollHost() {
  return document.documentElement.classList.contains("rg-framed") ? root : document.scrollingElement;
}

// Document IDs, not fragment targets or scroll actions, form the two stacks.
export function installReaderNavigation({ current, display, status, blocked = () => false }) {
  const back = [],
    forward = [];
  let changing = false,
    channel,
    project;
  let generation = 0;
  const body = $("#body");
  // Keep DOM paths only for an unchanged document. No excerpt or selection
  // is persisted, sent to another window or used to match a changed text.
  function selection() {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return null;
    const start = sel.anchorNode;
    const article = (start?.nodeType === Node.ELEMENT_NODE ? start : start?.parentElement)?.closest(".markdown");
    if (!article || !body.contains(article) || !article.contains(sel.focusNode)) return null;
    function path(node) {
      const indices = [];
      while (node !== article) {
        indices.push(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
        node = node.parentNode;
      }
      return indices.reverse();
    }
    const articleIndex = Array.from(body.querySelectorAll(".markdown")).indexOf(article);
    return {
      articleIndex,
      version: versionOf(articleIndex),
      start: path(sel.anchorNode),
      from: sel.anchorOffset,
      end: path(sel.focusNode),
      to: sel.focusOffset,
    };
  }
  function versionOf(i) {
    const data = current();
    const part = i ? data.extras[i-1] : data;
    return part && [part.id || data.doc.id, part.contentVersion ?? data.revision].join("/");
  }
  function restoreSelection(saved) {
    if (!saved || versionOf(saved.articleIndex) !== saved.version) return;
    const article=body.querySelectorAll(".markdown")[saved.articleIndex];
    const find = (path) => path.reduce((n, i) => n?.childNodes[i], article);
    const a = find(saved.start),
      b = find(saved.end);
    const length = (node) => (node?.nodeType === Node.TEXT_NODE ? node.length : node?.childNodes.length);
    if (a && b && saved.from <= length(a) && saved.to <= length(b))
      document.getSelection()?.setBaseAndExtent(a, saved.from, b, saved.to);
  }
  const remember = () => ({
    selection: selection(),
    id: current().doc.id,
    name: current().doc.name,
    top: body.scrollTop,
    windowTop: readerScrollHost()?.scrollTop ?? 0,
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
    if (changing || blocked() || !current() || !id || id === current().doc.id) return;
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
      restoreSelection(position?.selection);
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
    (dir) => !changing && !blocked() && !!stack(dir).length,
    (dir) => navigate(stack(dir).at(-1)?.id, dir),
  );
  body.addEventListener(
    "click",
    (ev) => {
      const link = ev.target.closest("a[data-doc-link]");
      if (!link) return;
      ev.preventDefault();
      ev.stopPropagation();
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
      status.title = status.textContent = String(err);
    }
  };
  // Use the original button while it is live. After a refresh, match its
  // document ID and button type only if the parent still displays that page.
  const children = new Map();
  function opener() {
    const button = document.activeElement?.closest("[data-open],[data-node-open]");
    if (!button || !current()) return;
    const key = button.hasAttribute("data-node-open") ? "data-node-open" : "data-open";
    const entry = { page: current().doc.id, key, id: button.getAttribute(key), target: new WeakRef(button) };
    return label => { if (label) children.set(label, entry); };
  }
  window.addEventListener("rulegraph-return", ev => {
    const entry = children.get(ev.detail);
    if (!entry || changing || current()?.doc.id !== entry.page) return;
    const original = entry.target.deref();
    const button = original?.isConnected ? original :
      Array.from(body.querySelectorAll("[" + entry.key + "]")).find(b => b.getAttribute(entry.key) === entry.id);
    button?.focus({preventScroll: true});
  });
  window.addEventListener("rulegraph-released", ev => children.delete(ev.detail));
  window.addEventListener("pagehide", () => channel?.close(), { once: true });
  return { bind, opener, pending: () => changing, generation: () => generation };
}
