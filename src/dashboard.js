import { root, $, $$, e, cap, ic, openNativeDocument } from "./common.js";
import {
  items,
  ids,
  has,
  rule,
  name,
  value,
  relations,
  subjects,
  linked,
  other,
  art,
} from "./model.js";
import { intentArticle, includePhoto } from "./render.js";
import { issueDropdown } from "./issue-dropdown.js";

async function openDocument(id) {
  if (!rule(id)) return;
  stopPeek();
  hideDrawer();
  try {
    await openNativeDocument(id);
    status.textContent = "";
  } catch (err) {
    status.textContent = "세부 설명 창을 열지 못했습니다. " + String(err);
  }
}
const board = $("#rg-board"),
  world = $("#rg-world"),
  side = $("#rg-inspect-body");
const folderLabels = {
  facilities: "설비",
  resources: "자원",
  upgrades: "강화",
};
const folderKeys = Object.keys(folderLabels);
const defaultFolder = (id) =>
  folderKeys.find((k) => folderLabels[k] === items[id].kind);
let folders = folderKeys.map((key) => ({
  key,
  entries: ids.filter((id) => defaultFolder(id) === key),
}));
const libraryOrder = () => folders.flatMap((g) => g.entries);
const folded = new Set();
const cfg = { drawings: true, dots: true, curves: true, labels: true };
const input = $("#rg-input"),
  status = $("#rg-message"),
  ghost = $(".rg-ghost");
const W = () => board.clientWidth,
  H = () => board.clientHeight;
let roots = ["t"],
  hiddenNodes = [],
  sel = "t",
  selected = "",
  inspectOnly = false,
  positions = {},
  layers = [],
  coords = {},
  z = 1,
  shift = { x: 0, y: 0 };
let moved = null,
  suppress = false,
  preview = false;
const focusId = () => selected;
const drafts = new Map();
const shownRoots = () => roots.filter((id) => !hiddenNodes.includes(id));
const requestRoots = () => (inspectOnly && sel ? [sel] : shownRoots());
const draftKey = () => JSON.stringify([sel, selected, ...requestRoots()]);
// Expand the neighborhood before applying the view filter so removing a center keeps its neighbors.
const neighborhood = () =>
  relations.filter((r) => roots.includes(r.a) || roots.includes(r.b));
const visibleEdges = () =>
  neighborhood().filter(
    (r) => !hiddenNodes.includes(r.a) && !hiddenNodes.includes(r.b),
  );
const visibleIds = () =>
  [...new Set([...roots, ...neighborhood().flatMap((r) => [r.a, r.b])])].filter(
    (id) => !hiddenNodes.includes(id),
  );
const canvasNode = (id) => $('[data-el="' + id + '"]');
const compact = () => root.clientWidth <= 605;
const notes = () =>
  focusId()
    ? [rule(focusId())]
    : inspectOnly && sel
      ? linked(sel)
      : visibleEdges();
const issueToggle = $("[data-act=violation]"),
  issueList = $("#rg-issues");
const { close: closeIssues, open: openIssues } = issueDropdown(issueToggle, issueList, () => {
  stopPeek();
});
const historyControls = Object.fromEntries(
  ["undo", "redo", "back", "forward"].map((k) => [
    k,
    $('[data-act="' + k + '"]'),
  ]),
);
const visitsBefore = [],
  visitsAfter = [];
let past = [],
  future = [],
  baseline = "",
  wheelTime = -Infinity;
function snapshot() {
  return JSON.stringify({
    roots,
    hiddenNodes,
    sel,
    selected,
    inspectOnly,
    positions,
    layers,
    z,
    shift,
    folders,
  });
}
function bookmark() {
  return { scene: baseline, past: past.slice(), future: future.slice() };
}
function pushStep(stack, value) {
  stack.push(value);
  if (stack.length > 80) stack.shift();
}
function updateHistory() {
  historyControls.back.disabled = !visitsBefore.length;
  historyControls.forward.disabled = !visitsAfter.length;
  historyControls.undo.disabled = !past.length;
  historyControls.redo.disabled = !future.length;
}
function resetHistory() {
  past = [];
  future = [];
  visitsBefore.length = 0;
  visitsAfter.length = 0;
  wheelTime = -Infinity;
  baseline = snapshot();
  updateHistory();
}
function remember(mode) {
  const next = snapshot();
  if (next === baseline) {
    updateHistory();
    return;
  }
  const now = performance.now();
  if (mode === "visit" || mode === "both") {
    pushStep(visitsBefore, bookmark());
    visitsAfter.length = 0;
  }
  if (mode !== "visit" && mode !== "desktop") {
    if (mode !== "wheel" || now - wheelTime > 360) pushStep(past, baseline);
    if (past.at(-1) === next) past.pop();
    future = [];
  }
  wheelTime = mode === "wheel" ? now : -Infinity;
  baseline = next;
  updateHistory();
}
function stepHistory(act) {
  if (moved || historyControls[act].disabled) return;
  const browse = act === "back" || act === "forward",
    reverse = act === "back" || act === "undo";
  const fromVisits = reverse ? visitsBefore : visitsAfter,
    toVisits = reverse ? visitsAfter : visitsBefore;
  let next;
  if (browse) {
    const entry = fromVisits.pop();
    pushStep(toVisits, bookmark());
    next = entry.scene;
    past = entry.past;
    future = entry.future;
  } else {
    const from = reverse ? past : future,
      to = reverse ? future : past;
    if (fromVisits.at(-1)?.scene === from.at(-1)) {
      fromVisits.pop();
      pushStep(toVisits, bookmark());
    }
    next = from.pop();
    pushStep(to, baseline);
  }
  const restored = JSON.parse(next);
  ({
    roots,
    hiddenNodes,
    sel,
    selected,
    inspectOnly,
    positions,
    layers,
    z,
    shift,
  } = restored);
  if (!browse) folders = restored.folders;
  baseline = snapshot();
  wheelTime = -Infinity;
  preview = false;
  hideDrawer();
  closeIssues();
  render();
  updateHistory();
  persist();
  $("#rg-announcer").textContent =
    historyControls[act].getAttribute("aria-label") +
    " · " +
    (sel ? name(sel) : visibleIds().length ? "선택 없음" : "빈 그래프");
}
const viewKey = "rulegraph.preview.view.v1";
function persist() {
  const content = {
    roots,
    hiddenNodes,
    sel,
    selected,
    inspectOnly,
    positions,
    layers,
    z,
    shift,
    folders,
    folded: [...folded],
  };
  try {
    localStorage.setItem(viewKey, JSON.stringify(content));
  } catch {
    /* Ephemeral profiles can still use the graph. */
  }
}
function save(mode = "edit") {
  remember(mode);
  persist();
}
function restore() {
  let p;
  try {
    p = JSON.parse(localStorage.getItem(viewKey));
  } catch {
    return;
  }
  if (!p || !Array.isArray(p.roots)) return;
  restoreFolders(p);
  roots = [...new Set(p.roots.filter(has))];
  hiddenNodes = Array.isArray(p.hiddenNodes)
    ? [...new Set(p.hiddenNodes.filter(has))]
    : [];
  sel =
    p.sel === ""
      ? ""
      : visibleIds().includes(p.sel)
        ? p.sel
        : shownRoots()[0] || "";
  inspectOnly = !!sel && (p.inspectOnly === true || !roots.includes(sel));
  const attachment = rule(p.selected);
  selected =
    attachment && subjects(attachment).includes(sel) ? attachment.id : "";
  layers = Array.isArray(p.layers)
    ? [...new Set(p.layers.filter((id) => visibleIds().includes(id)))]
    : [];
  positions = {};
  for (const id of visibleIds()) {
    const q = p.positions?.[id];
    if (q && Number.isFinite(q.x) && Number.isFinite(q.y))
      positions[id] = { x: cap(q.x, 0, 1), y: cap(q.y, 0, 1) };
  }
  z = cap(Number(p.z) || 1, 0.7, 1.4);
  shift = {
    x: cap(Number(p.shift?.x) || 0, -300, 300),
    y: cap(Number(p.shift?.y) || 0, -300, 300),
  };
  return true;
}
function restoreFolders(p) {
  const known = new Set(),
    placed = new Set(),
    next = [];
  for (const section of Array.isArray(p.folders) ? p.folders : []) {
    if (!section || !folderKeys.includes(section.key) || known.has(section.key))
      continue;
    known.add(section.key);
    const entries = [];
    for (const id of Array.isArray(section.entries) ? section.entries : []) {
      if (has(id) && !placed.has(id)) {
        entries.push(id);
        placed.add(id);
      }
    }
    next.push({ key: section.key, entries });
  }
  const order = Array.isArray(p.libraryOrder)
    ? [...new Set([...p.libraryOrder.filter(has), ...ids])]
    : ids;
  for (const key of [...order.map(defaultFolder), ...folderKeys]) {
    if (known.has(key)) continue;
    known.add(key);
    next.push({ key, entries: [] });
  }
  for (const id of order)
    if (!placed.has(id))
      next.find((g) => g.key === defaultFolder(id)).entries.push(id);
  folders = next;
  folded.clear();
  if (Array.isArray(p.folded))
    for (const key of p.folded) if (known.has(key)) folded.add(key);
}
const folderOf = (id) => folders.find((g) => g.entries.includes(id));
const groupButton = (key) => $('.rg-folder[data-id="' + key + '"]');
function library() {
  $("#rg-lib").innerHTML = folders
    .map(({ key, entries }) => {
      const label = folderLabels[key],
        open = !folded.has(key);
      const rows = entries
        .map(
          (id) =>
            '<div class="rg-lib-row' +
            (id === sel ? " is-active" : "") +
            '">' +
            '<button type="button" data-act="pick" class="rg-lib-item" data-id="' +
            id +
            '" aria-pressed="' +
            (id === sel) +
            '" aria-label="' +
            name(id) +
            ' 중심으로 보기" aria-description="목록 안에서 끌어 순서를 바꾸거나 그래프에 끌어 놓으세요." aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">' +
            art(id) +
            '<span class="rg-railword">' +
            name(id) +
            "</span>" +
            (defaultFolder(id) !== key
              ? '<span class="rg-kind">' + items[id].kind + "</span>"
              : "") +
            "</button></div>",
        )
        .join("");
      return (
        '<section class="rg-group" data-folder="' +
        key +
        '">' +
        '<h3><button type="button" class="rg-folder' +
        (entries.includes(sel) ? " is-current" : "") +
        '" data-act="folder" data-id="' +
        key +
        '" aria-label="' +
        label +
        ' 섹션" aria-controls="rg-entries-' +
        key +
        '" aria-expanded="' +
        open +
        '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" aria-description="클릭으로 접거나 펼치고, 제목을 끌어 순서를 바꿉니다.">' +
        ic("right") +
        label +
        '<span class="rg-qty">' +
        entries.length +
        "</span></button></h3>" +
        '<div id="rg-entries-' +
        key +
        '" class="rg-entries"' +
        (open ? "" : " hidden") +
        ">" +
        (rows || '<span class="rg-folder-empty">비어 있음</span>') +
        "</div></section>"
      );
    })
    .join("");
  updateLibraryHints();
}
function updateLibraryHints() {
  const iconOnly = $(".rg-library").clientWidth < 80;
  for (const button of $$("#rg-lib .rg-lib-item")) {
    if (iconOnly) button.title = name(button.dataset.id);
    else button.removeAttribute("title");
  }
}
function foldFolder(key, close = !folded.has(key)) {
  const btn = groupButton(key);
  if (!btn || close === folded.has(key)) return;
  if (close) folded.add(key);
  else folded.delete(key);
  btn.setAttribute("aria-expanded", String(!close));
  $("#rg-entries-" + key).hidden = close;
  persist();
}
function withinLibrary(ev) {
  const area = $(".rg-library").getBoundingClientRect(),
    keys = $(".rg-keys").getBoundingClientRect();
  return (
    ev.clientX >= area.left &&
    ev.clientX < area.right &&
    ev.clientY >= area.top &&
    ev.clientY < (keys.height ? keys.top : area.bottom)
  );
}
function sectionSlot(key, ev) {
  if (!withinLibrary(ev)) return null;
  const groups = $$("#rg-lib .rg-group");
  const from = folders.findIndex((g) => g.key === key);
  const hit = groups.findIndex(
    (g) => ev.clientY < g.getBoundingClientRect().bottom,
  );
  const to = hit < 0 ? groups.length - 1 : hit;
  return {
    to,
    marker: groups[to],
    side: to === from ? "" : to < from ? "before" : "after",
  };
}
function listSlot(id, ev) {
  if (!withinLibrary(ev)) return null;
  const groups = $$("#rg-lib .rg-group");
  const group =
    groups.find((g) => ev.clientY < g.getBoundingClientRect().bottom) ||
    groups.at(-1);
  const key = group.dataset.folder,
    src = folderOf(id),
    dst = folders.find((g) => g.key === key);
  const rows = Array.from(group.querySelectorAll(".rg-lib-row"));
  const from = src.entries.indexOf(id),
    same = src === dst;
  if (folded.has(key) || !rows.length) {
    return { key, to: dst.entries.length, marker: group, side: "inside" };
  }
  const movingDown = folders.indexOf(src) < folders.indexOf(dst);
  let to = 0;
  for (const [i, row] of rows.entries()) {
    if (same && i === from) continue;
    const b = row.getBoundingClientRect();
    const threshold =
      b.top + b.height / 2 + ((same ? i > from : movingDown) ? -3 : 3);
    if (ev.clientY < threshold) break;
    to++;
  }
  const after = same ? to > from : to === rows.length;
  const marker = same ? rows[to] : rows[after ? to - 1 : to];
  return {
    key,
    to,
    marker,
    side: same && from === to ? "" : after ? "after" : "before",
  };
}
function markSlot(slot) {
  const active = $("#rg-lib [data-insert]");
  if (active && (!slot?.side || active !== slot.marker))
    active.removeAttribute("data-insert");
  if (slot?.side) slot.marker.dataset.insert = slot.side;
  $(".rg-library").classList.toggle("is-sorting", !!slot);
}
function reorderFolder(key, to, keyboard = false) {
  const from = folders.findIndex((g) => g.key === key);
  if (from < 0 || from === to || to < 0 || to >= folders.length) return;
  const next = folders.slice();
  const [group] = next.splice(from, 1);
  next.splice(to, 0, group);
  folders = next;
  library();
  save("edit");
  if (keyboard) groupButton(key).focus({ preventScroll: true });
  $("#rg-announcer").textContent =
    folderLabels[key] + " 섹션을 " + (to + 1) + "번째로 이동했습니다.";
}
function reorderLibrary(id, key, to, keyboard = false) {
  const src = folderOf(id),
    dst = folders.find((g) => g.key === key);
  if (!src || !dst || to < 0 || to > dst.entries.length) return;
  const from = src.entries.indexOf(id);
  if (src === dst && from === to) return;
  const next = folders.map((g) => ({
    key: g.key,
    entries: g.entries.filter((other) => other !== id),
  }));
  next.find((g) => g.key === key).entries.splice(to, 0, id);
  folders = next;
  folded.delete(key);
  library();
  save("edit");
  if (keyboard)
    $('.rg-lib-item[data-id="' + id + '"]').focus({ preventScroll: true });
  $("#rg-announcer").textContent =
    name(id) +
    " 항목을 " +
    folderLabels[key] +
    " 섹션의 " +
    (to + 1) +
    "번째로 이동했습니다.";
}
function moveLibraryKey(button, direction) {
  const id = button.dataset.id;
  if (button.matches(".rg-folder")) {
    reorderFolder(id, folders.findIndex((g) => g.key === id) + direction, true);
    return;
  }
  const src = folderOf(id),
    to = src.entries.indexOf(id) + direction;
  if (to >= 0 && to < src.entries.length) {
    reorderLibrary(id, src.key, to, true);
    return;
  }
  const dst = folders[folders.indexOf(src) + direction];
  if (dst)
    reorderLibrary(id, dst.key, direction < 0 ? dst.entries.length : 0, true);
}
function toolbar() {
  const count = visibleIds().length;
  $("[data-act=clear]").disabled = !count;
  for (const act of ["in", "out", "normal", "fit", "arrange"])
    $('[data-act="' + act + '"]').disabled = !count;
  $("[data-act=drawer]").textContent = "명제 " + linked(sel).length;
  $("#rg-empty").hidden = !!count;
  $("#rg-announcer").textContent = count
    ? (sel ? name(sel) + " 선택. " : "") +
      "그래프에 " +
      visibleIds().map(name).join(", ") +
      " 표시."
    : "그래프에서 모든 요소와 연결선을 제거했습니다.";
}
function details() {
  const x = items[sel],
    rows = linked(sel);
  const close =
    '<button type="button" class="rg-sq rg-viewrule" data-act="hide" aria-label="명제 닫기">' +
    ic("close") +
    "</button>";
  if (!x) {
    side.innerHTML =
      '<div class="rg-section"><div class="rg-aside-heading"><h2 class="rg-grow">요소 정보</h2>' +
      close +
      '</div><div class="rg-kicker" style="padding:0 12px">선택된 요소가 없습니다.</div></div>';
    return;
  }
  const def = rule("def-" + sel),
    attached = selected === def.id;
  side.innerHTML =
    '<section class="rg-section rg-rule-pair rg-identity"><div class="rg-aside-heading"><span class="rg-avatar" style="--rg-hue:var(--' +
    x.hue +
    ')">' +
    ic(x.glyph) +
    "</span>" +
    '<div class="rg-grow"><div class="rg-kicker">' +
    x.kind +
    "</div><h2>" +
    x.name +
    "</h2>" +
    (attached ? '<span class="rg-def-link">' + ic("link") + "</span>" : "") +
    "</div>" +
    close +
    "</div>" +
    '<button type="button" class="rg-rule rg-definition" data-act="rule" data-id="' +
    def.id +
    '" aria-pressed="' +
    attached +
    '" aria-label="' +
    def.name +
    " 명제 · " +
    (attached ? "선택 해제" : "Codex 요청 대상으로 선택") +
    '" aria-description="' +
    def.body +
    '">' +
    '<span class="rg-rule-caption">' +
    def.body +
    "</span></button>" +
    '<button type="button" class="rg-open-doc" data-act="document" data-id="' +
    def.id +
    '" aria-label="' +
    def.name +
    ' 세부 설명 새 창에서 열기" title="정의 명제 세부 설명 · Alt + 클릭">정의' +
    ic("pop") +
    "</button></section>" +
    '<section class="rg-rule-section"><div class="rg-between rg-rule-heading"><h3>관련 명제 <span class="rg-tally">' +
    rows.length +
    '</span></h3><span class="rg-rule-note" title="Alt로 미리보기 · Alt + 클릭으로 새 창 열기"><kbd>Alt</kbd> 설계 의도</span></div>' +
    '<div class="rg-rules">' +
    rows
      .map((r) => {
        const active = selected === r.id,
          bad = r.hue === "hot";
        return (
          '<div class="rg-rule-pair"><button type="button" class="rg-rule' +
          (bad ? " rg-bad" : "") +
          '" data-act="rule" data-id="' +
          r.id +
          '" aria-pressed="' +
          active +
          '" aria-label="' +
          r.name +
          " " +
          r.status +
          " · " +
          (active ? "선택 해제" : "Codex 요청 대상으로 선택") +
          '" style="--rg-state:var(--' +
          r.hue +
          ')">' +
          '<span class="rg-rule-line">' +
          ic(r.icon) +
          r.name +
          (bad ? '<span class="rg-pill rg-fail">위반</span>' : "") +
          (active ? ic("link") : "") +
          "</span>" +
          '<span class="rg-rule-caption">' +
          r.body.replace(
            name(other(r, sel)),
            '<b class="rg-ref">' + name(other(r, sel)) + "</b>",
          ) +
          "</span>" +
          (bad || active
            ? '<span class="rg-rule-readout" style="color:var(--rg-state)">' +
              r.result +
              (bad ? "　·　10 kW 초과" : "") +
              "</span>"
            : "") +
          '</button><button type="button" class="rg-open-doc" data-act="document" data-id="' +
          r.id +
          '" aria-label="' +
          r.name +
          ' 세부 설명 새 창에서 열기" title="세부 설명 새 창에서 열기 · Alt + 클릭">' +
          ic("pop") +
          "</button></div>"
        );
      })
      .join("") +
    "</div></section>";
}
function commandContext(selected = focusId()) {
  const chips = selected ? [sel] : requestRoots();
  let markup = chips
    .map(
      (id) =>
        '<span class="rg-ctx">' + ic(items[id].glyph) + name(id) + "</span>",
    )
    .join("");
  if (selected)
    markup +=
      '<button type="button" class="rg-ctx" data-act="unrule" aria-label="선택 명제 해제">' +
      ic("link") +
      rule(selected).name +
      ic("close") +
      "</button>";
  else if (!chips.length)
    markup = '<span class="rg-ctx">' + ic("layers") + "발전 설비</span>";
  if (!selected && notes().length)
    markup +=
      '<span class="rg-ctx rg-scope">명제 ' + notes().length + "개</span>";
  $("#rg-context").innerHTML = markup;
  const tip = rule(selected)?.owner
    ? "선택한 요소의 정의를 어떻게 변경할까요?"
    : selected
      ? "선택한 명제를 어떻게 변경할까요?"
      : sel === "t" && chips.length === 1
        ? "예: 출력 강화를 20%로 낮추고 출력 상한을 다시 검증해 줘."
        : "Codex에 요청할 내용을 입력하세요.";
  input.placeholder = root.clientWidth < 520 ? "Codex에 변경 요청…" : tip;
  const draft = drafts.get(draftKey()) || "";
  if (input.value !== draft) input.value = draft;
  status.textContent = "";
  resizeInput();
  updatePreview();
}
const nl = String.fromCharCode(10);
function makeRequest(selected = focusId()) {
  const definition = rule(selected)?.owner;
  const target = [
    ...new Set([
      ...(selected ? [sel] : requestRoots()),
      ...notes().flatMap(subjects),
    ]),
  ];
  const heading = definition
    ? rule(selected).name
    : selected
      ? name(sel) + " · " + rule(selected).name
      : requestRoots().map(name).join(", ") || "발전 설비";
  const context = [
    "[GameRules_Project / 발전 설비 / 대시보드 예시]",
    "선택 대상  " + heading,
  ];
  for (const id of target) {
    const x = items[id];
    context.push(
      "• " +
        x.name +
        " [" +
        x.kind +
        "]　" +
        (definition ? x.definition : value(id)),
    );
  }
  for (const r of notes())
    if (!r.owner)
      context.push(
        "• " +
          r.name +
          " [" +
          r.status +
          "]  " +
          r.body +
          " (" +
          r.result +
          ")",
      );
  return [...context, "", "[사용자 요청]", input.value.trim()].join(nl);
}
function updatePreview() {
  $("#rg-summary").hidden = !preview;
  $("[data-act=preview]").setAttribute("aria-expanded", preview);
  if (preview) $("#rg-summary").textContent = makeRequest();
}
function resizeInput() {
  input.style.height = "auto";
  const h = Math.max(24, input.scrollHeight);
  input.style.height = h + "px";
}
function suggestion(act, selected = focusId()) {
  const target = selected
    ? "‘" + rule(selected).name + "’ 명제"
    : requestRoots().map(name).join(", ") || "발전 설비";
  const problem = notes().find((r) => r.status === "위반");
  const requests = rule(selected)?.owner
    ? {
        ask:
          target +
          "를 바탕으로 이 요소를 둔 이유와 게임 안에서 맡는 역할을 설명해 줘.",
        propose:
          target +
          "를 처음 읽어도 이 요소가 무엇인지 알 수 있게 다듬어 줘. 관련 명제의 조건은 유지해 줘.",
        check:
          target + "와 관련 명제에서 이 요소의 의미가 일관되는지 검토해 줘.",
      }
    : {
        ask: problem
          ? "증기터빈의 출력이 석유 발전기보다 10 kW 높은 원인을 명제별로 설명해 줘."
          : target + "에 어떤 조건이 필요한지 예시를 들어 설명해 줘.",
        propose: problem
          ? "출력 강화를 30%에서 20%로 낮추고, 같은 수의 설비를 가동할 때 출력 상한을 지키는지 다시 검증해 줘."
          : target +
            "의 조건을 더 명확하게 표현해 줘. 기존 수치와 의미가 유지되는지 검증해 줘.",
        check:
          target +
          "에 적용되는 규칙을 검증하고 반례가 있다면 조건과 수치를 알려 줘.",
      };
  const original = input.value.trim();
  input.value = ((original ? original + nl : "") + requests[act]).slice(
    0,
    2000,
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus({ preventScroll: true });
}
async function copyRequest() {
  if (!input.value.trim()) {
    status.textContent = "복사할 요청을 입력하세요.";
    input.focus();
    return;
  }
  try {
    await navigator.clipboard.writeText(makeRequest());
    status.textContent =
      "요청과 선택한 근거를 복사했습니다. Codex 대화에 붙여넣으세요.";
  } catch {
    preview = true;
    updatePreview();
    const range = document.createRange();
    range.selectNodeContents($("#rg-summary"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = "선택한 요청을 Ctrl+C로 복사하세요.";
  }
}
input.addEventListener("input", () => {
  drafts.set(draftKey(), input.value);
  status.textContent = "";
  resizeInput();
  updatePreview();
});
input.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && !ev.isComposing) {
    ev.preventDefault();
    copyRequest();
  }
});
function renderNodes(animate) {
  const canvas = $("#rg-vertices");
  const visible = visibleIds(),
    r = rule(selected);
  const big = roots.length === 1 && visible.length <= 4;
  canvas.innerHTML = visible
    .map((id) => {
      const x = items[id],
        anchor = roots.includes(id),
        active = sel === id,
        neighbor = r && (r.a === id || r.b === id);
      const classes = [
        "rg-vertex",
        anchor ? "rg-placed" : "",
        active ? "rg-active" : "",
        id === "u" ? "rg-boost" : "",
        animate && !anchor ? "rg-enter" : "",
        big && anchor ? "rg-big" : "",
        neighbor && !active ? "rg-linked" : "",
      ];
      return (
        '<div data-el="' +
        id +
        '" class="' +
        classes.join(" ") +
        '" style="--rg-hue:var(--' +
        x.hue +
        ");--rg-wire:var(--" +
        (r?.hue || x.hue) +
        ')">' +
        '<button class="rg-node" type="button" data-act="pick" data-id="' +
        id +
        '" aria-pressed="' +
        active +
        '" aria-label="' +
        x.name +
        " " +
        value(id) +
        ' 선택" aria-description="Alt+클릭하면 이 노드 중심으로 전환합니다. Backspace나 Delete로 선택한 노드를 현재 화면에서만 숨깁니다." aria-keyshortcuts="Alt+Enter Backspace Delete">' +
        (cfg.drawings
          ? art(id)
          : '<span class="rg-avatar">' + ic(x.glyph) + "</span>") +
        '<span class="rg-nodecopy"><span class="rg-node-name">' +
        x.name +
        '</span><span class="rg-node-data">' +
        x.value +
        (x.unit === "%" ? "" : " ") +
        "<small>" +
        x.unit +
        "</small></span></span></button></div>"
      );
    })
    .join("");
  layout();
  if (animate) {
    for (const id of visible) {
      if (roots.includes(id)) continue;
      const d = coords[id],
        origin =
          coords[
            linked(id)
              .map((r) => other(r, id))
              .find((v) => roots.includes(v))
          ];
      if (!d || !origin) continue;
      canvasNode(id).style.setProperty(
        "--from-x",
        Math.round(0.42 * (origin.x - d.x)) + "px",
      );
      canvasNode(id).style.setProperty(
        "--from-y",
        Math.round(0.42 * (origin.y - d.y)) + "px",
      );
    }
  }
}
function preferred(w, h) {
  const x = roots[0],
    center = { x: w / 2, y: h * 0.469 };
  const spread = w < 350 ? 0.247 : 0.255;
  const slots = {};
  const add = (id, a, b) => (slots[id] = { x: w * a, y: h * b });
  if (roots.length > 1) {
    add("s", 0.248, 0.157);
    add("f", 0.752, 0.157);
    add("t", 0.248, 0.462);
    add("o", 0.752, 0.462);
    add("u", 0.38, 0.787);
  } else if (x === "t") {
    slots.t = center;
    add("s", spread, 0.145);
    add("u", 1 - spread, 0.145);
    add("o", 0.5, 0.794);
  } else if (x === "o") {
    slots.o = center;
    add("f", 0.32, 0.145);
    add("t", 0.68, 0.794);
  } else if (x) {
    const related = other(linked(x)[0], x);
    add(x, 0.43, 0.307);
    add(related, 0.57, 0.708);
  }
  return slots;
}
function holdPositions() {
  const held = {};
  for (const id of visibleIds()) {
    const point = coords[id];
    if (point) held[id] = fraction(point.x, point.y);
  }
  return held;
}
function raiseNode(id) {
  layers = layers.filter((x) => x !== id && visibleIds().includes(x));
  layers.push(id);
}
function tileWidth(id, w, single, big) {
  const facility = id === "t" || id === "o";
  return Math.round(
    big
      ? cap(w * 0.36, 112, 132)
      : facility && single
        ? cap(w * 0.43, 123, 144)
        : cap(w * 0.393, 106, facility ? 136 : 122),
  );
}
function limits(size, w, h) {
  const left = size.w / 2 + 9,
    top = size.h / 2 + 10;
  return { left, right: w - left, top, bottom: h - size.h / 2 - 39 };
}
function keepInside(point, w, h) {
  const box = limits(point, w, h);
  return {
    ...point,
    x: cap(point.x, box.left, box.right),
    y: cap(point.y, box.top, box.bottom),
  };
}
// Work in canvas coordinates. Only a collision reached from the moving tile propagates.
function slideAway(tile, obstacles, move, w, h) {
  const edges = obstacles.map((o) => ({
    x: o.x,
    y: o.y,
    rx: (o.w + tile.w) / 2,
    ry: (o.h + tile.h) / 2,
  }));
  const overlaps = (x, y, gap) =>
    edges.some(
      (o) =>
        Math.abs(x - o.x) < o.rx + gap - 0.001 &&
        Math.abs(y - o.y) < o.ry + gap - 0.001,
    );
  if (!overlaps(tile.x, tile.y, 6)) return tile;
  const bounds = limits(tile, w, h);
  for (const gap of [6, 0]) {
    const xs = [tile.x],
      ys = [tile.y];
    for (const o of edges) {
      xs.push(o.x - o.rx - gap, o.x + o.rx + gap);
      ys.push(o.y - o.ry - gap, o.y + o.ry + gap);
    }
    let result = null,
      best = Infinity;
    for (const x of xs)
      for (const y of ys) {
        if (
          x < bounds.left ||
          x > bounds.right ||
          y < bounds.top ||
          y > bounds.bottom ||
          overlaps(x, y, gap)
        )
          continue;
        const dx = x - tile.x,
          dy = y - tile.y;
        const cost = dx * dx + dy * dy - 0.01 * (dx * move.x + dy * move.y);
        if (cost < best) {
          best = cost;
          result = { ...tile, x, y };
        }
      }
    if (result) return result;
  }
  return null;
}
function pushThrough(d, destination) {
  const w = W(),
    h = H(),
    id = d.id;
  if (!w || !h) return;
  const size =
    d.kind === "node"
      ? { w: coords[id].w / z, h: coords[id].h / z }
      : {
          w: tileWidth(id, w, false, false),
          h:
            canvasNode("s")?.offsetHeight ||
            canvasNode("f")?.offsetHeight ||
            50,
        };
  const goal = keepInside(
    { ...size, x: destination.x * w, y: destination.y * h },
    w,
    h,
  );
  const pending = visibleIds()
    .filter((k) => k !== id)
    .map((k) => {
      const c = coords[k],
        p = fraction(c.x, c.y);
      return { id: k, x: p.x * w, y: p.y * h, w: c.w / z, h: c.h / z };
    });
  const start = d.lastPush || goal;
  const dx = goal.x - start.x,
    dy = goal.y - start.y;
  // Small steps keep a fast pointer from skipping a tile between two browser events.
  const steps = Math.max(
    1,
    Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 6),
  );
  const move = { x: dx / steps, y: dy / steps };
  let others = pending,
    lead = start;
  for (let i = 1; i <= steps; i++) {
    const next = { ...goal, x: start.x + move.x * i, y: start.y + move.y * i };
    const locked = [next],
      waiting = others.slice();
    let blocked = false;
    for (let j = 0; j < locked.length && waiting.length; j++) {
      const source = locked[j];
      for (let k = waiting.length - 1; k >= 0; k--) {
        const t = waiting[k];
        if (
          Math.abs(t.x - source.x) >= (t.w + source.w) / 2 + 5.999 ||
          Math.abs(t.y - source.y) >= (t.h + source.h) / 2 + 5.999
        )
          continue;
        const free = slideAway(t, locked, move, w, h);
        if (!free) {
          blocked = true;
          break;
        }
        locked.push(free);
        waiting.splice(k, 1);
      }
      if (blocked) break;
    }
    if (blocked) break;
    lead = next;
    others = locked.slice(1).concat(waiting);
  }
  d.lastPush = lead;
  if (d.kind === "node") positions[id] = { x: lead.x / w, y: lead.y / h };
  for (const t of others) {
    const p = positions[t.id];
    if (!p || Math.abs(p.x * w - t.x) + Math.abs(p.y * h - t.y) < 0.01)
      continue;
    positions[t.id] = { x: t.x / w, y: t.y / h };
    canvasNode(t.id)?.classList.add("rg-displaced");
  }
}
function plan(w, h, dim) {
  const slots = preferred(w, h),
    out = {},
    order = visibleIds();
  const priority = (id) => (positions[id] ? 2 : roots.includes(id) ? 1 : 0);
  order.sort((a, b) => priority(b) - priority(a));
  for (const id of order) {
    const size = dim[id],
      manual = positions[id];
    const halfX = size.w / 2,
      halfY = size.h / 2;
    const { left, right, top, bottom } = limits(size, w, h);
    if (manual) {
      out[id] = {
        x: cap(manual.x * w, left, right),
        y: cap(manual.y * h, top, bottom),
        ...size,
      };
      continue;
    }
    const anchorNeighbor = linked(id)
      .map((r) => other(r, id))
      .find((n) => out[n] && roots.includes(n));
    const target = slots[id];
    let dx = 0,
      dy = 0;
    if (anchorNeighbor && positions[anchorNeighbor]) {
      dx = out[anchorNeighbor].x - slots[anchorNeighbor].x;
      dy = out[anchorNeighbor].y - slots[anchorNeighbor].y;
    }
    const desired = {
      x: cap(target.x + dx, left, right),
      y: cap(target.y + dy, top, bottom),
    };
    const otherNodes = Object.values(out);
    let best = null,
      min = Infinity;
    function test(x, y) {
      let cost = (x - desired.x) ** 2 + (y - desired.y) ** 2;
      for (const v of otherNodes) {
        const gapX = Math.abs(x - v.x) - halfX - v.w / 2,
          gapY = Math.abs(y - v.y) - halfY - v.h / 2;
        const clearance = Math.max(gapX, gapY);
        if (clearance < 8) cost += 1e7 + 10000 * (8 - clearance);
        else if (clearance < 28) cost += (28 - clearance) ** 2 * 7;
      }
      if (anchorNeighbor) {
        const a = out[anchorNeighbor];
        cost +=
          Math.max(
            0,
            Math.hypot(x - a.x, y - a.y) - 0.62 * Math.min(h, Math.max(w, 350)),
          ) ** 2;
      }
      if (cost < min) {
        min = cost;
        best = { x, y, ...size };
      }
    }
    test(desired.x, desired.y);
    if (min > 0.01) {
      for (let i = 0; i <= 20; i++)
        for (let j = 0; j <= 24; j++)
          test(
            left + ((right - left) * i) / 20,
            top + ((bottom - top) * j) / 24,
          );
    }
    out[id] = best;
  }
  return out;
}
function layout() {
  const w = W(),
    h = H();
  if (!w || !h) return;
  const shown = visibleIds(),
    dims = {};
  for (const id of shown) {
    const node = canvasNode(id);
    if (!node) return;
    const big = node.classList.contains("rg-big");
    node.style.width = tileWidth(id, w, roots.length === 1, big) + "px";
    dims[id] = { w: node.offsetWidth, h: node.offsetHeight };
    const cut = [...node.querySelectorAll(".rg-node-name,.rg-node-data")].some(
      (x) => x.scrollWidth > x.clientWidth,
    );
    if (cut)
      node
        .querySelector("button")
        .setAttribute("title", name(id) + " · " + value(id));
  }
  const normal = plan(w, h, dims);
  coords = {};
  for (const id of shown) {
    const el = canvasNode(id),
      p = normal[id];
    const X = (p.x - w / 2) * z + w / 2 + shift.x,
      Y = (p.y - h / 2) * z + h / 2 + shift.y;
    coords[id] = { x: X, y: Y, w: p.w * z, h: p.h * z };
    el.style.left = X + "px";
    el.style.top = Y + "px";
    el.style.setProperty("--rg-z", z);
    const layer = layers.indexOf(id);
    el.style.zIndex = layer < 0 ? "" : String(3 + layer);
  }
  $("[data-act=normal]").textContent = Math.round(z * 100) + "%";
  $("[data-act=out]").disabled = z <= 0.7 || !shown.length;
  $("[data-act=in]").disabled = z >= 1.4 || !shown.length;
  drawWires();
}
function anchor(c, side, d = 0) {
  const v = side === "n" || side === "s";
  const sign = side === "n" || side === "w" ? -1 : 1;
  return {
    x: c.x + (v ? d : (sign * c.w) / 2),
    y: c.y + (v ? (sign * c.h) / 2 : d),
    dx: v ? 0 : sign,
    dy: v ? sign : 0,
  };
}
function detour(p, end, q, from, to, c1, c2) {
  const obstacles = Object.entries(coords)
    .filter(([id]) => id !== from && id !== to)
    .map(([, v]) => v);
  const area = (o, g) => ({
    l: o.x - o.w / 2 - g,
    r: o.x + o.w / 2 + g,
    t: o.y - o.h / 2 - g,
    b: o.y + o.h / 2 + g,
  });
  const boxes = obstacles.map((o) => area(o, 5 * z));
  let hit = false;
  for (let j = 1; j < 24 && !hit; j++) {
    const t = j / 24,
      s = 1 - t;
    const at = (k) =>
      s * s * s * p[k] +
      3 * s * s * t * c1[k] +
      3 * s * t * t * c2[k] +
      t * t * t * end[k];
    const x = at("x"),
      y = at("y");
    hit = boxes.some((b) => x > b.l && x < b.r && y > b.t && y < b.b);
  }
  if (!hit) return null;
  const a = { x: p.x + 16 * z * p.dx, y: p.y + 16 * z * p.dy },
    b = { x: q.x + 16 * z * q.dx, y: q.y + 16 * z * q.dy };
  const testBoxes = [
    ...boxes,
    area(coords[from], 3 * z),
    area(coords[to], 3 * z),
  ];
  const lanesX = [W() / 2, (a.x + b.x) / 2],
    lanesY = [(a.y + b.y) / 2];
  for (const o of testBoxes) {
    lanesX.push(o.l - 10 * z, o.r + 10 * z);
    lanesY.push(o.t - 10 * z, o.b + 10 * z);
  }
  let best = null,
    score = Infinity;
  function consider(points) {
    const route = [p, a, ...points, b, end];
    let cost = 0;
    for (let k = 1; k < route.length; k++) {
      const x = route[k - 1],
        y = route[k];
      cost += Math.hypot(y.x - x.x, y.y - x.y);
      if (y.x < 7 || y.x > W() - 7 || y.y < 5 || y.y > H() - 5) cost += 500;
      if (
        k > 1 &&
        k < route.length - 1 &&
        testBoxes.some(
          (o) =>
            Math.max(x.x, y.x) > o.l &&
            Math.min(x.x, y.x) < o.r &&
            Math.max(x.y, y.y) > o.t &&
            Math.min(x.y, y.y) < o.b,
        )
      )
        cost += 2000;
    }
    if (cost < score) {
      score = cost;
      best = route;
    }
  }
  for (const x of lanesX)
    consider([
      { x, y: a.y },
      { x, y: b.y },
    ]);
  for (const y of lanesY)
    consider([
      { x: a.x, y },
      { x: b.x, y },
    ]);
  const pts = [];
  for (const k of best) {
    let prev = pts.at(-1),
      first = pts.at(-2);
    if (prev && prev.x === k.x && prev.y === k.y) continue;
    if (
      first &&
      ((prev.x === k.x && k.x === first.x) ||
        (prev.y === k.y && k.y === first.y))
    )
      pts.pop();
    pts.push(k);
  }
  let d = p.x + " " + p.y,
    longest = 0,
    mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1],
      v = pts[i],
      b = pts[i + 1];
    const before = Math.hypot(v.x - a.x, v.y - a.y),
      after = Math.hypot(v.x - b.x, v.y - b.y);
    if (!before || !after) continue;
    if (before > longest) {
      longest = before;
      mid = { x: (v.x + a.x) / 2, y: (v.y + a.y) / 2 };
    }
    if (after > longest) {
      longest = after;
      mid = { x: (v.x + b.x) / 2, y: (v.y + b.y) / 2 };
    }
    const r = cfg.curves ? Math.min(14, before / 2, after / 2) : 0;
    d +=
      " L " +
      (v.x + ((a.x - v.x) * r) / before) +
      " " +
      (v.y + ((a.y - v.y) * r) / before) +
      " Q " +
      v.x +
      " " +
      v.y +
      " " +
      (v.x + ((b.x - v.x) * r) / after) +
      " " +
      (v.y + ((b.y - v.y) * r) / after);
  }
  return { d: d + " L " + end.x + " " + end.y, ...mid };
}
function loopSide(a, b) {
  const left = Math.min(a.x - a.w / 2, b.x - b.w / 2),
    right = Math.max(a.x + a.w / 2, b.x + b.w / 2);
  const top = Math.min(a.y - a.h / 2, b.y - b.h / 2),
    bottom = Math.max(a.y + a.h / 2, b.y + b.h / 2);
  const space = { w: left, e: W() - right, n: top, s: H() - bottom };
  for (const o of Object.values(coords)) {
    if (o === a || o === b) continue;
    const ox = o.x - o.w / 2,
      oy = o.y - o.h / 2;
    if (ox < right && ox + o.w > left) {
      if (oy >= bottom) space.s = Math.min(space.s, oy - bottom);
      if (oy + o.h <= top) space.n = Math.min(space.n, top - oy - o.h);
    }
    if (oy < bottom && oy + o.h > top) {
      if (ox >= right) space.e = Math.min(space.e, ox - right);
      if (ox + o.w <= left) space.w = Math.min(space.w, left - ox - o.w);
    }
  }
  return Object.keys(space).sort((a, b) => space[b] - space[a])[0];
}
function drawWires() {
  const entries = [];
  for (const r of visibleEdges()) {
    const { a, b } = r,
      A = coords[a],
      B = coords[b];
    if (!A || !B) continue;
    if (
      Math.abs(B.x - A.x) < (A.w + B.w) / 2 + 7 &&
      Math.abs(B.y - A.y) < (A.h + B.h) / 2 + 7
    ) {
      const direction = loopSide(A, B);
      entries.push({
        a,
        b,
        r,
        first: direction,
        last: direction,
        overlap: true,
      });
      continue;
    }
    const vertical =
      Math.abs(B.y - A.y) / (A.h + B.h) > Math.abs(B.x - A.x) / (A.w + B.w);
    let first = vertical ? (A.y < B.y ? "s" : "n") : A.x < B.x ? "e" : "w";
    if (
      Math.abs(B.y - A.y) > (A.h + B.h) / 2 + 38 &&
      Math.abs(B.x - A.x) < (A.w + B.w) / 2 + 80
    )
      first = A.y < B.y ? "s" : "n";
    const last = { s: "n", n: "s", e: "w", w: "e" }[first];
    entries.push({ a, b, r, first, last });
  }
  const sockets = {};
  for (const t of entries) {
    for (const [id, k, peer] of [
      [t.a, t.first, t.b],
      [t.b, t.last, t.a],
    ]) {
      const key = id + k;
      if (!sockets[key]) sockets[key] = [];
      sockets[key].push({
        rid: t.r.id,
        at: k === "n" || k === "s" ? coords[peer].x : coords[peer].y,
      });
    }
  }
  function port(id, k, rid) {
    const ports = sockets[id + k].sort((u, v) => u.at - v.at);
    const size = k === "n" || k === "s" ? coords[id].w : coords[id].h;
    return anchor(
      coords[id],
      k,
      ((ports.findIndex((p) => p.rid === rid) - (ports.length - 1) / 2) *
        size) /
        (ports.length + 0.45),
    );
  }
  let svg = "",
    marks = "";
  const used = [];
  $$(".rg-port").forEach((p) => p.remove());
  function socket(id, p, c) {
    const node = canvasNode(id),
      cr = coords[id];
    const s = document.createElement("span");
    s.className = "rg-port";
    s.setAttribute("aria-hidden", "true");
    s.style.left = ((p.x - cr.x) / cr.w) * 100 + 50 + "%";
    s.style.top = ((p.y - cr.y) / cr.h) * 100 + 50 + "%";
    s.style.setProperty("--rg-port", c);
    node.appendChild(s);
  }
  for (const t of entries) {
    const { a, b, r, first, last } = t;
    const err = r.id === "c",
      boost = r.id === "b",
      hot = selected === r.id;
    const color = err
      ? "var(--hotline)"
      : boost
        ? "var(--lilac)"
        : "var(--edge)";
    const dash = err || boost ? 'stroke-dasharray="5 4"' : "";
    let p = port(a, first, r.id),
      q = port(b, last, r.id);
    if (t.overlap) {
      const axis = p.dx ? "y" : "x",
        size = p.dx ? "h" : "w";
      const sign = coords[a][axis] <= coords[b][axis] ? -1 : 1;
      p = anchor(coords[a], first, sign * coords[a][size] * 0.27);
      q = anchor(coords[b], last, -sign * coords[b][size] * 0.27);
    }
    socket(a, p, color);
    socket(b, q, color);
    const end = { x: q.x + q.dx * 6 * z, y: q.y + q.dy * 6 * z };
    const len = Math.hypot(q.x - p.x, q.y - p.y) + (t.overlap ? 115 * z : 0);
    const along = Math.abs(p.dx ? end.x - p.x : end.y - p.y);
    const amount = cfg.curves ? Math.min(92, along * 0.57) : 0;
    const c1 = { x: p.x + p.dx * amount, y: p.y + p.dy * amount };
    const c2 = { x: end.x + q.dx * amount, y: end.y + q.dy * amount };
    if (t.overlap) {
      const axis = p.dx ? "x" : "y",
        normal = p.dx || p.dy;
      const reach = Math.max(p[axis] * normal, q[axis] * normal);
      const limit = normal < 0 ? 0 : p.dx ? W() : H();
      const turn =
        normal *
        Math.max(reach + 18, Math.min(limit - 9, reach + (p.dx ? 78 : 48) * z));
      c1[axis] = turn;
      c2[axis] = turn;
    }
    const strength = (hot ? 2.6 : err ? 1.95 : 1.7) * Math.max(0.8, z);
    const alpha = selected && !rule(selected)?.owner && !hot ? 0.47 : 1;
    const alt = t.overlap ? null : detour(p, end, q, a, b, c1, c2);
    const point =
      alt?.d ||
      p.x +
        " " +
        p.y +
        " C " +
        c1.x +
        " " +
        c1.y +
        " " +
        c2.x +
        " " +
        c2.y +
        " " +
        end.x +
        " " +
        end.y;
    svg +=
      '<g style="color:' +
      color +
      '" opacity="' +
      alpha +
      '"><path d="M ' +
      point +
      '" stroke="currentColor" stroke-linecap="round" fill="none" stroke-width="' +
      strength +
      '" ' +
      dash +
      "/>";
    const m = 6 * z,
      k = 3.9 * z;
    svg +=
      '<path d="M' +
      end.x +
      " " +
      end.y +
      " l" +
      (q.dx * m + q.dy * k) +
      " " +
      (q.dy * m - q.dx * k) +
      " l" +
      -2 * q.dy * k +
      " " +
      2 * q.dx * k +
      ' Z" fill="currentColor"/></g>';
    const flavor = err ? "rg-err" : boost ? "rg-fx" : "";
    const small = p.dx && len < 94;
    let label = err
      ? (small ? "" : ic("warn") + "출력 ") + "<b>≤</b>"
      : boost && small
        ? "+30%"
        : r.short;
    let mx = (p.x + q.x + 3 * (c1.x + c2.x)) / 8;
    let my = (p.y + q.y + 3 * (c1.y + c2.y)) / 8;
    if (alt) {
      mx = alt.x;
      my = alt.y;
    }
    const minWidth = err ? (small ? 29 : 78) : boost ? (small ? 42 : 78) : 87;
    let canFit =
      label && (cfg.labels || err) && len > (p.dx ? minWidth + 4 : 29);
    if (canFit) {
      const blocked = (x, y) =>
        x < minWidth / 2 ||
        x > W() - minWidth / 2 ||
        y < 12 ||
        y > H() - 12 ||
        Object.values(coords).some(
          (o) =>
            Math.abs(o.x - x) < (o.w + minWidth) / 2 + 1 &&
            Math.abs(o.y - y) < o.h * 0.5 + 13,
        ) ||
        used.some(
          (t) =>
            Math.abs(t.x - x) < (t.w + minWidth) / 2 + 1 &&
            Math.abs(t.y - y) < 25,
        );
      if (alt && blocked(mx, my)) canFit = false;
      if (!alt && blocked(mx, my)) {
        let found = false;
        for (const f of [0.32, 0.68, 0.23, 0.77]) {
          const l = 1 - f;
          const bx =
            l * l * l * p.x +
            3 * l * l * f * c1.x +
            3 * l * f * f * c2.x +
            f * f * f * end.x;
          const by =
            l * l * l * p.y +
            3 * l * l * f * c1.y +
            3 * l * f * f * c2.y +
            f * f * f * end.y;
          if (!blocked(bx, by)) {
            mx = bx;
            my = by;
            found = true;
            break;
          }
        }
        canFit = found;
      }
    }
    if (canFit) {
      used.push({ x: mx, y: my, w: minWidth });
      marks +=
        '<button type="button" class="rg-mark ' +
        flavor +
        '" data-act="rule" data-id="' +
        r.id +
        '" aria-pressed="' +
        hot +
        '" aria-label="' +
        r.name +
        ' 선택" style="left:' +
        mx +
        "px;top:" +
        my +
        'px">' +
        label +
        "</button>";
    }
  }
  $("#rg-wires").innerHTML = svg;
  $("#rg-marks").innerHTML = marks;
}
const peek = $("#rg-peek");
let altHeld = false,
  hoveredRule = null,
  peekTarget = null;
function previewTarget(node) {
  const target = node?.closest?.('[data-act="rule"],.rg-open-doc');
  return target && root.contains(target) && rule(target.dataset.id)
    ? target
    : null;
}
function fitPeek() {
  if (peek.hidden) return;
  for (const attr of ["dense", "tight", "small"])
    peek.removeAttribute("data-" + attr);
  if (peek.clientWidth < 350) peek.setAttribute("data-small", "");
  for (const attr of ["dense", "tight"]) {
    if (peek.scrollHeight <= peek.clientHeight + 1) break;
    peek.setAttribute("data-" + attr, "");
  }
}
function refreshPeek() {
  const target =
    altHeld && !moved
      ? previewTarget(hoveredRule) ||
        previewTarget(
          document.activeElement?.matches(":focus-visible")
            ? document.activeElement
            : null,
        )
      : null;
  if (target === peekTarget) return;
  peekTarget?.classList.remove("is-peeking");
  peekTarget = target;
  if (!target) {
    peek.hidden = true;
    peek.replaceChildren();
    delete peek.dataset.id;
    return;
  }
  const r = rule(target.dataset.id);
  target.classList.add("is-peeking");
  peek.dataset.id = r.id;
  peek.innerHTML = intentArticle(r, true);
  includePhoto(peek);
  peek.hidden = false;
  fitPeek();
}
function stopPeek() {
  altHeld = false;
  refreshPeek();
}
function pointAtRule(ev) {
  if (ev.pointerType === "touch" || moved) return;
  const target = previewTarget(ev.target);

  const held = ev.altKey && !ev.ctrlKey && !ev.metaKey;
  if (target === hoveredRule && held === altHeld) return;
  hoveredRule = target;
  altHeld = held;
  refreshPeek();
}
root.addEventListener("pointerover", pointAtRule);
root.addEventListener("pointermove", pointAtRule);
root.addEventListener("pointerout", (ev) => {
  if (!hoveredRule || !hoveredRule.contains(ev.target)) return;
  const next = previewTarget(ev.relatedTarget);
  if (hoveredRule === next) return;
  hoveredRule = next;
  refreshPeek();
});
root.addEventListener("focusin", refreshPeek);
root.addEventListener("focusout", () => queueMicrotask(refreshPeek));
window.addEventListener("keydown", (ev) => {
  if (ev.key !== "Alt" || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
  altHeld = true;
  refreshPeek();
  if (peekTarget) ev.preventDefault();
});
window.addEventListener("keyup", (ev) => {
  if (ev.key === "Alt" || !ev.altKey) stopPeek();
});
window.addEventListener("blur", stopPeek);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopPeek();
});
function render(animate = false) {
  stopPeek();
  hoveredRule = null;
  library();
  toolbar();
  details();
  commandContext();
  renderNodes(animate);
}
function hideDrawer() {
  $(".rg-main").classList.remove("rg-show");
  $("[data-act=drawer]").setAttribute("aria-expanded", "false");
}
function showDrawer() {
  $(".rg-main").classList.add("rg-show");
  $("[data-act=drawer]").setAttribute("aria-expanded", "true");
}
function resetCamera() {
  z = 1;
  shift = { x: 0, y: 0 };
}
function zoomStep(direction, point) {
  if (!visibleIds().length) return;
  const next = cap((Math.round(z * 10) + direction) / 10, 0.7, 1.4);
  if (next === z) return;
  if (point) {
    const rect = board.getBoundingClientRect();
    const x = ((point.clientX - rect.left - rect.width / 2) * W()) / rect.width;
    const y =
      ((point.clientY - rect.top - rect.height / 2) * H()) / rect.height;
    const ratio = next / z;
    shift = {
      x: cap(x - (x - shift.x) * ratio, -W() * 0.55, W() * 0.55),
      y: cap(y - (y - shift.y) * ratio, -H() * 0.55, H() * 0.55),
    };
  }
  z = next;
  layout();
  save(point ? "wheel" : "edit");
}
board.addEventListener(
  "wheel",
  (ev) => {
    if (!ev.deltaY) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (!moved) zoomStep(-Math.sign(ev.deltaY), ev);
  },
  { passive: false },
);
function focusOne(id, ruleId = "", mode = "both") {
  sel = id;
  selected = ruleId;
  inspectOnly = false;
  roots = id ? [id] : [];
  hiddenNodes = [];
  positions = {};
  layers = [];
  resetCamera();
  hideDrawer();
  render(true);
  save(mode);
}
function hideSelectedNode() {
  const id = sel;
  if (!id || !visibleIds().includes(id)) return;
  positions = holdPositions();
  delete positions[id];
  layers = layers.filter((k) => k !== id);
  hiddenNodes.push(id);
  sel = "";
  selected = "";
  inspectOnly = false;
  preview = false;
  if (!visibleIds().length) {
    roots = [];
    hiddenNodes = [];
  }
  hideDrawer();
  render();
  save();
  $("#rg-announcer").textContent =
    name(id) + " 노드를 현재 화면에서 숨겼습니다. Ctrl+Z로 복원할 수 있습니다.";
}
function selectPlaced(id) {
  if (!coords[id]) return;
  sel = id;
  selected = "";
  inspectOnly = roots.length !== 1 || roots[0] !== id;
  const box = coords[id];
  if (
    Object.entries(coords).some(
      ([k, b]) =>
        k !== id &&
        Math.abs(box.x - b.x) < (box.w + b.w) / 2 &&
        Math.abs(box.y - b.y) < (box.h + b.h) / 2,
    )
  )
    raiseNode(id);
  for (const node of $$(".rg-vertex")) {
    const active = node.dataset.el === id;
    node.classList.toggle("rg-active", active);
    node.classList.remove("rg-linked");
    node.querySelector(".rg-node").setAttribute("aria-pressed", String(active));
  }
  library();
  toolbar();
  details();
  commandContext();
  layout();
  save("visit");
}
function changePlacement(id, location) {
  inspectOnly = false;
  const held = location ? holdPositions() : null;
  const restoring = hiddenNodes.includes(id);
  hiddenNodes = hiddenNodes.filter((x) => x !== id);
  const already = roots.includes(id);
  if (already && !location && !restoring) {
    roots = roots.filter((x) => x !== id);
    if (sel === id || !shownRoots().includes(sel)) sel = shownRoots()[0] || "";
    delete positions[id];
  } else {
    if (!already) roots.push(id);
    sel = id;
  }
  selected = "";
  const shown = visibleIds();
  for (const key of Object.keys(positions))
    if (!shown.includes(key)) delete positions[key];
  layers = layers.filter((id) => shown.includes(id));
  if (location) {
    positions = held;
    positions[id] = location;
    raiseNode(id);
  }
  hideDrawer();
  render(true);
  save();
}
function focusRule(id) {
  const r = rule(id);
  if (!r) return;
  if (r.owner) sel = r.owner;
  else if (![r.a, r.b].includes(sel)) {
    sel = roots.includes(r.a) ? r.a : roots.includes(r.b) ? r.b : r.a;
  }
  selected = selected === id ? "" : id;
  hideDrawer();
  render(false);
  save("visit");
}
function buildIssues() {
  const issues = relations.filter((r) => r.status === "위반");
  issueToggle.classList.toggle("bad", issues.length > 0);
  $("#rg-issue-count").textContent = "전체 위반 " + issues.length + "건";
  const entries = issues
    .map((r) => {
      const comparison =
        name(r.a) + " " + value(r.a) + " > " + name(r.b) + " " + value(r.b);
      return (
        '<li><button type="button" class="rg-issue" data-act="issue" data-id="' +
        r.id +
        '">' +
        ic("warn") +
        "<strong>" +
        e(r.name) +
        '</strong><span class="rg-pill rg-fail">' +
        e(r.desc || r.status) +
        "</span>" +
        '<span class="rg-comparison">' +
        e(r.id === "c" ? comparison : r.result) +
        "</span>" +
        ic("right") +
        "</button></li>"
      );
    })
    .join("");
  issueList.innerHTML = entries
    ? "<ul>" + entries + "</ul>"
    : '<div class="rg-no-issues">위반된 명제가 없습니다.</div>';
}
function visitIssue(id) {
  const r = rule(id);
  if (!r) return;
  closeIssues();
  preview = false;
  focusOne(r.a, id);
  if (compact()) showDrawer();
  side
    .querySelector('[data-act=rule][data-id="' + id + '"]')
    ?.focus({ preventScroll: true });
}
const readButton = $("[data-act=readonly]"),
  readInfo = $("#rg-reading-info");
const helpButton = $("[data-act=help]"),
  helpShade = $(".rg-help-shade"),
  closeHelpButton = $("[data-act=closeHelp]");
let returnFocus = null;
function setReadInfo(open, refocus = false) {
  readInfo.hidden = !open;
  readButton.setAttribute("aria-expanded", String(open));
  if (open) {
    closeIssues();
    stopPeek();
  }
  if (refocus) readButton.focus({ preventScroll: true });
}
function outsideReadInfo(ev) {
  if (
    !readInfo.hidden &&
    !readButton.contains(ev.target) &&
    !readInfo.contains(ev.target)
  )
    setReadInfo(false);
}
document.addEventListener("pointerdown", outsideReadInfo, true);
document.addEventListener("focusin", outsideReadInfo);
window.addEventListener("blur", () => setReadInfo(false));
function toggleHelp(open) {
  if (open === !helpShade.hidden) return;
  if (open) {
    if (moved) cancelDrag();
    returnFocus = document.activeElement;
    stopPeek();
    closeIssues();
    setReadInfo(false);
  }
  helpButton.setAttribute("aria-expanded", String(open));
  const frame = $(".rg-window");
  if (frame.querySelector(".titlebar")) {
    for (const child of frame.children)
      (child.matches(".titlebar") ? child.querySelector("header") : child).inert = open;
  } else frame.inert = open;
  helpShade.hidden = !open;
  if (open) closeHelpButton.focus({ preventScroll: true });
  else {
    const prior = returnFocus;
    returnFocus = null;
    const candidate =
      prior &&
      root.contains(prior) &&
      prior.getClientRects().length &&
      !prior.disabled
        ? prior
        : helpButton;
    candidate.focus({ preventScroll: true });
  }
}
helpShade.addEventListener("click", (ev) => {
  if (ev.target === helpShade) toggleHelp(false);
});
window.addEventListener(
  "keydown",
  (ev) => {
    if (ev.isComposing || ev.defaultPrevented) return;
    const typing =
      ev.target.isContentEditable ||
      ev.target.closest?.("input,textarea,select,[contenteditable]");
    const question =
      ev.key === "?" || ev.key === "？" || (ev.shiftKey && ev.code === "Slash");
    if (question && !typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.repeat) toggleHelp(helpShade.hidden);
      return;
    }
    if (!helpShade.hidden) {
      ev.stopPropagation();
      if (ev.key === "Escape") {
        ev.preventDefault();
        toggleHelp(false);
      } else if (ev.key === "Tab") {
        ev.preventDefault();
        closeHelpButton.focus({ preventScroll: true });
      }
      return;
    }
    if (!readInfo.hidden && ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      setReadInfo(false, true);
    }
  },
  true,
);
function action(act, id, ev) {
  if (act === "help" || act === "closeHelp") return toggleHelp(act === "help");
  if (act === "readonly") return setReadInfo(readInfo.hidden);
  if (act === "focusCodex") {
    setReadInfo(false);
    input.focus({ preventScroll: true });
    return;
  }
  if (Object.hasOwn(historyControls, act)) return stepHistory(act);
  if (act === "folder") return foldFolder(id);
  if (act === "document") return openDocument(id);
  if (act === "rule" && (ev.altKey || altHeld)) {
    ev.preventDefault();
    return openDocument(id);
  }
  if (act === "pick") {
    if (ev.target.closest(".rg-node")) {
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        focusOne(id);
      } else selectPlaced(id);
    } else if (ev.shiftKey) changePlacement(id);
    else focusOne(id);
    return;
  }
  if (act === "rule" || act === "unrule") return focusRule(id || selected);
  if (act === "drawer") {
    showDrawer();
    return;
  }
  if (act === "hide") {
    hideDrawer();
    return;
  }
  if (act === "clear") return focusOne("", "", "edit");
  if (act === "violation")
    return issueList.hidden ? openIssues(!ev.detail) : closeIssues();
  if (act === "issue") return visitIssue(id);
  if (act === "in" || act === "out") return zoomStep(act === "in" ? 1 : -1);
  if (["normal", "fit", "arrange"].includes(act)) {
    resetCamera();
    if (act === "arrange") {
      positions = {};
      layers = [];
      renderNodes(true);
    } else layout();
    save();
    return;
  }
  if (act === "preview") {
    preview = !preview;
    updatePreview();
    return;
  }
  if (act === "send") return copyRequest();
  if (["ask", "propose", "check"].includes(act)) return suggestion(act);
}
root.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-act]");
  if (!btn || btn.disabled) return;
  const { act, id } = btn.dataset;
  if (suppress && (act === "pick" || act === "folder") && ev.detail) return;
  const source = btn.closest("#rg-vertices")
    ? "#rg-vertices"
    : btn.closest("#rg-lib")
      ? "#rg-lib"
      : btn.closest("#rg-inspect")
        ? "#rg-inspect"
        : "";
  action(act, id, ev);
  if (
    !ev.detail &&
    source &&
    act !== "document" &&
    !(ev.altKey && act === "rule")
  ) {
    const next = $(source + ' [data-act="' + act + '"][data-id="' + id + '"]');
    if (next) next.focus({ preventScroll: true });
  }
});
function historyKey(ev) {
  const key = ev.key.toLowerCase();
  if (ev.key === "BrowserBack" || ev.key === "BrowserForward")
    return ev.key === "BrowserBack" ? "back" : "forward";
  if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
    if (ev.key === "ArrowLeft") return "back";
    if (ev.key === "ArrowRight") return "forward";
  }
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
    if (key === "z" || ev.code === "KeyZ") return ev.shiftKey ? "redo" : "undo";
    if (!ev.shiftKey && (key === "y" || ev.code === "KeyY")) return "redo";
  }
  return "";
}
let lastAux = 0,
  auxButton = -1;
function sideButton(ev) {
  if (ev.button !== 3 && ev.button !== 4) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!helpShade.hidden) return;
  const now = performance.now();
  if (
    ev.type !== "mousedown" &&
    auxButton === ev.button &&
    now - lastAux < 1500
  )
    return;
  auxButton = ev.button;
  lastAux = now;
  stepHistory(ev.button === 3 ? "back" : "forward");
}
for (const event of ["mousedown", "mouseup", "auxclick"])
  root.addEventListener(event, sideButton, { capture: true, passive: false });
window.addEventListener("keydown", (ev) => {
  if (ev.isComposing || ev.defaultPrevented) return;
  if (
    ev.altKey &&
    !ev.ctrlKey &&
    !ev.metaKey &&
    !moved &&
    ev.target.matches?.(".rg-lib-item,.rg-folder") &&
    ["ArrowUp", "ArrowDown"].includes(ev.key)
  ) {
    ev.preventDefault();
    ev.stopPropagation();
    stopPeek();
    moveLibraryKey(ev.target, ev.key === "ArrowUp" ? -1 : 1);
    return;
  }
  if (
    !ev.altKey &&
    !ev.ctrlKey &&
    !ev.metaKey &&
    !moved &&
    ev.target.matches?.(".rg-folder") &&
    ["ArrowLeft", "ArrowRight"].includes(ev.key)
  ) {
    ev.preventDefault();
    foldFolder(ev.target.dataset.id, ev.key === "ArrowLeft");
    return;
  }
  if (
    (ev.key === "Backspace" || ev.key === "Delete") &&
    !ev.ctrlKey &&
    !ev.altKey &&
    !ev.metaKey &&
    !ev.shiftKey
  ) {
    if (
      ev.target.isContentEditable ||
      ev.target.closest?.("input,textarea,select,[contenteditable],.rg-command")
    )
      return;
    if (moved || peekTarget || !issueList.hidden) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (!ev.repeat) hideSelectedNode();
    return;
  }
  if (
    ev.altKey &&
    !ev.ctrlKey &&
    !ev.metaKey &&
    ev.key === "Enter" &&
    ev.target.matches?.(".rg-node")
  ) {
    ev.preventDefault();
    if (!ev.repeat && !moved) {
      const id = ev.target.dataset.id;
      action("pick", id, ev);
      canvasNode(id)?.querySelector(".rg-node").focus({ preventScroll: true });
    }
    return;
  }
  const shortcut = historyKey(ev);
  if (
    shortcut &&
    !ev.target.closest?.("input,textarea,select,[contenteditable]")
  ) {
    ev.preventDefault();
    ev.stopPropagation();
    stepHistory(shortcut);
    return;
  }
  if (ev.key === "Enter" && ev.altKey && peekTarget) {
    ev.preventDefault();
    openDocument(peekTarget.dataset.id);
    return;
  }
  if (ev.key === "Escape" && !ev.isComposing) {
    if (peekTarget) stopPeek();
    else if (moved) cancelDrag();
    else if ($(".rg-main").classList.contains("rg-show")) hideDrawer();
    else if (preview) {
      preview = false;
      updatePreview();
    } else if (selected) focusRule(selected);
  }
});
function fraction(x, y) {
  return {
    x: cap(((x - shift.x - W() / 2) / z + W() / 2) / W(), 0, 1),
    y: cap(((y - shift.y - H() / 2) / z + H() / 2) / H(), 0, 1),
  };
}
function inside(ev) {
  const r = board.getBoundingClientRect();
  return (
    ev.clientX >= r.left &&
    ev.clientX <= r.right &&
    ev.clientY >= r.top &&
    ev.clientY <= r.bottom
  );
}
function pushMode(d, on) {
  if (d.kind === "pan" || !!d.push === on) return;
  d.push = on;
  $(".rg-main").classList.toggle("is-pushing", on);
  d.lastPush = null;
  if (on) {
    if (d.kind === "node") {
      const c = coords[d.id],
        p = fraction(c.x, c.y);
      d.lastPush = { x: p.x * W(), y: p.y * H(), w: c.w / z, h: c.h / z };
    } else if (positions === d.original) positions = holdPositions();
  } else $$(".rg-displaced").forEach((n) => n.classList.remove("rg-displaced"));
}
function modifyDrag(ev) {
  const d = moved;
  if (
    ev.key !== "Control" ||
    ev.repeat ||
    !d?.drag ||
    d.kind === "pan" ||
    !d.point
  )
    return;
  pushMode(d, ev.type === "keydown");
  if (d.push) {
    pushThrough(d, d.point);
    layout();
  }
}
window.addEventListener("keydown", modifyDrag);
window.addEventListener("keyup", modifyDrag);
root.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0 || !ev.isPrimary) return;
  const el = ev.target.closest("[data-act=pick],[data-act=folder]");
  if (
    !el &&
    (!ev.target.closest("#rg-world") ||
      ev.target.closest("button") ||
      ev.pointerType === "touch")
  )
    return;
  const kind = el
    ? el.matches(".rg-folder")
      ? "folder"
      : el.matches(".rg-lib-item")
        ? "library"
        : "node"
    : "pan";
  const id = el?.dataset.id;
  suppress = false;
  moved = {
    kind,
    id,
    x: ev.clientX,
    y: ev.clientY,
    pointer: ev.pointerId,
    drag: false,
    at: coords[id],
    shift: { ...shift },
    original: positions,
    order: layers,
  };
});
root.addEventListener("pointermove", (ev) => {
  if (!moved || ev.pointerId !== moved.pointer) return;
  const d = moved,
    dx = ev.clientX - d.x,
    dy = ev.clientY - d.y;
  if (!d.drag && Math.hypot(dx, dy) < 5) return;
  if (!d.drag) {
    d.drag = true;
    root.setPointerCapture(ev.pointerId);
    if (d.kind === "folder") {
      ghost.textContent = folderLabels[d.id];
      ghost.hidden = false;
      groupButton(d.id).closest(".rg-group").classList.add("is-drag-source");
    } else if (d.kind === "library") {
      ghost.innerHTML = art(d.id) + "<div>" + name(d.id) + "</div>";
      ghost.hidden = false;
      $('.rg-lib-item[data-id="' + d.id + '"]')
        .closest(".rg-lib-row")
        .classList.add("is-drag-source");
      $(".rg-dropzone span").textContent =
        "함께 표시　" +
        linked(d.id)
          .map((r) => name(other(r, d.id)))
          .join(" · ");
    } else if (d.kind === "node") {
      positions = holdPositions();
      raiseNode(d.id);
      canvasNode(d.id).classList.remove("rg-enter");
      canvasNode(d.id).classList.add("rg-moving");
    } else world.classList.add("rg-panning");
  }
  if (d.kind === "library" || d.kind === "folder") {
    const b = root.getBoundingClientRect();
    const slot =
        d.kind === "folder" ? sectionSlot(d.id, ev) : listSlot(d.id, ev),
      half = ghost.offsetWidth / 2 + 4;
    markSlot(slot);
    ghost.style.left =
      cap(ev.clientX - b.left + (slot ? half + 12 : 0), half, b.width - half) +
      "px";
    ghost.style.top = cap(ev.clientY - b.top, 28, b.height - 28) + "px";
    if (d.kind === "folder") return;
    const onBoard = inside(ev);
    $(".rg-dropzone").hidden = !onBoard;
    const rect = board.getBoundingClientRect();
    d.point = onBoard
      ? fraction(ev.clientX - rect.left, ev.clientY - rect.top)
      : null;
    pushMode(d, onBoard && ev.ctrlKey);
    if (d.push) {
      pushThrough(d, d.point);
      layout();
    } else if (!onBoard && positions !== d.original) {
      positions = d.original;
      layout();
    }
  } else {
    if (d.kind === "node") {
      d.point = fraction(d.at.x + dx, d.at.y + dy);
      pushMode(d, ev.ctrlKey);
      if (d.push) pushThrough(d, d.point);
      else positions[d.id] = d.point;
    } else
      shift = {
        x: cap(d.shift.x + dx, -W() * 0.55, W() * 0.55),
        y: cap(d.shift.y + dy, -H() * 0.55, H() * 0.55),
      };
    layout();
  }
});
function cleanDrag() {
  const d = moved;
  moved = null;
  if (!d) return;
  pushMode(d, false);
  ghost.hidden = true;
  $(".rg-dropzone").hidden = true;
  world.classList.remove("rg-panning");
  if (d.kind === "library" || d.kind === "folder") {
    markSlot(null);
    $("#rg-lib .is-drag-source")?.classList.remove("is-drag-source");
  }
  if (d.kind === "node") canvasNode(d.id)?.classList.remove("rg-moving");
  if (root.hasPointerCapture(d.pointer)) root.releasePointerCapture(d.pointer);
  if (d.drag) {
    suppress = true;
    setTimeout(() => {
      suppress = false;
    }, 130);
  }
}
function cancelDrag() {
  const d = moved;
  if (!d) return;
  if (d.kind !== "pan") {
    positions = d.original;
    layers = d.order;
  }
  shift = d.shift;
  cleanDrag();
  layout();
}
window.addEventListener("pointerup", (ev) => {
  const d = moved;
  if (!d || d.pointer !== ev.pointerId) return;
  if (d.kind === "folder") {
    const slot = d.drag ? sectionSlot(d.id, ev) : null;
    cleanDrag();
    if (slot) reorderFolder(d.id, slot.to);
    return;
  }
  if (d.drag && d.kind === "library" && !inside(ev)) {
    const slot = listSlot(d.id, ev);
    cancelDrag();
    if (slot) reorderLibrary(d.id, slot.key, slot.to);
    return;
  }
  const pushed = d.push && d.lastPush;
  cleanDrag();
  if (!d.drag) return;
  if (d.kind === "library") {
    const b = board.getBoundingClientRect();
    const placement = pushed
      ? { x: pushed.x / W(), y: pushed.y / H() }
      : fraction(ev.clientX - b.left, ev.clientY - b.top);
    changePlacement(d.id, placement);
  } else {
    layout();
    save();
  }
});
window.addEventListener("pointercancel", cancelDrag);
window.addEventListener("blur", cancelDrag);
restore();
buildIssues();
resetHistory();
render();
new ResizeObserver(() => {
  layout();
  // Wrapping the prompt can change the observed board height.
  requestAnimationFrame(resizeInput);
  updateLibraryHints();
  if (!compact()) hideDrawer();
  fitPeek();
}).observe(board);
document.fonts?.ready.then(layout);
