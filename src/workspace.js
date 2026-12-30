import { $, $$, root, e, ic, shortcuts } from "./common.js";
import {
  invoke,
  articleTarget,
  registerArticleCommand,
  indexDocs,
  pickNode,
  art,
  evidence,
  badge,
  tint,
} from "./project.js";
import { createBoard } from "./board.js";
import { personalWriter, restoreSheet, snapshotSheet } from "./personal.js";
import { bindFolderZoom, waitForZoom, currentZoom, changeZoom, zoomSaveFailed } from "./app-zoom.js";
import { installControl } from "./control.js";
import { reportMenu } from "./verification.js";
import { installPanes } from "./panes.js";
import { issueDropdown } from "./issue-dropdown.js";
import { installShortcutSettings } from "./shortcut-settings.js";

const lib = $("#rg-lib"),
  side = $("#rg-inspect"),
  filter = $("#find"),
  panel = $("#review"),
  warnings = $("#warning-sheet"),
  dropdown = issueDropdown($("#issues"), panel, reportContent),
  layoutPanes = installPanes($("#work"), shortcuts.widgetBlocked);
export const shortcutSettings = installShortcutSettings(dropdown.close, message => {
  if (settingsError === message) return;
  settingsError = message;
  updateSaveStatus();
});
let catalog,
  index,
  problems,
  problemNodes,
  busy = false,
  queuedChoose = false,
  nextScan = 0,
  stale = false;
const initial = () => ({
  placed: new Set(),
  hidden: new Set(),
  missing: new Map(),
  selected: null,
  mark: null,
  folded: new Set(),
});
let state = initial();
let inspectedId = null;
let writer, sheet, storageNotice = "", settingsError = "", storageFailed = false;
function updateSaveStatus() {
  $("#retry-save").hidden = !(storageFailed || settingsError);
  if (!storageFailed && !zoomSaveFailed) $("#discard-exit").hidden = true;
  if (catalog && !stale) normalNotice();
  else notice();
}
function notice(message) {
  const text = [storageNotice, settingsError, message].filter(Boolean).join(" · ");
  $("#status").textContent = $("#status").title = text;
  $("footer").hidden = !text && $("#warnings").hidden;
}
function normalNotice() {
  if (stale) return;
  notice(
    catalog.watching
      ? ""
      : "파일 감시를 사용할 수 없어 주기적으로 자동 갱신합니다.",
  );
}
const graph = createBoard({
  changed: remember,
  select,
  highlight,
  clearSelection() {
    state.selected = null;
    state.mark = null;
    draw();
  },
});

const { commands } = shortcuts;
shortcuts.setContext((target) => ({
  rulesView: !!catalog && !stale,
  detailView: false,
  dataFolderOpen: !!catalog && !stale,
  hasSelection: !!state.selected,
  boardFocused: !!target?.closest?.("#rg-board"),
  menuOpen: !panel.hidden,
  // The native folder dialog is outside the WebView. Its entire transaction
  // owns the input until the new writer is installed or the user cancels.
  dialogOpen: $("#choose").disabled,
  busy,
}));
commands.register({
  id: "node.hide",
  title: "선택한 노드를 화면에서 숨기기",
  enabled: (ctx) => ctx.rulesView && ctx.boardFocused && ctx.hasSelection &&
    !ctx.inputFocused && !ctx.menuOpen && !graph.dragging(),
  run: remove,
});
registerArticleCommand({
  project: () => !stale && catalog?.project,
  selection: () => {
    if (state.mark) return { id: state.mark };
    if (state.selected && index.byId.has(state.selected))
      return { id: state.selected, node: true };
  },
  beforeOpen() {
    if (!panel.hidden) dropdown.close(true);
  },
  onError(message) { notice("상세 창을 열지 못했습니다. " + message); },
});

function library() {
  const q = filter.value.trim().replace(/\s/g, "").toLocaleLowerCase();
  const groups = new Map();
  let count = 0;
  for (const doc of index.nodes) {
    if (q && !doc.name.replace(/\s/g, "").toLocaleLowerCase().includes(q))
      continue;
    const section = doc.category || "미분류";
    if (!groups.has(section)) groups.set(section, []);
    groups.get(section).push(doc);
    count++;
  }
  $("#count").textContent = q ? count + " / " + index.nodes.length : count;
  const list = [...groups.entries()].sort((a, b) =>
    a[0].localeCompare(b[0], "ko"),
  );
  lib.innerHTML =
    list
      .map(([section, docs]) => {
        const closed = !q && state.folded.has(section);
        const rows = closed
          ? ""
          : docs
              .sort((a, b) => a.name.localeCompare(b.name, "ko"))
              .map((doc) => {
                const sameName = index.names.get(doc.name) > 1 || doc.conflict;
                const active = !doc.conflict && state.selected === doc.id;
                const warning = doc.conflict
                  ? '<span class="badge warn">ID 충돌</span>'
                  : problemNodes.has(doc.id)
                    ? '<span class="flag bad" aria-label="문제 명제와 연결">' +
                      ic("warn") +
                      "</span>"
                    : "";
                return (
                  '<div class="rg-lib-row ' +
                  (active ? "is-active" : "") +
                  '"><button class="rg-lib-item" data-list="' +
                  e(doc.id) +
                  '" aria-pressed="' +
                  active +
                  '" title="' +
                  e(doc.file) +
                  '" ' +
                  (doc.conflict ? "disabled" : "") +
                  ">" +
                  art(doc) +
                  '<span class="entry-name">' +
                  e(doc.name) +
                  (sameName ? "<small>" + e(doc.file) + "</small>" : "") +
                  "</span>" +
                  warning +
                  "</button></div>"
                );
              })
              .join("");
        return (
          '<section class="rg-group"><h3><button class="rg-folder" data-group="' +
          e(section) +
          '" aria-expanded="' +
          !closed +
          '" ' +
          (q ? "disabled" : "") +
          ">" +
          ic("right") +
          "<span>" +
          e(section) +
          '</span><span class="rg-qty">' +
          docs.length +
          "</span></button></h3>" +
          rows +
          "</section>"
        );
      })
      .join("") ||
    '<p class="hint">' +
      (q ? "일치하는 노드가 없습니다." : "등록된 노드가 없습니다.") +
      "</p>";
}

function row(r) {
  const ev = evidence(catalog.report, r.id);
  const bad = ev.target.length > 0;
  const hidden = r.nodes.filter(
    (n) => state.hidden.has(n) && index.byId.get(n)?.kind === "node",
  );
  const missing = r.nodes.filter((n) => index.byId.get(n)?.kind !== "node");
  const details = bad
    ? ev.target[0].message
    : ev.tone === "warn"
      ? ev.check?.detail
      : "";
  const restore = hidden
    .map(
      (id) =>
        '<button class="restore" data-restore="' +
        e(id) +
        '">' +
        ic("eye") +
        e(index.byId.get(id).name) +
        " 다시 표시</button>",
    )
    .join("");
  return (
    '<div class="rg-rule-pair"><button class="rg-rule ' +
    (bad ? "rg-bad" : "") +
    '" data-rule="' +
    e(r.id) +
    '" aria-pressed="' +
    (state.mark === r.id) +
    '" style="--rg-state:var(--' +
    (bad ? "hot" : "soft") +
    ')"><span class="rg-rule-line">' +
    ic(bad ? "warn" : "page") +
    e(r.name) +
    badge(ev) +
    '</span><span class="rg-rule-caption">' +
    e(r.text) +
    "</span>" +
    (details
      ? '<span class="rg-rule-readout ' +
        (bad ? "bad" : "warn") +
        '">' +
        e(details) +
        "</span>"
      : "") +
    (missing.length
      ? '<span class="rg-rule-readout warn">연결 누락 · ' +
        e(missing.join(", ")) +
        "</span>"
      : "") +
    '</button><button data-open="' +
    e(r.id) +
    '" class="rg-open-doc" aria-label="' +
    e(r.name) +
    ' 상세 창 열기" title="새 상세 창에서 열기">' +
    ic("pop") +
    "</button>" +
    restore +
    "</div>"
  );
}
function inspect() {
  const id = state.selected;
  if (inspectedId !== id) {
    side.scrollTop = 0;
    inspectedId = id;
  }
  if (!id) {
    side.innerHTML =
      '<div class="rg-aside-heading"><h2>설명 패널</h2></div><p class="hint">노드를 선택하면 정의와 관련 명제가 표시됩니다.</p>';
    return;
  }
  const n = index.byId.get(id);
  if (!n) {
    side.innerHTML =
      '<p class="hint">' +
      e(state.missing.get(id)?.name || id) +
      " · 삭제됨</p>";
    return;
  }
  const claims = index.links.get(id) || [];
  const defs = claims.filter((r) => r.kind === "definition");
  const { definition, description, excerpt } = n.intro || {};
  const fallback = n.notes?.length
    ? "추가 세부 문서 " + n.notes.length + "개"
    : n.intro?.hasBody
      ? "설명에서 원문을 확인할 수 있습니다."
      : "작성된 정의나 설명이 없습니다.";
  const intro = [
    definition,
    description,
    ...(excerpt?.split("\n").slice(0, 2) || []),
  ]
    .filter(
      (text, i, all) =>
        text &&
        all.indexOf(text) === i &&
        !defs.some((def) => def.text === text),
    )
    .map((text) => '<p class="rg-rule-caption">' + e(text) + "</p>")
    .join("");
  const links = claims
    .filter((r) => r.kind === "relation")
    .sort(
      (a, b) =>
        Number(problems.has(b.id)) - Number(problems.has(a.id)) ||
        a.name.localeCompare(b.name, "ko"),
    );
  side.innerHTML =
    '<section class="rg-section rg-identity"><div class="rg-aside-heading">' +
    art(n) +
    '<div class="rg-grow"><h2>' +
    e(n.name) +
    '</h2><div class="rg-kicker">' +
    e([n.category, n.value].filter(Boolean).join(" · ")) +
    '</div></div><button class="rg-open-doc node-open" data-node-open="' +
    e(id) +
    '" aria-label="' +
    e(n.name) +
    ' 노드 설명 열기" title="노드 정의와 설명">설명 ' +
    ic("pop") +
    "</button></div>" +
    (intro ? '<div class="node-intro">' + intro + "</div>" : "") +
    (defs.map(row).join("") ||
      (intro ? "" : '<p class="hint">' + fallback + "</p>")) +
    '</section><section class="rg-rule-section"><div class="rg-rule-heading"><h3>관련 명제 <span class="rg-tally">' +
    links.length +
    '</span></h3><small>↗ 상세 창</small></div><div class="rg-rules">' +
    links.map(row).join("") +
    "</div></section>";
}
function remember() {
  if (!writer || stale) return;
  sheet = snapshotSheet(state, graph.snapshot(), sheet, index);
  writer.edit("workspace", sheet);
}
function draw(edit = true, reset = false, saved) {
  library();
  inspect();
  graph.render(state, index, problems, reset, saved, sheet?.board.positions);
  if (edit) remember();
}
function select(id, fromList = false, only = false) {
  if (state.missing.has(id)) {
    state.selected = id;
    state.mark = null;
  } else pickNode(state, index, id, fromList, only);
  draw();
  graph.focusBoard();
}
function remove() {
  const id = state.selected;
  if (!id) return;
  state.placed.delete(id);
  state.hidden.add(id);
  state.missing.delete(id);
  state.selected = null;
  state.mark = null;
  draw();
  graph.focusBoard();
}
function highlight(id, detail) {
  if (detail) {
    void commands.run("document.open", { id });
    return;
  }
  const r = index.byId.get(id);
  if (!r) return;
  if (!r.nodes.includes(state.selected)) {
    state.selected =
      r.nodes.find((n) => state.placed.has(n) && index.byId.has(n)) ||
      r.nodes.find((n) => index.byId.has(n)) ||
      null;
  }
  state.mark = id;
  draw();
  const item = $$(".rg-rule").find((b) => b.dataset.rule === id);
  item?.scrollIntoView?.({ block: "nearest" });
}
function warningContent() {
  $("#warning-list").innerHTML =
    catalog.warnings
      .map((s) => '<p class="line warn">' + e(s) + "</p>")
      .join("") || '<p class="hint">원본 오류 없음</p>';
}
function reportContent() {
  $("#entries").innerHTML = reportMenu(catalog.report, index.byId);
}
function apply(data) {
  const reset = catalog?.project !== data.project;
  const next = indexDocs(data.docs);
  if (reset) {
    state = initial();
    sheet = data.personal?.workspace;
    if (sheet) Object.assign(state, restoreSheet(sheet, next));
    storageNotice = data.personal?.notice || "";
    storageFailed = false;
    updateSaveStatus();
    let nextWriter;
    if (data.personal && data.personal.available !== false) {
      nextWriter = personalWriter(data, (message, failed) => {
        if (writer !== nextWriter || catalog?.project !== data.project) return;
        storageNotice = message;
        storageFailed = failed;
        updateSaveStatus();
      });
    }
    writer = nextWriter;
    bindFolderZoom(data.project, data.personal?.appZoom, (n) => writer?.edit("appZoom", n));
    inspectedId = null;
    filter.value = "";
    dropdown.close();
    if (warnings.open) warnings.close();
  } else {
    if (sheet) {
      const restored = restoreSheet(sheet, next);
      for (const id of restored.placed) state.placed.add(id);
      if (!state.selected && restored.selected) {
        state.selected = restored.selected;
        state.mark = restored.mark;
      }
    }
    for (const key of state.placed) {
      if (next.byId.get(key)?.kind === "node") {
        state.missing.delete(key);
        continue;
      }
      const previous = index.byId.get(key) || state.missing.get(key);
      if (previous && !data.docs.some((d) => d.id === key))
        state.missing.set(key, previous);
      else {
        state.placed.delete(key);
        state.missing.delete(key);
      }
    }
    if (!state.placed.has(state.selected)) state.selected = null;
    if (!next.byId.get(state.mark)?.nodes.includes(state.selected))
      state.mark = null;
  }
  shortcutSettings.bindProject(data, writer);
  index = next;
  catalog = data;
  nextScan = Date.now() + 5000;
  stale = false;
  problems = new Set(data.report.issues.flatMap((issue) => issue.targets));
  problemNodes = new Set(
    [...problems].flatMap((id) => index.byId.get(id)?.nodes || []),
  );
  $("#folder").textContent = data.folder;
  $("#folder").hidden = false;
  $("#folder").title = data.folder;
  $("#choose span").textContent = "폴더 변경";
  $("#choose").title = "다른 데이터 폴더 열기 · 현재 폴더 " + data.folder;
  if (!window.__RULEGRAPH_DEV_TITLE__) document.title = data.folder + " — Rulegraph";
  const summary = (data.report.z3 ? "Z3 · " : "") + data.report.message;
  $("#summary").textContent = summary;
  $("#issues").title = summary;
  const tone = tint(data.report);
  $("#issues").className = "rg-viol " + tone;
  panel.dataset.tone = tone;
  $("#issues .rg-i").outerHTML = ic(
    tone === "ok" ? "check" : tone === "quiet" ? "page" : "warn",
  );
  $("#issues").disabled = false;
  $("#warnings").hidden = !data.warnings.length;
  $("#warnings").textContent = "데이터 확인 " + data.warnings.length + "건";
  $("#welcome").hidden = true;
  $("#work").hidden = false;
  if (reset) layoutPanes();
  draw(false, reset, reset ? sheet?.board : graph.snapshot());
  if (!panel.hidden) reportContent();
  else $("#entries").replaceChildren();
  if (warnings.open) warningContent();
  normalNotice();
}
// F04 can await this before releasing the profile. False keeps the current
// edits and the retry action available to the user.
export async function flushPersonal() {
  await shortcutSettings.flush();
  await waitForZoom();
  const ok = !writer || await writer.flush();
  return ok && !zoomSaveFailed;
}
// Pause both sources of edits during a normal close, even if Windows or
// the CLI initiated it while a shortcut save was still being debounced.
function installWorkspaceClose() {
  let closing = false;
  function resume(message) {
    closing = root.inert = false;
    shortcutSettings.lock(false);
    notice(message);
  }
  window.addEventListener("workspace-close-failed", event => resume(event.detail));
  async function close(discard) {
    if (closing) return;
    if ($("#choose").disabled) {
      notice("폴더 선택을 마친 뒤 다시 닫아 주세요.");
      return;
    }
    closing = root.inert = true;
    try {
      if (await shortcutSettings.lock(true) === false)
        return resume("설정 창의 편집을 확인한 뒤 다시 닫아 주세요.");
      if (!discard && !await flushPersonal()) {
        $("#discard-exit").hidden = false;
        return resume("다시 시도하거나 저장하지 않고 종료할 수 있습니다.");
      }
      await invoke("workspace_close", { proceed:true });
    } catch (error) {
      resume("창을 닫지 못했습니다. " + error);
    }
  }
  $("#discard-exit").onclick = () => close(true);
  window.addEventListener("workspace-close", () => close(false));
  void invoke("workspace_close", { proceed:false });
}
let polling, editorLock;
function finishLoad() {
  busy = false;
  if (queuedChoose) {
    queuedChoose = false;
    void load("choose");
  }
}
async function load(action) {
  const choosing = action === "choose";
  if (choosing) {
    // A background refresh can delay the picker. Lock editing as soon as
    // the request is queued, before the current project starts to flush.
    $("#start").disabled = $("#choose").disabled = $("#settings").disabled = true;
    editorLock ??= shortcutSettings.lock(true);
  }
  if (busy) {
    if (choosing) queuedChoose = true;
    return;
  }
  busy = true;
  let finishPoll;
  if (!choosing) polling = new Promise(resolve => { finishPoll = resolve; });
  try {
    if (choosing && editorLock && (await editorLock) === false)
      throw Error("설정 창의 편집을 확인할 수 없습니다.");
    if (choosing) {
      $("#work").inert = true;
      if (!(await flushPersonal())) return;
    }
    const data = choosing
      ? await invoke("choose_folder")
      : await invoke("refresh_folder", {
          force: catalog?.watching === false && Date.now() >= nextScan,
          project: catalog?.project || "",
          revision: stale ? 0 : catalog?.revision || 0,
        });
    if (data) apply(data);
    else if (choosing) catalog ? normalNotice() : notice();
  } catch (err) {
    if (!choosing && catalog) {
      stale = true;
      dropdown.close();
      $("#entries").replaceChildren();
      if (warnings.open) warnings.close();
      $("#work").hidden = true;
      $("#welcome").hidden = false;
      $("#summary").textContent = "원본 확인 불가";
      $("#issues").title = "원본 확인 불가";
      $("#issues").disabled = true;
      $("#warnings").hidden = true;
    }
    notice("폴더를 열 수 없습니다. " + String(err));
  } finally {
    if (choosing) $("#work").inert = false;
    if (choosing) {
      $("#start").disabled = $("#choose").disabled = $("#settings").disabled = false;
      editorLock = undefined;
      shortcutSettings.lock(false);
    }
    if (finishPoll) {
      polling = undefined;
      finishPoll();
    }
    finishLoad();
  }
}

$("#start").onclick = $("#choose").onclick = () => load("choose");
$("#retry-save").onclick = shortcutSettings.retry;
// showModal() would also make the window controls inert. Constrain the
// modal layer to the workspace and leave its sibling caption operable.
function showContentDialog(dialog) {
  if (!window.__RULEGRAPH_CAPTION__) return dialog.showModal();
  const origin = document.activeElement;
  const siblings = [...dialog.parentElement.children].filter(el => el !== dialog && !el.inert);
  for (const el of siblings) el.inert = true;
  const escape = event => {
    if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      dialog.close();
    }
  };
  window.addEventListener("keydown", escape);
  // The browser can queue 'close' until after the next key press. Release
  // siblings as soon as the dialog loses its open attribute, before input.
  const visibility = new MutationObserver(() => {
    if (dialog.open) return;
    visibility.disconnect();
    window.removeEventListener("keydown", escape);
    for (const el of siblings) el.inert = false;
    origin?.focus({preventScroll:true});
  });
  dialog.setAttribute("aria-modal", "true");
  dialog.show();
  visibility.observe(dialog, { attributes:true, attributeFilter:["open"] });
}
$("#help").onclick = () => {
  dropdown.close();
  showContentDialog($("#help-sheet"));
};
commands.register({
  id: "verification.toggle",
  title: "검증 결과 열기·닫기",
  accepts: (focus) => focus === undefined || typeof focus === "boolean",
  enabled: (ctx) => ctx.rulesView && !$("#issues").disabled,
  run(focus = true) {
    if (panel.hidden) dropdown.open(focus);
    else dropdown.close(focus);
  },
});
$("#issues").onclick = (ev) => commands.run("verification.toggle", !ev.detail);
$("#warnings").onclick = () => {
  dropdown.close();
  warningContent();
  showContentDialog(warnings);
};
$("#dismiss").onclick = () => warnings.close();
filter.oninput = () => {
  if (catalog) library();
};
root.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.group !== undefined) {
    state.folded.has(d.group)
      ? state.folded.delete(d.group)
      : state.folded.add(d.group);
    library();
    remember();
  }
  if (d.list) select(d.list, true, ev.altKey);
  if (d.rule) highlight(d.rule, ev.altKey);
  if (d.restore) {
    state.hidden.delete(d.restore);
    state.placed.add(d.restore);
    draw();
  }
  if (d.open || d.nodeOpen) void commands.run("document.open", articleTarget(btn));
});
function hover(ev, on) {
  const b = ev.target.closest("[data-mark],[data-rule]");
  if (!b || b.contains(ev.relatedTarget)) return;
  const id = b.dataset.mark || b.dataset.rule;
  for (const el of $$("[data-mark],[data-rule],[data-wire]")) {
    if ([el.dataset.mark, el.dataset.rule, el.dataset.wire].includes(id))
      el.classList.toggle("hot", on);
  }
}
root.addEventListener("pointerover", (ev) => hover(ev, true));
root.addEventListener("pointerout", (ev) => hover(ev, false));
window.addEventListener("focus", () => {
  if (catalog) load("poll");
});
const interval = setInterval(() => {
  if (catalog) load("poll");
}, 1100);
window.addEventListener("pagehide", () => clearInterval(interval), {
  once: true,
});

// A dev reload keeps the native folder open. Store view state only, per tab
// and native project token. Never reopen a path supplied by browser storage.
const restore = window.__RULEGRAPH_RESTORE__;
if (restore?.opened) {
  load("poll").then(() => {
    if (restore.error) notice(restore.error);
  });
} else if (restore?.error) {
  notice(restore.error);
} else if (import.meta.hot && location.hostname === "127.0.0.1") {
  const key = "rulegraph.dev.view";
  window.addEventListener("pagehide", () => {
    if (!catalog || stale) return;
    sessionStorage.setItem(
      key,
      JSON.stringify({
        project: catalog.project,
        selected: state.selected,
        mark: state.mark,
        placed: [...state.placed],
        hidden: [...state.hidden],
        folded: [...state.folded],
        filter: filter.value,
        board: graph.snapshot(),
      }),
    );
  });
  load("poll").then(() => {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw || !catalog || stale) return;
    try {
      const view = JSON.parse(raw);
      if (catalog.project !== view.project) return;
      const isNode = (id) => index.byId.get(id)?.kind === "node";
      state.placed = new Set(view.placed.filter(isNode));
      state.hidden = new Set(view.hidden.filter(isNode));
      state.folded = new Set(view.folded);
      if (state.placed.has(view.selected)) state.selected = view.selected;
      if (index.byId.get(view.mark)?.nodes.includes(state.selected))
        state.mark = view.mark;
      filter.value = view.filter;
      draw(false, true, view.board);
    } catch {
      state = initial();
      filter.value = "";
      draw(false, true);
    }
  });
}

// This adapter targets stable IDs, never the most recent keyboard focus.
export async function control({command, args, project}) {
  // A read already in progress may have captured the pre-commit catalog.
  // Wait for it to settle, then verify the new state. Never replay the write.
  if (polling) await polling;
  if (command === "sync") {
    if (busy || queuedChoose) throw Error("BUSY");
    busy = true;
    try {
      const next = await invoke("refresh_folder", {project, revision:0, force:false});
      if (!next || next.project !== project) throw Error("TARGET_CHANGED");
      if (args.personal) catalog = undefined;
      apply(next);
      return {project};
    } finally { finishLoad(); }
  }
  if (project !== (catalog?.project ?? null) || stale) throw Error("TARGET_CHANGED");
  const snapshot = () => ({
    sheetId: "main", project, selected: state.selected ? [state.selected] : [],
    placed: [...state.placed], hidden: [...state.hidden], mark: state.mark,
    folded: [...state.folded], query: filter.value, board: graph.snapshot(),
    appZoom: currentZoom(), dragging:graph.dragging(), verificationVisible:!panel.hidden,
    dialogOpen: shortcutSettings.isOpen() || !!document.querySelector("dialog[open]"),
  });
  if (command === "state") return snapshot();
  if (command === "dialog.close") {
    if (args.dialog === "settings" && shortcutSettings.isOpen()) await shortcutSettings.close();
    else if (args.dialog === "help" && $("#help-sheet").open) $("#help-sheet").close();
    else throw Error("TARGET_CHANGED");
    return snapshot();
  }
  if (busy || graph.dragging() || queuedChoose || $("#choose").disabled ||
      document.querySelector("dialog[open]") ||
      (shortcutSettings.isOpen() && command !== "settings.open")) throw Error("BUSY");
  if (command === "flush") {
    if (!(await flushPersonal())) throw Error("EXECUTION_ERROR");
    return {flushed:true};
  }
  if (command === "settings.open" || command === "help.open") {
    if (command === "settings.open") await commands.run("settings.open");
    else $("#help").click();
    if (!snapshot().dialogOpen) throw Error("APPLY_UNCONFIRMED");
    return snapshot();
  }
  if (!catalog) throw Error("TARGET_CHANGED");
  const node = id => {
    if (index.byId.get(id)?.kind !== "node") throw Error("TARGET_CHANGED");
  };
  switch (command) {
    case "node.show":
      if (!args.ids?.length) throw Error("INVALID_REQUEST");
      args.ids.forEach(node);
      for (const id of args.ids) {
        state.hidden.delete(id);
        state.placed.add(id);
      }
      draw();
      break;
    case "selection.set":
      node(args.id);
      state.hidden.delete(args.id);
      state.placed.add(args.id);
      state.selected = args.id;
      state.mark = null;
      draw();
      break;
    case "node.hide":
      node(args.id);
      if (!state.placed.has(args.id)) throw Error("TARGET_CHANGED");
      if (state.selected === args.id) remove();
      else {
        state.placed.delete(args.id);
        state.hidden.add(args.id);
        draw();
      }
      break;
    case "node.move":
      node(args.id);
      graph.moveNode(args.id, args.x, args.y);
      draw();
      break;
    case "claim.highlight":
      if (!["definition","relation"].includes(index.byId.get(args.id)?.kind))
        throw Error("TARGET_CHANGED");
      highlight(args.id, false);
      break;
    case "search.set":
      filter.value = args.query;
      library();
      break;
    case "category.set":
      if (!index.nodes.some(n => (n.category || "미분류") === args.category))
        throw Error("TARGET_CHANGED");
      if (args.folded) state.folded.add(args.category);
      else state.folded.delete(args.category);
      library();
      remember();
      break;
    case "graph.zoomSet":
      if (args.percent < 4 || args.percent > 300) throw Error("INVALID_REQUEST");
      graph.zoom(args.percent / 100);
      remember();
      break;
    case "app.zoomSet":
      await changeZoom(args.percent);
      break;
    case "graph.fit":
      if (!(await commands.run("graph.fit"))) throw Error("BUSY");
      break;
    case "verification.show":
      if (panel.hidden && !(await commands.run("verification.toggle",false))) throw Error("BUSY");
      break;
    case "document.open": {
      const doc = index.byId.get(args.documentId);
      if (!doc || (args.revision && catalog.revision !== args.revision)) throw Error("TARGET_CHANGED");
      let windowId;
      const ran = await commands.run("document.open", {
        id: doc.id, node: doc.kind === "node", receipt: id => {windowId = id;},
      });
      if (!ran || !windowId?.startsWith("reader-")) throw Error("APPLY_UNCONFIRMED");
      return {documentId: doc.id, windowId};
    }
    default: throw Error("UNSUPPORTED_COMMAND");
  }
  if (catalog?.project !== project) throw Error("TARGET_CHANGED");
  return {applied:true, ...snapshot()};
}
if (window.__RULEGRAPH_CONTROL__ === 2 && window.__RULEGRAPH_SESSION_ID__) {
  const dl = $("#help-sheet dl");
  const dt = document.createElement("dt"), dd = document.createElement("dd");
  dt.textContent = "실행 ID";
  dd.textContent = window.__RULEGRAPH_SESSION_ID__;
  dd.style.userSelect = "all";
  dl.append(dt, dd);
}
installControl(control);
if (window.__RULEGRAPH_CAPTION__) installWorkspaceClose();
