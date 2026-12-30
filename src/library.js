import { $, $$, cap, e, ic, root, shortcuts } from "./common.js";
import { selectedItems } from "./selection.js";
import { art, problemFlag } from "./project.js";

const category = (doc) => doc.category || "미분류";
const normalize = (text) => text.replace(/\s/g, "").toLocaleLowerCase();
const ranks = (ids = []) => new Map(ids.map((id, i) => [id, i]));
const rank = (map, key) => map.get(key) ?? Infinity;
const movableIds = ({ docs }) => docs.filter((doc) => !doc.conflict).map((doc) => doc.id);

function sections(nodes, layout) {
  const groups = new Map(nodes.map((doc) => [category(doc), []]));
  const moved = new Map(layout?.moved);
  const groupRank = ranks(layout?.groups), itemRank = ranks(layout?.order);
  for (const doc of nodes) {
    const target = !doc.conflict && moved.get(doc.id);
    (groups.get(target) ?? groups.get(category(doc))).push(doc);
  }
  return [...groups].map(([key, docs]) => ({
    key,
    docs: docs.sort((a, b) => rank(itemRank, a.id) - rank(itemRank, b.id) ||
      a.name.localeCompare(b.name, "ko")),
  })).sort((a, b) => rank(groupRank, a.key) - rank(groupRank, b.key) ||
    a.key.localeCompare(b.key, "ko"));
}

export const listOrder = (nodes, layout) => sections(nodes, layout).flatMap(movableIds);

// Move just one key relative to its visible neighbours. IDs absent during
// this scan retain their relative order, even when entire sections move.
function insert(order, key, visible, to) {
  const rest = order.filter((k) => k !== key);
  const from = visible.indexOf(key);
  const after = from < 0 ? to === visible.length : to > from;
  const anchor = visible[to] ?? visible.at(-1);
  const at = anchor === undefined ? rest.length : rest.indexOf(anchor) + Number(after);
  rest.splice(at, 0, key);
  return rest;
}

function slotAt(ev, drag, groups) {
  const r = $("#rg-lib").getBoundingClientRect();
  if (ev.clientX < r.left || ev.clientX >= r.right || ev.clientY < r.top || ev.clientY >= r.bottom)
    return null;
  const elements = $$("#rg-lib .rg-group");
  const hit = elements.findIndex((el) => ev.clientY < el.getBoundingClientRect().bottom);
  const section = hit < 0 ? groups.length - 1 : hit;
  const el = elements[section];
  if (drag.id === undefined) {
    const side = section === drag.section ? "" : section < drag.section ? "before" : "after";
    return { section, marker: el, side };
  }
  const rows = [...el.querySelectorAll(".rg-lib-item:enabled")]
    .filter((btn) => !drag.ids.includes(btn.dataset.list))
    .map((btn) => btn.closest(".rg-lib-row"));
  const same = section === drag.section;
  if (!rows.length || el.querySelector(".rg-folder").ariaExpanded === "false")
    return { section, to: rows.length, marker: el, side: "inside" };
  let to = 0;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    const down = same ? box.top > drag.y : section > drag.section;
    if (ev.clientY < box.top + box.height / 2 + (down ? -3 : 3)) break;
    to++;
  }
  const after = to === rows.length || (to > 0 && same && ev.clientY > drag.y);
  const old = groups[section].ids;
  const rest = old.filter((id) => !drag.ids.includes(id));
  rest.splice(to, 0, ...drag.ids);
  if (same && old.length === rest.length && old.every((id, i) => id === rest[i])) return null;
  return { section, to, marker: rows[after ? to - 1 : to], side: after ? "after" : "before" };
}

// Measure the actual remaining column after the icon, category, warning
// and scrollbar have taken their space. Batch writes around the layout read.
export function fitCategories(lib) {
  const tags = [...lib.querySelectorAll(".rg-kind")];
  if (!tags.length || !lib.clientWidth) return;
  for (const tag of tags) tag.hidden = false;
  const range = document.createRange();
  const tight = tags.filter((tag) => {
    const label = tag.previousElementSibling;
    const available = label.getBoundingClientRect().width;
    return [...label.children].some((line) => {
      range.selectNodeContents(line);
      return range.getBoundingClientRect().width > available;
    });
  });
  for (const tag of tight) tag.hidden = true;
}

export function installLibrary({ graph, remember, open, place, blocked, settled, history }) {
  const lib = $("#rg-lib"), ghost = $(".rg-ghost"), zone = $(".rg-dropzone");
  const announcer = $("#rg-announcer");
  let state, index, problems, groups, visible, drag, suppressClick = false;

  const select = $("#list-select"), submit = $("#list-place");
  const fit = () => fitCategories(lib);
  const observer = new ResizeObserver(fit);
  observer.observe(lib);
  document.fonts?.ready.then(fit);
  window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
  let picks = null, anchor = null;
  const ordered = (set) => groups.flatMap(movableIds).filter((id) => set.has(id));
  const unfolded = () => visible.flatMap((g) =>
    $("#find").value.trim() || !state.folded.has(g.key) ? g.ids : []);

  function paintSelection() {
    if (!state) return;
    const selected = picks ?? selectedItems(state).nodes;
    const selecting = picks !== null;
    select.setAttribute("aria-pressed", selecting);
    select.textContent = selecting ? "취소" : "선택";
    select.title = selecting ? "목록 선택 취소 · Esc" : "여러 항목 선택 · Ctrl+클릭";
    submit.hidden = !selecting;
    submit.disabled = !picks?.size;
    submit.textContent = (picks?.size ?? 0) + "개 배치";
    lib.classList.toggle("is-picking", selecting);
    for (const btn of lib.querySelectorAll("[data-list]")) {
      const on = !btn.disabled && selected.has(btn.dataset.list);
      btn.setAttribute("aria-pressed", on);
      const row = btn.closest(".rg-lib-row");
      row.classList.toggle("is-active", on);
      row.classList.toggle("is-picked", on && selecting);
    }
    for (const group of lib.querySelectorAll(".rg-group"))
      group.querySelector(".rg-folder").classList.toggle("is-current", !!group.querySelector(".is-active"));
    fit();
  }
  function clearPicks() {
    picks = anchor = null;
    paintSelection();
  }
  function pick(id, range) {
    const ids = unfolded();
    const first = ids.indexOf(anchor), last = ids.indexOf(id);
    if (last < 0) return;
    picks ??= new Set(ordered(selectedItems(state).nodes));
    if (range && first >= 0) {
      picks = new Set(ids.slice(Math.min(first,last), Math.max(first,last) + 1));
    } else {
      if (!picks.delete(id)) picks.add(id);
      anchor = id;
    }
    paintSelection();
    focus({ list: id });
  }
  select.onclick = () => {
    if (!state || blocked() || drag) return;
    if (picks) return clearPicks();
    picks = new Set();
    paintSelection();
    if (unfolded().length) focus({ list: unfolded()[0] });
  };
  function placePicked() {
    if (!picks?.size || blocked() || drag) return;
    const ids = ordered(picks);
    if (ids.length !== picks.size) return;
    clearPicks();
    place(ids);
  }
  submit.onclick = placePicked;

  function row(doc, key) {
    const sameName = index.names.get(doc.name) > 1 || doc.conflict;
    const active = !doc.conflict && (picks ?? selectedItems(state).nodes).has(doc.id);
    const warning = doc.conflict
      ? '<span class="badge warn">ID 충돌</span>'
      : problemFlag(problems.get(doc.id));
    return (
      '<div class="rg-lib-row' + (active ? " is-active" : "") +
      '"><button class="rg-lib-item" data-list="' + e(doc.id) +
      '" aria-pressed="' + active + '" title="' + e(doc.file) +
      '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"' +
      ' aria-description="목록에서 끌어 순서와 분류를 바꾸거나 노드 뷰에 놓으세요."' +
      (doc.conflict ? " disabled" : "") + ">" + art(doc) +
      '<span class="entry-name"><span class="entry-title" title="' + e(doc.name + " · " + category(doc)) +
      '">' + e(doc.name) + "</span>" +
      (sameName ? "<small>" + e(doc.file) + "</small>" : "") + "</span>" +
      (key === category(doc) ? "" : '<span class="rg-kind" title="' + e(category(doc)) + '">' + e(category(doc)) + "</span>") +
      warning + "</button></div>"
    );
  }

  function render(sheet, docs, flags) {
    cancel();
    const refocus = state === sheet && index !== docs && lib.contains(document.activeElement)
      ? document.activeElement.dataset : null;
    if (state !== sheet) {
      suppressClick = false;
      picks = anchor = null;
    } else if (picks) {
      for (const id of picks) if (docs.byId.get(id)?.kind !== "node") picks.delete(id);
      if (docs.byId.get(anchor)?.kind !== "node") anchor = null;
    }
    state = sheet;
    index = docs;
    problems = flags;
    const q = normalize($("#find").value);
    groups = sections(index.nodes, state.library);
    index.listOrder = groups.flatMap(movableIds);
    const results = q ? groups.map(({ key, docs }) => ({
      key, docs: docs.filter((doc) => normalize(doc.name).includes(q)),
    })).filter((g) => g.docs.length) : groups;
    visible = results.map((g) => ({ key: g.key, ids: movableIds(g) }));
    lib.innerHTML = results.map(({ key, docs }, i) => {
      const closed = !q && state.folded.has(key);
      const current = docs.some((doc) => !doc.conflict && doc.id === state.selected);
      return (
        '<section class="rg-group"><h3><button class="rg-folder' + (current ? " is-current" : "") +
        '" data-group="' + e(key) + '" title="' + e(key) + '" aria-expanded="' + !closed +
        '" aria-controls="rg-entries-' + i + '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"' +
        ' aria-description="클릭으로 접거나 펼치고, 제목을 끌어 순서를 바꿉니다."' +
        (q ? " disabled" : "") + ">" + ic("right") +
        "<span>" + e(key) +
        '</span></button></h3><div class="rg-entries" id="rg-entries-' + i +
        '"' + (closed ? " hidden" : "") + ">" +
        (docs.map((doc) => row(doc, key)).join("") || '<span class="rg-folder-empty">비어 있음</span>') +
        "</div></section>"
      );
    }).join("") || '<p class="hint">' +
      (q ? "일치하는 노드가 없습니다." : "등록된 노드가 없습니다.") + "</p>";
    paintSelection();
    if (refocus) focus(refocus);
  }

  function focus({ list, group }) {
    const target = $$("#rg-lib button:enabled").find((b) =>
      list === undefined ? b.dataset.group === group : b.dataset.list === list);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "nearest" });
  }
  function fold(button, closed = button.ariaExpanded === "true") {
    const key = button.dataset.group;
    if (closed === state.folded.has(key)) return;
    if (closed) state.folded.add(key);
    else state.folded.delete(key);
    button.ariaExpanded = String(!closed);
    button.closest("section").querySelector(".rg-entries").hidden = closed;
    fit();
    button.focus({ preventScroll: true });
    remember();
  }
  function source(button) {
    const id = button.dataset.list;
    const key = button.closest("section").querySelector("button").dataset.group;
    const section = visible.findIndex((g) => g.key === key);
    const from = visible[section].ids.indexOf(id);
    const current = picks ?? selectedItems(state).nodes;
    const ids = id && current.has(id) ? ordered(current) : [id];
    return { id, ids, section, from, button };
  }
  function reorder(src, section, to, after = false) {
    const dst = visible[section];
    if (!dst) return;
    const before = history().snapshot();
    const old = state.library ?? { groups: [], order: [], moved: [] };
    const keys = groups.map((g) => g.key);
    const allKeys = [...new Set([...old.groups, ...keys])];
    if (src.id === undefined) {
      if (src.section === section) return;
      const key = keys[src.section];
      state.library = { ...old, groups: insert(allKeys, key, keys, section) };
      announcer.textContent = key + " 분류를 " + (section + 1) + "번째로 이동했습니다.";
    } else {
      const moving = new Set(src.ids);
      const target = dst.ids.filter(id => !moving.has(id));
      const oldRows = groups.find(g => g.key === dst.key);
      const rest = [...new Set([...old.order, ...index.listOrder])].filter(id => !moving.has(id));
      // Anchor the block beside a visible ID. Search-filtered and dormant
      // rows keep their relative order, even across categories.
      const atEnd = to === target.length || (after && to > 0);
      const ref = target[atEnd ? to - 1 : to];
      const at = ref === undefined ? rest.length : rest.indexOf(ref) + Number(atEnd);
      rest.splice(at, 0, ...src.ids);
      const moved = new Map(old.moved);
      for (const id of src.ids) {
        const doc = index.byId.get(id);
        if (category(doc) === dst.key) moved.delete(id);
        else moved.set(id, dst.key);
      }
      const layout = { groups: allKeys, order: rest, moved: [...moved] };
      const next = sections(index.nodes,layout).find(g => g.key === dst.key);
      if (JSON.stringify(movableIds(oldRows)) === JSON.stringify(movableIds(next))) return;
      state.library = layout;
      state.folded.delete(dst.key);
      const name = src.ids.length > 1 ? src.ids.length + "개" : index.byId.get(src.id).name;
      announcer.textContent = name + " 항목을 " + dst.key + " 분류의 " + (to + 1) + "번째로 이동했습니다.";
    }
    history().record(before);
    render(state, index, problems);
    remember();
    focus(src.button.dataset);
  }
  function step(src, direction) {
    const section = src.section + direction;
    if (src.id === undefined) return reorder(src, section);
    const moving = new Set(src.ids);
    const order = visible.flatMap((g, i) => g.ids.map(id => ({id, section:i})));
    const boundary = direction < 0 ? order.find(v => moving.has(v.id)) : order.findLast(v => moving.has(v.id));
    if (!boundary) return;
    const ids = visible[boundary.section].ids;
    const index = ids.indexOf(boundary.id);
    const others = ids.filter(id => !moving.has(id));
    const pos = others.indexOf(ids[index + direction]);
    if (pos >= 0) return reorder(src, boundary.section, pos + Number(direction > 0), direction > 0);
    const adjacent = boundary.section + direction;
    if (visible[adjacent]) {
      const target = visible[adjacent].ids.filter(id => !moving.has(id));
      reorder(src, adjacent, direction < 0 ? target.length : 0);
    }
  }
  $("#library").addEventListener("keydown", (ev) => {
    if ($("#library").hidden || $("#elements-tab").getAttribute("aria-selected") !== "true") return;
    if (drag || blocked() || shortcuts.widgetBlocked(ev) || ev.target === $("#find") ||
        ev.altKey || ev.metaKey) return;
    if (ev.ctrlKey && !ev.shiftKey && ev.key.toLowerCase() === "a") {
      picks = new Set(unfolded());
      anchor = ev.target.dataset.list ?? null;
      paintSelection();
    } else if (ev.key === "Escape" && picks) clearPicks();
    else if (ev.key === "Enter" && picks?.size && ev.target.dataset.list) placePicked();
    else return;
    ev.preventDefault();
  });
  lib.addEventListener("keydown", (ev) => {
    const btn = ev.target;
    if (!btn.matches?.("button:enabled") || drag || blocked() || shortcuts.widgetBlocked(ev) ||
        ev.ctrlKey || ev.metaKey) return;
    if (ev.altKey && ["ArrowUp", "ArrowDown"].includes(ev.key)) {
      ev.preventDefault();
      step(source(btn), ev.key === "ArrowUp" ? -1 : 1);
    } else if (!ev.altKey && btn.hasAttribute("data-group") && ["ArrowLeft", "ArrowRight"].includes(ev.key)) {
      ev.preventDefault();
      fold(btn, ev.key === "ArrowLeft");
    }
  });
  lib.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button:enabled");
    if (!btn || drag || blocked(btn.hasAttribute("data-group"))) return;
    // A rerender may finish long after pointerup. Only another physical
    // press starts a new pointer gesture; keyboard activation has detail 0.
    if (ev.detail && suppressClick) {
      suppressClick = false;
      return;
    }
    if (btn.hasAttribute("data-group")) return fold(btn);
    if (ev.ctrlKey || (picks && !ev.altKey)) return pick(btn.dataset.list, ev.shiftKey && !ev.ctrlKey);
    if (picks) clearPicks();
    const keyboard = !ev.detail && btn === document.activeElement;
    open(btn.dataset.list, ev);
    if (keyboard) focus(btn.dataset);
  });

  function mark(slot) {
    const old = lib.querySelector("[data-insert]");
    if (old && (!slot?.side || old !== slot.marker)) old.removeAttribute("data-insert");
    if (slot?.side) slot.marker.dataset.insert = slot.side;
    $("#library").classList.toggle("is-sorting", !!slot);
  }
  function begin(d) {
    d.active = true;
    lib.setPointerCapture(d.pointer);
    d.sources = d.id === undefined ? [d.button.closest(".rg-group")] :
      [...lib.querySelectorAll("[data-list]:enabled")].filter(b => d.ids.includes(b.dataset.list))
        .map(b => b.closest(".rg-lib-row"));
    for (const row of d.sources) row.classList.add("is-drag-source");
    if (d.id === undefined) ghost.textContent = visible[d.section].key;
    else {
      const doc = index.byId.get(d.id);
      ghost.innerHTML = art(doc) + "<div>" + e(doc.name) + "</div>";
      if (d.ids.length > 1) ghost.textContent = d.ids.length + "개 선택";
      d.drop = graph.listDrop(d.id, d.ids);
    }
    ghost.hidden = false;
  }
  function cancel() {
    const d = drag;
    drag = null;
    // A short press is activated by the subsequent click on the same row.
    // A deferred scan must not replace that row between pointerup and click.
    if (d?.active) queueMicrotask(settled);
    else if (d) setTimeout(settled, 0);
    if (!d?.active) return;
    d.drop?.cancel();
    mark(null);
    ghost.hidden = zone.hidden = true;
    for (const row of d.sources) row.classList.remove("is-drag-source");
    if (lib.hasPointerCapture(d.pointer)) lib.releasePointerCapture(d.pointer);
    suppressClick = true;
  }
  lib.addEventListener("pointerdown", (ev) => {
    const btn = ev.target.closest("button:enabled");
    if (!btn || drag || blocked() || ev.button !== 0 || !ev.isPrimary) return;
    suppressClick = false;
    drag = { ...source(btn), pointer: ev.pointerId, x: ev.clientX, y: ev.clientY };
  });
  window.addEventListener("pointermove", (ev) => {
    const d = drag;
    if (!d || ev.pointerId !== d.pointer) return;
    if (!d.active) {
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
      begin(d);
    }
    const slot = slotAt(ev, d, visible);
    mark(slot);
    const r = root.getBoundingClientRect(), half = ghost.offsetWidth / 2 + 4;
    ghost.style.left = cap(ev.clientX - r.left + (slot ? half + 12 : 0), half, r.width - half) + "px";
    ghost.style.top = cap(ev.clientY - r.top, 28, r.height - 28) + "px";
    d.point = { clientX: ev.clientX, clientY: ev.clientY };
    zone.hidden = !d.drop?.update(ev);
  });
  window.addEventListener("pointerup", (ev) => {
    const d = drag;
    if (!d || ev.pointerId !== d.pointer) return;
    if (!d.active || blocked()) return cancel();
    const drop = d.drop?.update(ev);
    const slot = drop ? null : slotAt(ev, d, visible);
    cancel();
    if (drop && (d.ids.length > 1 || picks?.has(d.id))) {
      clearPicks();
      place(d.ids, drop);
    } else if (drop) open(d.id, ev, drop);
    else if (slot?.side) reorder(d, slot.section, slot.to, slot.side === "after");
  });
  function modifier(ev) {
    if (!drag || shortcuts.widgetBlocked(ev)) return;
    if (ev.key === "Escape" && ev.type === "keydown") {
      ev.preventDefault();
      cancel();
    } else if (ev.key === "Control" && !ev.repeat && drag.drop && !zone.hidden) {
      drag.drop.update({ ...drag.point, ctrlKey: ev.type === "keydown" });
    }
  }
  window.addEventListener("keydown", modifier, true);
  window.addEventListener("keyup", modifier);
  window.addEventListener("pointercancel", (ev) => {
    if (drag?.pointer === ev.pointerId) cancel();
  });
  lib.addEventListener("lostpointercapture", (ev) => {
    if (ev.target === lib && drag?.pointer === ev.pointerId) cancel();
  });
  window.addEventListener("blur", cancel);
  window.addEventListener("pagehide", cancel);
  return { render, cancel, paintSelection, clearPicks, focus, dragging: () => !!drag,
    picked: () => picks && ordered(picks) };
}
