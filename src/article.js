import { $, root, ic, e, shortcuts } from "./common.js";
import {
  invoke,
  articleTarget,
  registerArticleCommand,
  art,
  badge,
  evidence,
  problem,
} from "./project.js";
import { solverReport } from "./verification.js";
import { bindFolderZoom, waitForZoom } from "./app-zoom.js";
import { readerAppearance } from "./appearance.js";
import { installControl } from "./control.js";
import { installFavoriteReader } from "./favorite-reader.js";
import { installReaderNavigation, readerScrollHost } from "./reader-navigation.js";
import { installReaderHistory } from "./reader-history.js";
import { installPalette } from "./palette.js";

let project = "",
  revision = 0,
  busy = false;
const body = $("#body"),
  status = $("#article-state");
const header = status.parentElement;
const compact = window.matchMedia?.("(max-width: 280px)");
function placeStatus() {
  // Keep one live status node when navigation replaces the document.
  const target = (compact?.matches && body.querySelector(".facts")) || header;
  if (status.parentElement !== target) target.append(status);
}
compact?.addEventListener("change", placeStatus);

const link = (id,name) => '<a href="#document" data-doc-link="'+e(id)+'">'+e(name)+'</a>';

function nodeFacts({ doc, related, report }) {
  const { definition } = doc.intro || {};
  const linked = (kind, title) => {
    const rows = related.filter((r) => r.kind === kind);
    if (!rows.length) return "";
    return (
      "<h2>" +
      ic("page") +
      title +
      '<span class="rg-tally">' +
      rows.length +
      "</span></h2>" +
      rows
        .map(
          (r) =>
            '<div class="claim-link">'+link(r.id,r.name)+'<button class="rg-issue node-claim" title="새 창에서 열기" data-open="' +
            e(r.id) +
            '">' +
            ic("page") +
            badge(evidence(report, r.id)) +
            '<span class="rg-comparison">' +
            e(r.text) +
            "</span>" +
            ic("pop") +
            "</button></div>",
        )
        .join("")
    );
  };
  return (
    "<h2>" +
    ic("layers") +
    ' 노드 정보</h2><section class="line">' +
    '<div class="value">' +
    art(doc) +
    "<span>" +
    e(doc.category || "미분류") +
    "</span><b>" +
    e(doc.value) +
    "</b></div>" +
    (definition ? '<p class="original">' + e(definition) + "</p>" : "") +
    "</section>" +
    linked("definition", "정의 명제") +
    linked("relation", "관련 명제")
  );
}

function claimFacts({ doc, nodes, report, related }) {
  const ev = evidence(report, doc.id);
  const links = related
    .map(
      (r) =>
        '<button class="jump" data-open="' +
        e(r.id) +
        '">' +
        ic("pop") +
        e(r.name) +
        "</button>",
    )
    .join("");
  const jumpList = links
    ? '<section class="line"><b>함께 볼 명제</b>' + links + "</section>"
    : "";
  const problems = ev.target
    .map((issue) => '<section class="line">' + problem(issue) + "</section>")
    .join("");
  const refs = ev.related
    .map(
      (issue) =>
        '<section class="line"><strong>관련 근거로 연결됨</strong><p>' +
        e(issue.message) +
        "</p></section>",
    )
    .join("");
  const values = doc.nodes
    .map((key) => {
      const n = nodes.find((x) => x.id === key);
      return n
        ? '<div class="value node-link">'+art(n)+link(n.id,n.name)+'<b>'+e(n.value)+'</b><button data-node-open="' +
            e(n.id) +
            '" title="노드 정의와 설명 새 창에서 열기" aria-label="'+e(n.name)+' 새 창에서 열기">' +
            ic("pop") +
            "</button></div>"
        : '<p class="warn">참조 누락 · ' + e(key) + "</p>";
    })
    .join("");
  const result = report.z3
    ? solverReport(
        report,
        new Map([doc, ...related].map((d) => [d.id, d])),
        doc.id,
      )
    : problems +
      '<section class="line"><strong class="' +
      ev.tone +
      '">' +
      ev.label +
      "</strong><p>" +
      e(
        ev.check?.detail ||
          (ev.check ? "연결된 정리의 증명 확인" : report.message),
      ) +
      "</p></section>" +
      refs +
      jumpList;
  const documents=related.map(r=>link(r.id,r.name)).join(" · ");
  return (
    "<h2>" +
    ic("focus") +
    " 명제 원문</h2>" +
    '<section class="line"><p class="original">' +
    e(doc.text) +
    "</p>" +
    values + (documents?'<p class="related-links">함께 볼 명제 · '+documents+'</p>':"") +
    "</section>" +
    "<h2>" +
    ic("check") +
    " 외부 AI 결과</h2>" +
    result
  );
}

const bindAppearance = readerAppearance(shortcuts);
let current;
const editor=installReaderHistory({current:()=>current,display,navigating:()=>navigation.pending() || bindFavorites.requesting()});
const blocked=()=>editor.blocked() || bindFavorites.requesting();
const navigation=installReaderNavigation({current:()=>current, display, status, blocked});
const bindFavorites = installFavoriteReader(editor.history,()=>editor.blocked() || navigation.pending());
const palette=installPalette({
  reader:true, current:()=>({data:current}),
  blocked:()=>!revision || blocked() || navigation.pending() || !!$("dialog[open]"),
  notify:message=>{ status.textContent=status.title=message; },
});
function display(data, position) {
  if (current?.doc.id!==data.doc.id) palette.close();
  else palette.suspend();
  if(position)bindFavorites(null);
  current = data;
  bindFolderZoom(data.project, data.appZoom);
  const { doc, extras } = data;
  const node = doc.kind === "node";
  const oldScroll = position ? position.reading || 0 : body.querySelector(".reading")?.scrollTop || 0;
  const leftScroll = position ? position.facts || 0 : body.querySelector(".facts")?.scrollTop || 0;
  $("#document-title").innerHTML = ic(node ? "layers" : "page") + e(doc.name);
  $("#document-title").title = doc.name;
  document.title = doc.name + " — Rulegraph" + (window.__RULEGRAPH_DEV_SUFFIX__ || "");
  status.textContent = status.title = doc.file;
  const description =
    node && doc.intro?.description
      ? '<p class="node-description">' + e(doc.intro.description) + "</p>"
      : "";
  // Only HTML produced by the restricted Rust Markdown renderer is trusted.
  body.innerHTML =
    '<aside class="facts">' +
    (node ? nodeFacts(data) : doc.kind === "note" ? "<h2>추가 세부 문서</h2>" : claimFacts(data)) +
    '<section class="line source">' +
    (node ? "노드" : doc.kind === "note" ? "세부 문서" : "명제") +
    " ID · " +
    e(doc.id) +
    "</section></aside>" +
    '<div class="reading" tabindex="-1"><h2>' +
    ic("plan") +
    (node ? " 노드 설명" : " 세부 설명 · 설계 의도") +
    "</h2>" +
    '<article class="markdown">' +
    description +
    (data.html ||
      (description || extras.length
        ? ""
        : '<p class="muted">작성된 세부 설명이 없습니다.</p>')) +
    "</article>" +
    extras
      .map(
        (a) =>
          '<section class="extra"><h2>' +
          ic("page") +
          (a.id && a.file ? link(a.id,a.title)+'<button data-open="'+e(a.id)+'" title="새 창에서 열기" aria-label="'+e(a.title)+' 새 창에서 열기">'+ic("pop")+'</button>' : e(a.title)) +
          '</h2><article class="markdown">' +
          a.html +
          "</article></section>",
      )
      .join("") +
    "</div>";
  placeStatus();
  if (!bindAppearance(data) && (project !== data.project || Object.hasOwn(data, "keybindings")))
    shortcuts.applyKeybindings(data.keybindings);
  project = data.project;
  revision = data.revision;
  editor.bind(data);
  navigation.bind(data);
  palette.bind();
  palette.refresh();
  // Restore the final scroll range first, including the bottom pin toolbar.
  bindFavorites(data);
  body.querySelector(".reading").scrollTop = oldScroll;
  body.querySelector(".facts").scrollTop = leftScroll;
  if (position) {
    body.scrollTop = position.top || 0;
    // Keep the outer scroll position in addition to the paper's own offset.
    const host = readerScrollHost();
    if (host) host.scrollTop = position.windowTop || 0;
  }
}
async function reload() {
  if (busy || navigation.pending() || blocked()) return;
  const generation=navigation.generation();
  const epoch=editor.epoch();
  busy = true;
  try {
    const data = await invoke("read_article", { revision });
    if (data && !current) {
      // A first click on text or its bookmark must use the reader's final zoom.
      bindFolderZoom(data.project, data.appZoom);
      await waitForZoom();
    }
    if (data && generation===navigation.generation() && epoch===editor.epoch() && !blocked()) display(data);
  } catch (err) {
    if(generation!==navigation.generation() || epoch!==editor.epoch() || blocked())return;
    palette.close();
    $("#command-palette").hidden=true;
    bindFavorites(null);
    current = null;
    $("#body-edit").disabled=true;
    status.title = status.textContent = "원본 확인 불가";
    body.textContent = String(err);
    placeStatus();
    revision = 0;
  } finally {
    busy = false;
  }
}
shortcuts.setContext(() => ({
  detailView: true, rulesView: false, dataFolderOpen: !!project, busy:busy||navigation.pending(), hasSelection: false,
}));
registerArticleCommand({
  project: () => project,
  opener: navigation.opener,
  onError(message) { status.title = status.textContent = message; },
});
root.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-open],[data-node-open]");
  if (!btn) return;
  void shortcuts.commands.run("document.open", articleTarget(btn));
});
export async function readerControl({ command, args, project: target }) {
  if (editor.blocked()) throw Error("BUSY");
  if (!current || target !== project ||
      current.doc.id !== args.documentId || revision !== args.revision)
    throw Error("TARGET_CHANGED");
  if (command === "selection") {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1 ||
        !body.querySelector(".markdown").contains(selection.getRangeAt(0).commonAncestorContainer))
      throw Error("TARGET_CHANGED");
    return { documentId: current.doc.id, content: selection.toString() };
  }
  if (command !== "locate") throw Error("UNSUPPORTED_COMMAND");
  if (args.line) {
    const index = current.sourceBlocks.findIndex(([a,b]) => a <= args.bodyLine && args.bodyLine <= b);
    const blocks = body.querySelector(".markdown").querySelectorAll("p:not(.node-description), h1,h2,h3,h4,h5,h6,tr,pre");
    const block = blocks[index];
    if (!block || blocks.length !== current.sourceBlocks.length) throw Error("APPLY_UNCONFIRMED:source block mismatch");
    block.classList.add("cli-location");
    block.scrollIntoView({block:"center"});
    body.addEventListener("click", () => block.classList.remove("cli-location"), {once:true});
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (!block.isConnected || !block.classList.contains("cli-location")) throw Error("APPLY_UNCONFIRMED:highlight lost");
  }
  return { documentId: current.doc.id, line: args.line ?? null, highlighted: !!args.line };
}
reload().then(() => installControl(readerControl));
const interval = setInterval(reload, 1250);
window.addEventListener("focus", reload);
window.addEventListener("pagehide", () => clearInterval(interval), {
  once: true,
});
