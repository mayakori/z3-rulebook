import { $, $$, cap, e, ic, root, shortcuts } from "./common.js";
import { art, neighbours } from "./project.js";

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
  const rows = [...el.querySelectorAll(".rg-lib-item:enabled")].map((btn) => btn.closest(".rg-lib-row"));
  if (!rows.length || el.querySelector(".rg-folder").ariaExpanded === "false")
    return { section, to: groups[section].ids.length, marker: el, side: "inside" };
  const same = section === drag.section;
  let to = 0;
  for (const [i, row] of rows.entries()) {
    if (same && i === drag.from) continue;
    const box = row.getBoundingClientRect();
    const down = same ? i > drag.from : section > drag.section;
    if (ev.clientY < box.top + box.height / 2 + (down ? -3 : 3)) break;
    to++;
  }
  const after = same ? to > drag.from : to === rows.length;
  return {
    section, to, marker: rows[!same && after ? to - 1 : to],
    side: same && to === drag.from ? "" : after ? "after" : "before",
  };
}

export function installLibrary({ graph, remember, open, blocked }) {
  const lib = $("#rg-lib"), ghost = $(".rg-ghost"), zone = $(".rg-dropzone");
  const announcer = $("#rg-announcer");
  let state, index, problems, groups, visible, drag, suppressUntil = 0;

  function row(doc, key) {
    const sameName = index.names.get(doc.name) > 1 || doc.conflict;
    const active = !doc.conflict && state.selected === doc.id;
    const warning = doc.conflict
      ? '<span class="badge warn">ID 충돌</span>'
      : problems.has(doc.id)
        ? '<span class="flag bad" aria-label="문제 명제와 연결">' + ic("warn") + "</span>"
        : "";
    return (
      '<div class="rg-lib-row' + (active ? " is-active" : "") +
      '"><button class="rg-lib-item" data-list="' + e(doc.id) +
      '" aria-pressed="' + active + '" title="' + e(doc.file) +
      '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"' +
      ' aria-description="목록에서 끌어 순서와 분류를 바꾸거나 노드 뷰에 놓으세요."' +
      (doc.conflict ? " disabled" : "") + ">" + art(doc) +
      '<span class="entry-name">' + e(doc.name) +
      (sameName ? "<small>" + e(doc.file) + "</small>" : "") + "</span>" +
      (key === category(doc) ? "" : '<span class="rg-kind">' + e(category(doc)) + "</span>") +
      warning + "</button></div>"
    );
  }

  function render(sheet, docs, flags) {
    cancel();
    const refocus = state === sheet && index !== docs && lib.contains(document.activeElement)
      ? document.activeElement.dataset : null;
    if (state !== sheet) suppressUntil = 0;
    state = sheet;
    index = docs;
    problems = flags;
    const q = normalize($("#find").value);
    groups = sections(index.nodes, state.library);
    const results = q ? groups.map(({ key, docs }) => ({
      key, docs: docs.filter((doc) => normalize(doc.name).includes(q)),
    })).filter((g) => g.docs.length) : groups;
    visible = results.map((g) => ({ key: g.key, ids: movableIds(g) }));
    const count = results.reduce((n, g) => n + g.docs.length, 0);
    $("#count").textContent = q ? count + " / " + index.nodes.length : count;
    lib.innerHTML = results.map(({ key, docs }, i) => {
      const closed = !q && state.folded.has(key);
      const current = docs.some((doc) => !doc.conflict && doc.id === state.selected);
      return (
        '<section class="rg-group"><h3><button class="rg-folder' + (current ? " is-current" : "") +
        '" data-group="' + e(key) + '" aria-expanded="' + !closed +
        '" aria-controls="rg-entries-' + i + '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"' +
        ' aria-description="클릭으로 접거나 펼치고, 제목을 끌어 순서를 바꿉니다."' +
        (q ? " disabled" : "") + ">" + ic("right") +
        "<span>" + e(key) + '</span><span class="rg-qty">' + docs.length +
        '</span></button></h3><div class="rg-entries" id="rg-entries-' + i +
        '"' + (closed ? " hidden" : "") + ">" +
        (docs.map((doc) => row(doc, key)).join("") || '<span class="rg-folder-empty">비어 있음</span>') +
        "</div></section>"
      );
    }).join("") || '<p class="hint">' +
      (q ? "일치하는 노드가 없습니다." : "등록된 노드가 없습니다.") + "</p>";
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
    button.focus({ preventScroll: true });
    remember();
  }
  function source(button) {
    const id = button.dataset.list;
    const key = button.closest("section").querySelector("button").dataset.group;
    const section = visible.findIndex((g) => g.key === key);
    const from = visible[section].ids.indexOf(id);
    return { id, section, from, button };
  }
  function reorder(src, section, to) {
    const dst = visible[section];
    if (!dst || (src.section === section && src.from === to)) return;
    const old = state.library ?? { groups: [], order: [], moved: [] };
    const keys = groups.map((g) => g.key);
    const allKeys = [...new Set([...old.groups, ...keys])];
    if (src.id === undefined) {
      if (src.section === section) return;
      const key = keys[src.section];
      state.library = { ...old, groups: insert(allKeys, key, keys, section) };
      announcer.textContent = key + " 분류를 " + (section + 1) + "번째로 이동했습니다.";
    } else {
      const doc = index.byId.get(src.id);
      const moved = new Map(old.moved);
      const order = [...new Set([...old.order, ...groups.flatMap(movableIds)])];
      if (category(doc) === dst.key) moved.delete(src.id);
      else moved.set(src.id, dst.key);
      state.library = {
        groups: allKeys,
        order: insert(order, src.id, dst.ids, to),
        moved: [...moved],
      };
      state.folded.delete(dst.key);
      announcer.textContent = doc.name + " 항목을 " + dst.key + " 분류의 " + (to + 1) + "번째로 이동했습니다.";
    }
    render(state, index, problems);
    remember();
    focus(src.button.dataset);
  }
  function step(src, direction) {
    const section = src.section + direction;
    if (src.id === undefined) return reorder(src, section);
    const to = src.from + direction;
    if (to >= 0 && to < visible[src.section].ids.length)
      return reorder(src, src.section, to);
    if (visible[section]) reorder(src, section, direction < 0 ? visible[section].ids.length : 0);
  }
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
    if (!btn || drag || blocked() || (ev.detail && performance.now() < suppressUntil)) return;
    if (btn.hasAttribute("data-group")) return fold(btn);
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
    d.source = d.button.closest(d.id === undefined ? ".rg-group" : ".rg-lib-row");
    d.source.classList.add("is-drag-source");
    if (d.id === undefined) ghost.textContent = visible[d.section].key;
    else {
      const doc = index.byId.get(d.id);
      ghost.innerHTML = art(doc) + "<div>" + e(doc.name) + "</div>";
      const names = [...neighbours(state, index, d.id)].map((id) => index.byId.get(id).name);
      zone.querySelector("span").textContent = names.length ? "함께 표시　" + names.join(" · ") : "여기에 놓기";
      d.drop = graph.listDrop(d.id);
    }
    ghost.hidden = false;
  }
  function cancel() {
    const d = drag;
    drag = null;
    if (!d?.active) return;
    d.drop?.cancel();
    mark(null);
    ghost.hidden = zone.hidden = true;
    d.source.classList.remove("is-drag-source");
    if (lib.hasPointerCapture(d.pointer)) lib.releasePointerCapture(d.pointer);
    suppressUntil = performance.now() + 130;
  }
  lib.addEventListener("pointerdown", (ev) => {
    const btn = ev.target.closest("button:enabled");
    if (!btn || drag || blocked() || ev.button !== 0 || !ev.isPrimary) return;
    suppressUntil = 0;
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
    if (drop) open(d.id, ev, drop);
    else if (slot?.side) reorder(d, slot.section, slot.to);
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
  return { render, cancel, dragging: () => !!drag };
}
