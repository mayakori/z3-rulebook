import { $, $$, root, e, ic, shortcuts } from "./common.js";
import {
  invoke,
  articleTarget,
  registerArticleCommand,
  indexDocs,
  pickNode,
  togglePlacement,
  art,
  evidence,
  problemLabels,
  badge,
  tint,
} from "./project.js";
import { installLibrary, listOrder } from "./library.js";
import { createBoard } from "./board.js";
import { documents } from "./codex.js";
import { installPalette } from "./palette.js";
import {
  isClaim, modeOf, orderedClaims, relatedSelection, restoredSelection, selectedItems,
  selectionFields, selectionSnapshot, selectCard, selectClaim, selectNodes,
} from "./selection.js";
import { graphMenu } from "./graph-menu.js";
import { graphHistory } from "./graph-history.js";
import { installFavorites } from "./favorites.js";
import { installSheets } from "./navigation.js";
import "./canvas-explorer.js";
import "./choice.js";
import { installRecent } from "./recent.js";
import { personalWriter, restoreSheet, snapshotSheet } from "./personal.js";
import { bindFolderZoom, waitForZoom, currentZoom, changeZoom, zoomSaveFailed } from "./app-zoom.js";
import { installControl } from "./control.js";
import { reportMenu } from "./verification.js";
import { installPanes } from "./panes.js";
import { issueDropdown } from "./issue-dropdown.js";
import { installShortcutSettings } from "./shortcut-settings.js";
import { CANVAS_TAB_KEYS } from "./keymap.js";

const side = $("#rg-inspect-body"),
  panel = $("#review"),
  warnings = $("#warning-sheet"),
  dropdown = issueDropdown($("#issues"), panel, reportContent),
  panes = installPanes($("#work"), shortcuts.widgetBlocked);
export const shortcutSettings = installShortcutSettings(dropdown.close, message => {
  if (settingsError === message) return;
  settingsError = message;
  updateSaveStatus();
}, () => {
  updateCanvasHints();
  if ($("#help-sheet").open) updateHelpKeys();
}, importSettings);

async function importSettings(project) {
  if (polling) await polling;
  if (busy || stale || !personalQueue || catalog?.project !== project || $("#choose").disabled)
    throw Error("현재 폴더를 확인해 주세요.");
  busy = true;
  const inert = root.inert;
  root.inert = true;
  $("#choose").disabled = true;
  try {
    if (!await flushPersonal()) throw Error("현재 설정을 먼저 저장해 주세요.");
    let data, confirmed = true;
    try {
      data = await invoke("import_settings", {project});
    } catch {
      // A lost reply can follow a successful commit. Rebind without replaying the write.
      confirmed = false;
      data = await invoke("refresh_folder", {project, revision:0, force:false});
    }
    if (data.project !== project) throw Error("폴더가 변경되었습니다.");
    apply(data, false, {personal:true});
    await waitForZoom();
    return confirmed;
  } finally {
    root.inert = inert;
    $("#choose").disabled = false;
    finishLoad();
  }
}
let catalog,
  index,
  problems,
  listProblems,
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
  sort: "status",
  between: false,
  folded: new Set(),
  expanded: new Set(),
  companions: new Set(),
});
let state = initial();
let inspectedId = null;
let writer, personalQueue, sheet, pendingScan, storageNotice = "", settingsError = "", storageFailed = false;
function updateSaveStatus() {
  $("#retry-save").hidden = !(storageFailed || settingsError);
  if (!storageFailed && !zoomSaveFailed) $("#discard-exit").hidden = true;
  if (catalog && !stale) normalNotice();
  else notice();
}
function notice(message) {
  const text = [storageNotice, settingsError, message].filter(Boolean).join(" · ");
  $("#status").textContent = $("#status").title = text;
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
  listDragging: () => list.dragging() || favorites.dragging() || sheets.dragging(),
  changed: remember,
  enterSheet(id, previous) {
    if (interactionBlocked()) return;
    if (previous) Object.assign(state, restoredSelection(previous, index, state.placed));
    sheets.enter(id);
  },
  cameraChanged(before, after, wheel) {
    history.camera(before, after, wheel);
    remember();
  },
  settled: finishGestures,
  select(id, mode = "replace") {
    selectCard(state, index, id, mode);
    updateSelection();
    graph.focusBoard();
  },
  selectArea({ nodes, claims, direct }) {
    Object.assign(state, selectionFields(index, nodes, direct, claims));
    updateSelection();
  },
  highlight,
  openMenu,
  hoverWires,
  moved(board, single, command) {
    const before = history.snapshot(board);
    if (single) selectCard(state, index, single, "replace");
    updateSelection();
    history.record(before, command);
  },
  clearSelection() {
    Object.assign(state, selectionFields(index, [], null));
    updateSelection();
  },
});
const list = installLibrary({
  graph, remember, settled: finishGestures, history: () => history,
  blocked: (foldOnly = false) => stale || $("#choose").disabled || sheets.dragging() ||
    (!foldOnly && graph.dragging()) || !!$("dialog[open]"),
  place(ids, drop) {
    if (!ids.length || ids.some(id => index.byId.get(id)?.kind !== "node")) return;
    const before = history.snapshot();
    for (const id of ids) {
      state.hidden.delete(id);
      state.placed.add(id);
      state.companions.delete(id);
    }
    selectNodes(state, index, ids, drop?.id ?? ids.at(-1));
    draw(true, false, undefined, drop);
    history.record(before);
    graph.focusBoard();
  },
  open: openListNode,
});
function openListNode(id, ev, drop) {
    const before = history.snapshot();
    const old = { selected: state.selected, mark: state.mark };
    if (drop) pickNode(state, index, id, { place: true });
    else if (ev.shiftKey && !ev.altKey) togglePlacement(state, index, id);
    else pickNode(state, index, id, { fromList: true, single: ev.altKey });
    const next = state.selected;
    Object.assign(state, old);
    selectNodes(state, index, next ? [next] : [], next);
    draw(true, false, undefined, drop);
    history.record(before);
    graph.focusBoard();
}
function finishGestures() {
  if (pendingScan && !graph.dragging() && !list.dragging() && !favorites.dragging()) apply(pendingScan, true);
}

const { commands } = shortcuts;
const menu = graphMenu(graph.focusBoard);
const history = graphHistory({ commands, graph, list, current: () => ({ state, index, page:sheets.page() }), render: draw, remember,
  // Discard the projected camera and cards before applying a committed step.
  beforeApply: () => palette.close(),
  controls: true, extraDrag: () => favorites.dragging() || sheets.dragging() });
const codexAction=ids=>palette.codexAction(documents(ids,index.byId));
const favorites = installFavorites({
  codexAction,
  current: () => ({ state,index,writer,problems,listProblems,catalog }),
  graph, list, history, menu, openNode: openListNode, settled: finishGestures,
  blocked: () => stale || $("#choose").disabled || sheets.dragging() || !!$("dialog[open]"),
  place({nodes,explicit,claims,skipped,duplicates},drop,folder) {
    if(!nodes.length) {
      favorites.report(skipped ? "사용 가능한 대상 없음 · " + skipped + "개 제외" : "빈 폴더입니다.");
      return;
    }
    const before=history.snapshot();
    const added=nodes.filter(id=>!state.placed.has(id));
    for (const id of nodes) {
      state.placed.add(id);
      state.hidden.delete(id);
      state.companions.delete(id);
    }
    Object.assign(state,selectionFields(index,explicit,explicit.at(-1),claims));
    draw(true,false,undefined,drop);
    graph.reveal(state.mark || state.selected || nodes[0]);
    history.record(before);
    graph.focusBoard();
    favorites.report((folder?"폴더 · ":"")+"노드 "+added.length+"개 추가 · 명제 "+claims.length+"개"+
      (skipped?" · "+skipped+"개 제외":"")+(duplicates?" · 중복 "+duplicates+"개":""));
  },
});
const interactionBlocked = () => root.inert || stale || !catalog || $("#choose").disabled ||
  graph.dragging() || list.dragging() || favorites.dragging() || menu.visible() || !!$("dialog[open]");
const recent = installRecent({
  current: () => ({index,catalog,writer}), blocked: interactionBlocked, notice, showContentDialog,
});
// A panel with display:none has no scroll box. Wait for the corresponding
// tab or pane to become visible instead of writing and reading a zero offset.
function sheetScroll(element, owner, field, visible) {
  let pending = false;
  function restore() {
    if (!pending || !visible()) return;
    pending = false;
    element.scrollTop = sheets.page()?.[field] ?? 0;
  }
  new MutationObserver(restore).observe(owner,{attributes:true,attributeFilter:["class","hidden"]});
  return {
    show() { pending = true; restore(); },
    capture(page) { if (!pending && visible()) page[field] = element.scrollTop; },
  };
}
const listScroll = sheetScroll($("#rg-lib"),$("#library"),"listTop",() =>
  !$("#library").hidden && $("#elements-tab").getAttribute("aria-selected")==="true");
const inspectorScroll = sheetScroll(side,side,"inspectorTop",()=>!side.hidden);
const sheets = installSheets({
  get: () => ({index, writer:personalQueue, project:catalog?.project}), blocked: interactionBlocked,
  save: remember, capture, showContentDialog, closeIssues:dropdown.close,
  history,
  show(page) {
    palette.close();
    history.endWheel();
    const libraryState = state.library;
    const previousSort = state.sort;
    state = initial();
    sheet = page.view;
    if (sheet) Object.assign(state, restoreSheet(sheet,index));
    else if (page.center) {
      pickNode(state,index,page.center,{place:true});
      selectNodes(state,index,[page.center],page.center);
    }
    state.library = libraryState;
    state.sort = page.panelSort ?? previousSort;
    inspectedId = null;
    list.clearPicks();
    dropdown.close();
    draw(false,true,sheet?.board);
    listScroll.show();
    inspectorScroll.show();
    remember();
    if (!$("#explorer").contains(document.activeElement)) graph.focusBoard();
  },
});
const palette = installPalette({
  graph,menu,notify:notice,
  codexSelection:()=>documents(favorites.selectedIds(),index.byId),
  current:()=>({data:catalog,index,state,writer}),
  // A scan started before Enter can invalidate the currently highlighted row.
  checkSource() {
    const project=catalog.project;
    const verify=()=>{
      if (busy || stale || catalog.project!==project || $("#choose").disabled) return false;
      void load("palette");
      return polling;
    };
    // A poll that began before the gesture can return an unchanged revision.
    // A CLI replacement has no poll promise: never use its cached predecessor.
    return polling ? polling.then(verify) : verify();
  },
  blocked:()=>interactionBlocked() || !panel.hidden || $("#work").inert,
  favorite(id,ev,resume) {
    const doc=index.byId.get(id);
    if (!doc) return;
    const actions=[["detail","세부 설명 열기",()=>{
      resume();
      if (index.byId.get(id)===doc) void commands.run("document.open",{id,node:true});
    }]];
    const unpin=favorites.previewUnpin(doc);
    if (unpin) actions.push([unpin[0],unpin[1],()=>{unpin[2]();resume();}]);
    menu.open({x:ev.clientX,y:ev.clientY,previous:document.activeElement,previewNode:doc},doc.name,actions);
  },
  apply({ids,operation,layout,direct,manual}) {
    const before=history.snapshot();
    const camera=graph.snapshot().camera;
    const removing=operation==="remove";
    const changed=removing || manual || ids.some(id=>!state.placed.has(id)) ||
      ids.length!==before.selection.nodes.length ||
      ids.some(id=>!before.selection.nodes.includes(id)) ||
      ["x","y","z"].some(k=>camera[k]!==layout.camera[k]);
    if (!changed) return false;
    if (removing) {
      const id=ids[0];
      state.placed.delete(id);
      state.companions.delete(id);
      state.expanded.delete(id);
      const attached=new Set((index.links.get(id)||[]).map(r=>r.id));
      layout.labels=layout.labels.filter(([key])=>!attached.has(key));
      selectNodes(state,index,before.selection.nodes.filter(n=>n!==id),before.selection.direct);
    } else {
      for (const id of ids) {
        state.placed.add(id);
        state.companions.delete(id);
      }
      selectNodes(state,index,ids,direct || (ids.length===1 ? ids[0] : before.selection.direct));
    }
    draw(true,true,layout);
    history.record(before);
    return true;
  },
});
shortcuts.setContext((target) => ({
  rulesView: !!catalog && !stale,
  detailView: false,
  dataFolderOpen: !!catalog && !stale,
  hasSelection: !!state.selected,
  boardFocused: !!target?.closest?.("#rg-board"),
  listFocused: !!target?.closest?.("#library"),
  recentFocused: !!target?.closest?.("#recent-panel, #recent-tab"),
  menuOpen: !panel.hidden || menu.visible() || !$("#recent-menu").hidden || sheets.menuOpen(),
  // The native folder dialog is outside the WebView. Its entire transaction
  // owns the input until the new writer is installed or the user cancels.
  dialogOpen: root.inert || $("#choose").disabled,
  busy,
}));
commands.register({
  id: "library.toggle",
  title: "노드 리스트 접기·펼치기",
  enabled: (ctx) => ctx.rulesView && !ctx.menuOpen && !ctx.dialogOpen &&
    !panes.dragging() && !graph.dragging() && !list.dragging() && !favorites.dragging() && !sheets.dragging(),
  run: panes.toggleLibrary,
});
$("#library-toggle").onclick = () => commands.run("library.toggle");
const canvasCommands = [
  ["canvas.new","새 캔버스 탭 열기",sheets.openBlank],
  ["canvas.close","현재 캔버스 탭 닫기",sheets.closeActive],
  ...CANVAS_TAB_KEYS.map(({command},i)=>[command,`${i+1}번째 캔버스 탭으로 이동`,()=>sheets.selectTab(i)]),
  ["canvas.lastTab","마지막 캔버스 탭으로 이동",()=>sheets.selectTab(-1)],
  ["canvas.save","캔버스 저장",sheets.saveCurrent,true],
  ["canvas.saveAs","다른 이름으로 저장",sheets.saveCopy,true],
  ["canvas.toggleExplorer","캔버스 탐색기 열기·닫기",sheets.toggleExplorer],
];
for (const [id,title,run,writes] of canvasCommands) {
  commands.register({
    id,title,run,
    enabled:ctx=>ctx.rulesView && !ctx.dialogOpen && !ctx.menuOpen &&
      !panes.dragging() && !sheets.dragging() && !interactionBlocked() &&
      (!writes || sheets.canSave()),
  });
}
$("#sheet-new").onclick=()=>commands.run("canvas.new");
$("#save").onclick=event=>commands.run(event.shiftKey ? "canvas.saveAs" : "canvas.save");
$("#explore").onclick=()=>commands.run("canvas.toggleExplorer");
function updateCanvasHints() {
  sheets.updateCloseHint();
  for (const [selector,ids] of [["#sheet-new",["canvas.new"]],["#save",["canvas.save","canvas.saveAs"]],["#explore",["canvas.toggleExplorer"]]]) {
    const button=$(selector), keys=ids.flatMap(id=>shortcuts.localKeys(id));
    button.title=ids.map(id=>[commands.get(id).title,...shortcuts.localKeys(id),
      ...(id==="canvas.saveAs"?["Shift+클릭"]:[])].join(" · ")).join("\n");
    if (keys.length) button.setAttribute("aria-keyshortcuts",keys.join(" "));
    else button.removeAttribute("aria-keyshortcuts");
  }
}
updateCanvasHints();
for (const [id, title, hide] of [
  ["node.unplace", "선택 노드 배치 삭제", false],
  ["node.hide", "선택한 노드를 화면에서 숨기기", true],
]) {
  commands.register({
    id, title,
    enabled: (ctx) => ctx.rulesView && ctx.boardFocused && ctx.hasSelection &&
      !ctx.inputFocused && !ctx.menuOpen && !graph.dragging() && !list.dragging() && !favorites.dragging(),
    run: () => remove([...selectedItems(state).nodes], hide),
  });
}
registerArticleCommand({
  project: () => !stale && catalog?.project,
  opener: () => sheets.opener(palette.forReader(articleTarget(document.activeElement)?.id)),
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
  list.render(state, index, listProblems);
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
    '<div class="rg-rule-pair' +
    (r.kind === "relation" && r.nodes.filter((id) => state.placed.has(id)).length < 2 ? " obscured" : "") +
    '"><button class="rg-rule ' +
    (bad ? "rg-bad" : "") +
    '" data-rule="' +
    e(r.id) +
    '" aria-pressed="' +
    selectedItems(state).claims.has(r.id) +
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
    const marked = [...selectedItems(state).claims].map(key=>index.byId.get(key)).filter(isClaim);
    if (marked.length) {
      side.innerHTML='<section class="rg-rule-section"><div class="rg-rule-heading"><h3>선택한 명제 '+marked.length+
        '</h3></div><div class="rg-rules">'+marked.map(row).join("")+'</div></section>';
      return;
    }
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
    ? "세부 문서 " + n.notes.length + "개"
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
  const links = orderedClaims(claims, state.placed, problems, state.sort);
  const count = selectedItems(state).nodes.size;
  side.innerHTML =
    '<section class="rg-section rg-identity"><div class="rg-aside-heading">' +
    art(n) +
    '<div class="rg-grow"><h2>' +
    e(n.name) + (count > 1 ? " - 선택 " + count + "개" : "") +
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
    '</span></h3><rg-claim-sort control-id="claim-sort"></rg-claim-sort></div><div class="rg-rules">' +
    links.map(row).join("") +
    "</div></section>";
  $("#claim-sort").value = state.sort;
}
side.addEventListener("change", (ev) => {
  if (ev.target.id !== "claim-sort") return;
  state.sort = ev.target.value;
  const rows = side.querySelector(".rg-rule-section .rg-rules");
  const focus = rows.contains(document.activeElement) ? document.activeElement : null;
  const byId = new Map([...rows.children].map(el=>[el.querySelector("[data-rule]").dataset.rule, el]));
  const links = orderedClaims(index.links.get(state.selected) || [], state.placed, problems, state.sort);
  rows.append(...links.map(link=>byId.get(link.id)));
  focus?.focus({preventScroll:true});
});
function capture() {
  const page = sheets.page();
  if (!catalog || stale || !page) return;
  sheet = snapshotSheet(state, graph.snapshot(), sheet, index);
  if (side.hidden && page.view?.selected !== sheet.selected) page.inspectorTop = 0;
  page.view = sheet;
  page.panelSort = state.sort;
  listScroll.capture(page);
  inspectorScroll.capture(page);
}
function remember() {
  capture();
  if (catalog && !stale && sheets.page()) writer?.edit("workspace", sheets.snapshot(sheet));
}
function draw(edit = true, reset = false, saved, drop) {
  library();
  inspect();
  favorites.paint();
  graph.render(state, index, problems, reset, saved, sheet?.board.positions, drop);
  if (edit) remember();
}
function updateSelection() {
  graph.paint();
  list.paintSelection();
  inspect();
  favorites.paint();
  remember();
}
function remove(ids, hide = true) {
  if (!ids.length) return;
  const before = history.snapshot();
  const { nodes, direct } = selectedItems(state);
  for (const id of ids) {
    state.placed.delete(id);
    state.companions.delete(id);
    state.expanded.delete(id);
    if (hide) state.hidden.add(id);
    else state.hidden.delete(id);
    state.missing.delete(id);
  }
  selectNodes(state, index, [...nodes].filter((id) => state.placed.has(id)), direct);
  draw(true, false, graph.snapshot());
  history.record(before, hide ? "숨김" : "배치 삭제");
  graph.focusBoard();
}
function showHidden(ids) {
  const before = history.snapshot();
  for (const id of ids) {
    state.hidden.delete(id);
    state.placed.add(id);
  }
  draw();
  history.record(before, "다시 표시");
}
function highlight(id, detail, mode = "replace") {
  if (detail) {
    void commands.run("document.open", { id });
    return;
  }
  if (!isClaim(index.byId.get(id))) return;
  const order = $$(".rg-rules [data-rule]").map((b) => b.dataset.rule);
  selectClaim(state, index, id, mode, order);
  graph.reveal(id);
  updateSelection();
  const item = $$(".rg-rule").find((b) => b.dataset.rule === id);
  item?.scrollIntoView?.({ block: "nearest" });
}
function openMenu(gesture) {
  const { node, wires } = gesture;
  if (wires.length > 1) {
    menu.open(gesture, "관계 명제 선택", wires.map((id) => {
      const doc = index.byId.get(id);
      const names = doc.nodes.map((n) => index.byId.get(n)?.name || n);
      return ["wire", doc.name + " · " + names.join(" ↔ "),
        () => openMenu({ ...gesture, claim: id, wires: [] })];
    }));
    return;
  }
  const claim = gesture.claim || wires[0];
  if (!node && !claim) {
    const actions = [["fit", "화면에 맞추기", () => commands.run("graph.fit")]];
    const hidden = [...state.hidden].filter(id => index.byId.get(id)?.kind === "node");
    if (hidden.length) actions.push(["reveal", "숨긴 노드 다시 표시", () => showHidden(hidden)]);
    menu.open(gesture, "노드 뷰", actions);
    return;
  }
  const current = selectedItems(state);
  if (node ? !current.nodes.has(node) : !current.claims.has(claim)) {
    Object.assign(state, selectionFields(index, node ? [node] : [], node, claim ? [claim] : []));
    updateSelection();
  }
  const { nodes, claims } = selectedItems(state);
  const actions = [
    ["related", "연관 요소 선택", () => {
      Object.assign(state, relatedSelection(index, state.placed, node, claim));
      updateSelection();
    }],
  ];
  if (nodes.size) actions.push(["hide", "선택 노드 " + nodes.size + "개 숨기기", () => remove([...nodes])]);
  if (nodes.size) actions.push(["unplace", "선택 노드 배치 삭제", () => remove([...nodes], false)]);
  if (nodes.size > 1 || state.between) actions.push(["between",
    state.between ? "선택 사이 관계 강조 해제" : "선택 사이 관계 강조", () => {
      state.between = !state.between;
      graph.paint();
    }]);
  if (index.byId.has(node || claim)) actions.push(["detail", "세부 설명 열기",
    () => commands.run("document.open", { id: node || claim, node: !!node })]);
  const unpin = favorites.unpinAction();
  if (unpin) actions.push(unpin);
  actions.push(codexAction([...nodes,...claims]));
  menu.open(gesture, "노드 " + nodes.size + "개 · 명제 " + claims.size + "개", actions);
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
function apply(data, background = false, { personal, replaceSheet, replacePins, replaceVisits, replaceSearch } = {}) {
  const projectChanged = catalog?.project !== data.project;
  const reset = replaceSheet || projectChanged;
  // A watcher revision can advance without any change to the rendered
  // documents. Keep the live pointer/focus targets in that case, including
  // when a scan finishes just after a drag has been cancelled.
  const sameView = background && !reset && !stale &&
    ["docs", "report"].every(key => JSON.stringify(data[key]) === JSON.stringify(catalog[key]));
  const recentChanged = !sameView || data.incompleteScan !== catalog.incompleteScan;
  const pinSourcesChanged = !sameView || JSON.stringify(data.pinSources) !== JSON.stringify(catalog.pinSources);
  const next = sameView ? index : indexDocs(data.docs);
  if (!sameView) next.listOrder = listOrder(next.nodes, reset ? data.personal?.workspace?.library : state.library);
  const changedIds = reset || index.byId.size !== next.byId.size ||
    [...index.byId].some(([id, d]) => next.byId.get(id)?.kind !== d.kind);
  // A same-sheet poll can finish between pointerdown and the first move.
  // Keep only its latest result. Losing an ID or a connection still cancels.
  const dragging = graph.dragging() || list.dragging() || favorites.dragging();
  const preserveGesture = background && !changedIds && (dragging || menu.visible()) &&
    [...index.byId].every(([id, d]) => d.kind !== "relation" ||
      JSON.stringify(next.byId.get(id).nodes) === JSON.stringify(d.nodes));
  if (preserveGesture && dragging && pinSourcesChanged) {
    pendingScan = data;
    return;
  }
  pendingScan = null;
  if (reset) palette.close();
  else if (!sameView) palette.suspend();
  const menuChanged = menu.visible() && !reset &&
    [...selectedItems(state).nodes, ...selectedItems(state).claims]
      .some((id) => index.byId.get(id)?.kind !== next.byId.get(id)?.kind);
  // The temporary card's menu is bound to the old index, even on a
  // report-only refresh. Return focus to the query before repainting it.
  if (!preserveGesture || (!sameView && menu.previewNode())) menu.close(true);
  if (!preserveGesture) favorites.cancel();
  if (replacePins && !reset) history.clearPins();
  // F14 refreshes the writer after a personal edit. A setting change
  // must keep the active sheet and undo stack intact.
  if (reset || personal) {
    storageNotice = data.personal?.notice || "";
    storageFailed = false;
    updateSaveStatus();
    let nextWriter;
    const localOnly = data.personal?.canvasesLocal === true || data.personal?.settingsOnly === true;
    if (data.personal && (data.personal.available !== false || localOnly)) {
      nextWriter = personalWriter(data, (message, failed) => {
        if (personalQueue !== nextWriter || catalog?.project !== data.project) return;
        storageNotice = message;
        storageFailed = failed;
        updateSaveStatus();
      });
    }
    personalQueue = nextWriter;
    writer = localOnly ? null : nextWriter;
    bindFolderZoom(data.project, data.personal?.appZoom, (n) => personalQueue?.edit("appZoom", n));
  }
  if (reset) {
    history.clear();
    state = initial();
    sheet = sheets.bind(data.personal);
    if (sheet) Object.assign(state, restoreSheet(sheet, next));
    inspectedId = null;
    dropdown.close();
    if (warnings.open) warnings.close();
  } else if (!sameView) {
    const previousRepresentative = state.selected;
    if (sheet) {
      const restored = restoreSheet(sheet, next);
      // Only revive a dormant node when its ID becomes available. Replaying
      // the saved highlights on every scan would undo representative pruning.
      if ([...restored.selection.nodes].some((id) => !state.placed.has(id))) {
        const { nodes, direct } = restored.selection;
        const { claims, anchor } = selectedItems(state);
        Object.assign(state, selectionFields(next, nodes, direct, claims, anchor, state.mark));
      }
      for (const id of restored.placed) state.placed.add(id);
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
    const { nodes, direct, claims, anchor } = selectedItems(state);
    const kept = [...nodes].filter((id) => state.placed.has(id));
    const valid = [...claims].filter((id) => isClaim(next.byId.get(id)));
    const base = isClaim(next.byId.get(anchor)) ? anchor : null;
    const nextSelection = selectionFields(next, kept, direct, valid, base, state.mark);
    if (previousRepresentative && nextSelection.selected !== previousRepresentative) {
      const related = valid.filter((id) => next.byId.get(id).nodes.includes(nextSelection.selected));
      Object.assign(state, selectionFields(next, kept, direct, related,
        related.includes(base) ? base : null, state.mark));
    } else Object.assign(state, nextSelection);
  }
  shortcutSettings.bindProject(data, personalQueue);
  index = next;
  history.refresh();
  catalog = data;
  nextScan = Date.now() + 5000;
  stale = false;
  problems = new Set(data.report.issues.flatMap((issue) => issue.targets));
  listProblems = problemLabels(data.report.issues, index.byId);
  // Warning and path changes must not replace a live list or navigation button.
  if (recentChanged || replaceVisits) recent.bind(data, reset || replaceVisits);
  favorites.bind(data, projectChanged || replacePins);
  if (!sameView) sheets.paint();
  $("#folder-parent").textContent = data.folderParent || "";
  $("#folder-separator").textContent = data.folderParent ? "\\" : "";
  $("#folder").textContent = data.folder;
  $("#folder").hidden = false;
  const folderPath = $("#folder-path").textContent;
  $("#folder-path").title = folderPath;
  $("#choose span").textContent = "폴더 변경";
  $("#choose span").classList.add("rg-sr");
  $("#choose").setAttribute("aria-label", "폴더 변경");
  $("#choose").title = "폴더 변경 · 현재 폴더 " + folderPath;
  if (!window.__RULEGRAPH_DEV_TITLE__) document.title = data.folder + " — Z3 Rulebook";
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
  $("#library-toggle").hidden = $("#work").hidden = false;
  if (reset) panes.layout();
  if (!sameView) draw(false, reset, reset ? sheet?.board : graph.snapshot());
  palette.bind(replaceSearch);
  if (!sameView || replaceSearch) palette.refresh();
  if (!sameView) {
    if (!panel.hidden) reportContent();
    else $("#entries").replaceChildren();
  }
  if (warnings.open) warningContent();
  if (menuChanged) notice("대상이 변경되어 선택 메뉴를 닫았습니다.");
  else normalNotice();
}
// F04 can await this before releasing the profile. False keeps the current
// edits and the retry action available to the user.
export async function flushPersonal() {
  await shortcutSettings.flush();
  await waitForZoom();
  const ok = !personalQueue || await personalQueue.flush();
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
    palette.close();
    list.cancel();
    favorites.cancel();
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
          force: action==="palette" || (catalog?.watching === false && Date.now() >= nextScan),
          project: catalog?.project || "",
          revision: stale ? 0 : catalog?.revision || 0,
        });
    // During a dev reload the native folder may arrive before the saved
    // WebView zoom. Fit the board only after the caption and viewport agree.
    if (data && !catalog) await waitForZoom();
    if (data) apply(data, !choosing);
    else if (choosing) catalog ? normalNotice() : notice();
  } catch (err) {
    if (!choosing && catalog) {
      pendingScan = null;
      graph.cancel();
      list.cancel();
      favorites.cancel();
      stale = true;
      palette.close();
      $("#command-palette").hidden = true;
      dropdown.close();
      $("#entries").replaceChildren();
      if (warnings.open) warnings.close();
      $("#library-toggle").hidden = $("#work").hidden = true;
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
$("#retry-save").onclick = () => {
  if (personalQueue && !writer) void personalQueue.retry();
  return shortcutSettings.retry();
};
// showModal() would also make the window controls inert. Constrain the
// modal layer to the workspace and leave its sibling caption operable.
function showContentDialog(dialog) {
  if (!window.__RULEGRAPH_CAPTION__) return dialog.showModal();
  const origin = document.activeElement;
  const siblings = [...dialog.parentElement.children]
    .map(el => el.matches(".titlebar") ? el.querySelector("header") : el)
    .filter(el => el !== dialog && !el.inert);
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
function updateHelpKeys() {
  const keys = CANVAS_TAB_KEYS.map(({command}) => shortcuts.localKeys(command).join(" / ") || "미지정");
  $("#help-tab-keys").textContent = keys.every((key,i) => key===CANVAS_TAB_KEYS[i].key)
    ? "Ctrl+1~8로 왼쪽부터 해당 캔버스 탭으로 이동"
    : keys.map((key,i) => `${i+1}번째 ${key}`).join(" · ");
  for (const row of $("#help-sheet").querySelectorAll("[data-help-command]")) {
    row.textContent = shortcuts.localKeys(row.dataset.helpCommand).join(" / ") || "미지정";
  }
}
$("#help").onclick = () => {
  dropdown.close();
  updateHelpKeys();
  showContentDialog($("#help-sheet"));
};

const guide = $("#ai-guide");
const guideSource = $("#ai-guide-source");
const guideCopy = $("#ai-guide-copy");
const guideStatus = $("#ai-guide-status");
guide.ontoggle = async () => {
  if (!guide.open || guide.getAttribute("aria-busy") === "true") return;
  guideStatus.textContent = "";
  if (guideSource.value) return;
  guide.setAttribute("aria-busy", "true");
  try {
    const text = await invoke("ai_data_guide");
    if (typeof text !== "string" || !text.trim()) throw Error("empty guide");
    guideSource.value = text;
    guideCopy.disabled = false;
  } catch {
    guideStatus.textContent = "안내서를 불러오지 못했습니다. 접었다가 다시 열어 주세요.";
  } finally {
    guide.removeAttribute("aria-busy");
  }
};
guideCopy.onclick = async () => {
  guideCopy.disabled = true;
  try {
    await navigator.clipboard.writeText(guideSource.value);
    guideStatus.textContent = "안내서를 복사했습니다.";
  } catch {
    guideSource.focus();
    guideSource.select();
    guideStatus.textContent = "선택된 안내서를 Ctrl+C로 복사하세요.";
  } finally {
    guideCopy.disabled = false;
  }
};
$("#help-sheet").addEventListener("close", () => { guide.open = false; });

commands.register({
  id: "verification.toggle",
  title: "검증 결과 열기·닫기",
  accepts: (focus) => focus === undefined || typeof focus === "boolean",
  enabled: (ctx) => ctx.rulesView && !$("#issues").disabled,
  run(focus = true) {
    sheets.hideExplorer();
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
root.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.rule) highlight(d.rule, ev.altKey, modeOf(ev));
  if (d.restore) showHidden([d.restore]);
  if (d.open || d.nodeOpen) void commands.run("document.open", articleTarget(btn));
});
function hover(ev, on) {
  const b = ev.target.closest("[data-mark],[data-rule]");
  if (!b || b.contains(ev.relatedTarget)) return;
  hoverWires(on ? [b.dataset.mark || b.dataset.rule] : []);
}
let wireHover = new Set();
function hoverWires(ids) {
  if (wireHover.size === ids.length && ids.every((id) => wireHover.has(id))) return;
  const previous = wireHover;
  wireHover = new Set(ids);
  for (const el of $$("[data-mark],[data-rule],[data-wire]")) {
    const id = el.dataset.mark || el.dataset.rule || el.dataset.wire;
    if (wireHover.has(id) || previous.has(id)) el.classList.toggle("hot", wireHover.has(id));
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
        selection: selectionSnapshot(state),
        placed: [...state.placed],
        hidden: [...state.hidden],
        folded: [...state.folded],
        library: state.library,
        expanded: [...state.expanded],
        companions: [...state.companions],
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
      state.library = view.library ?? state.library;
      state.expanded = new Set(view.expanded);
      state.companions = new Set(view.companions);
      Object.assign(state, restoredSelection(view, index, state.placed));
      draw(false, true, view.board);
    } catch {
      state = initial();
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
      apply(next, false, args);
      return {project};
    } finally { finishLoad(); }
  }
  if (project !== (catalog?.project ?? null) || stale) throw Error("TARGET_CHANGED");
  const snapshot = () => ({
    sheetId: "main", project, selected: [...selectedItems(state).nodes],
    representative: state.selected, marks: [...selectedItems(state).claims],
    placed: [...state.placed], hidden: [...state.hidden], mark: state.mark,
    folded: [...state.folded], query: palette.findQuery(), board: graph.snapshot(),
    appZoom: currentZoom(), dragging:graph.dragging() || list.dragging() || favorites.dragging(), verificationVisible:!panel.hidden,
    dialogOpen: shortcutSettings.isOpen() || !!document.querySelector("dialog[open]"),
  });
  if (command === "state") return snapshot();
  if (command !== "flush" && !palette.isCodex()) palette.close();
  if (command === "dialog.close") {
    if (args.dialog === "settings" && shortcutSettings.isOpen()) await shortcutSettings.close();
    else if (args.dialog === "help" && $("#help-sheet").open) $("#help-sheet").close();
    else throw Error("TARGET_CHANGED");
    return snapshot();
  }
  if (busy || graph.dragging() || list.dragging() || favorites.dragging() || menu.visible() || queuedChoose || $("#choose").disabled ||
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
  const targets = (ids, check) => {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
        ids.some(id => typeof id !== "string" || !id)) throw Error("INVALID_REQUEST");
    ids.forEach(check);
    return ids;
  };
  const explicit = (check) => {
    if (("id" in args) === ("ids" in args)) throw Error("INVALID_REQUEST");
    return targets("id" in args ? [args.id] : args.ids, check);
  };
  const claim = (id) => {
    if (!isClaim(index.byId.get(id))) throw Error("TARGET_CHANGED");
  };
  switch (command) {
    case "node.show":
    case "selection.set": {
      const select = command === "selection.set";
      const ids = select ? explicit(node) : targets(args.ids, node);
      if (!select && !ids.length) throw Error("INVALID_REQUEST");
      const claims = targets(args.claims ?? [], claim);
      const before = history.snapshot();
      for (const id of ids) {
        state.hidden.delete(id);
        state.placed.add(id);
      }
      if (select) Object.assign(state, selectionFields(index, ids, ids.at(-1), claims));
      draw();
      history.record(before);
      break;
    }
    case "node.hide": {
      const ids = explicit(node);
      if (!ids.length) throw Error("INVALID_REQUEST");
      if (ids.some(id => !state.placed.has(id))) throw Error("TARGET_CHANGED");
      remove(ids);
      break;
    }
    case "node.move": {
      node(args.id);
      const before = history.snapshot();
      graph.moveNode(args.id, args.x, args.y);
      draw();
      history.record(before, "이동");
      break;
    }
    case "claim.highlight": {
      const ids = explicit(claim);
      const { nodes, direct } = selectedItems(state);
      Object.assign(state, selectionFields(index, nodes, direct, ids));
      graph.reveal(state.mark);
      updateSelection();
      break;
    }
    case "search.set":
      if (args.query && !palette.find(args.query)) throw Error("BUSY");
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
      const beforeZoom = graph.snapshot().camera;
      graph.zoom(args.percent / 100);
      history.camera(beforeZoom,graph.snapshot().camera);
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
