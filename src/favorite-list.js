import { $, $$, e, ic, root, shortcuts } from "./common.js";
import { art, problemFlag } from "./project.js";
import { selectedItems } from "./selection.js";
import {
  pinKey,
  folderEdit,
  folderItems,
  moveItem,
  placement,
  status,
  removePins,
} from "./favorite-model.js";

export function installFavoriteList({
  get,
  change,
  menu,
  list,
  graph,
  openItem,
  openNode,
  place,
  settled,
  blocked,
}) {
  const panel = $("#favorite-panel"),
    tree = $("#favorite-list"),
    form = $("#favorite-form"),
    title = $("#favorite-title");
  const tabs = [$("#elements-tab"), $("#favorites-tab")];
  const ghost = $(".rg-ghost"),
    zone = $(".rg-dropzone");
  let editing,
    picks = null,
    anchor,
    drag,
    suppress = false;
  const folder = (id) => get().model.folders.find((f) => f.id === id);
  const item = (node) => get().model.items[Number(node.dataset.pinIndex)];
  const rows = () => $$("[data-pin-index]");
  const groups = () => $$("[data-pin-folder]");
  const keys = () => get().model.items.filter((p) => picks?.has(pinKey(p)));
  const focus = (value) => {
    const b =
      typeof value === "string"
        ? groups().find((g) => g.dataset.pinFolder === value)
        : rows().find((el) => pinKey(item(el)) === pinKey(value));
    b?.focus({ preventScroll: true });
    b?.scrollIntoView?.({ block: "nearest" });
  };

  function switchTab(fav) {
    cancel();
    picks = anchor = editing = null;
    form.hidden = true;
    if (fav) list.clearPicks();
    $("#library").classList.toggle("show-favorites", fav);
    panel.hidden = !fav;
    tabs.forEach((b, i) => {
      b.setAttribute("aria-selected", String(!!i === fav));
      b.tabIndex = !!i === fav ? 0 : -1;
    });
    render();
    tabs[Number(fav)].focus({ preventScroll: true });
  }
  tabs.forEach((b, i) => {
    b.onclick = () => switchTab(!!i);
    b.onkeydown = (ev) => {
      if (!ev.altKey && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
        ev.preventDefault();
        switchTab(ev.key === "Home" ? false : ev.key === "End" ? true : !i);
      }
    };
  });

  function render() {
    const { model, index, state, writer, readOnly, listProblems } = get();
    $("#favorite-new").disabled = readOnly;
    if (!index) return;
    $("#favorite-count").textContent = model.items.length;
    $("#favorites-tab").title = "즐겨찾기 " + model.items.length + "개";
    if (panel.hidden) {
      tree.replaceChildren();
      return;
    }
    const selected = selectedItems(state);
    if (picks && !keys().length) picks = null;
    const buckets = new Map();
    const bucket = (id) => {
      if (!buckets.has(id)) buckets.set(id, { rows: [], folders: [] });
      return buckets.get(id);
    };
    for (const f of model.folders) bucket(f.parent).folders.push(f);
    model.items.forEach((p, i) => bucket(p.folder).rows.push([p, i]));
    const count = (id) => bucket(id).folders.reduce((n, f) => n + count(f.id), bucket(id).rows.length);
    function row([p, i]) {
      const doc = index.byId.get(p.id),
        issue = status(p, index.byId);
      const problem = !issue && listProblems.get(p.point ? p.origin || p.id : p.id);
      const name = doc?.name || p.name;
      const context = p.point && p.origin !== p.id ? index.byId.get(p.origin)?.name : "";
      const label = context ? context + " · " + name : name;
      const position =
        p.point &&
        p.point.line +
          "행 " +
          p.point.column +
          "열 · " +
          (Array.from(p.point.right).slice(0, 18).join("") || "줄 끝");
      const file = doc?.file || p.file;
      const note = [issue, position, !p.point && (issue || index.names.get(name) > 1) ? file : ""]
        .filter(Boolean)
        .join(" · ");
      const active = picks
        ? picks.has(pinKey(p))
        : !p.point && (selected.nodes.has(p.id) || selected.claims.has(p.id));
      const icon = doc?.kind === "node" && !p.point ? art(doc) : ic(p.point ? "plan" : "page");
      const hint =
        issue === "위치 유실" ? "클릭해서 새 위치 지정" : issue || "열기 · 드래그로 이동 또는 배치";
      return (
        '<div class="rg-lib-row favorite-row' +
        (active ? " is-active" : "") +
        (issue ? " unavailable" : "") +
        '">' +
        '<button class="rg-lib-item" data-pin-index="' +
        i +
        '" data-pin-id="' +
        e(p.id) +
        '" data-pin-kind="' +
        p.kind +
        '" ' +
        'aria-pressed="' +
        active +
        '" aria-label="' +
        e([label, note, problem].filter(Boolean).join(" · ")) +
        '" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="' +
        e([label, note, problem, hint].filter(Boolean).join(" · ")) +
        '">' +
        icon +
        '<span class="entry-name"><span class="entry-title">' +
        e(label) +
        "</span>" +
        (note ? "<small>" + e(note) + "</small>" : "") +
        "</span>" +
        problemFlag(problem) +
        "</button></div>"
      );
    }
    function group(f) {
      const id = f.id,
        name = f.name,
        open = !f.collapsed;
      const content = bucket(id);
      const body = open
        ? content.rows.map(row).join("") + (id ? content.folders.map(group).join("") : "")
        : "";
      return (
        '<section class="favorite-group" data-section="' +
        e(id) +
        '">' +
        '<h3><button class="rg-folder" data-pin-folder="' +
        e(id) +
        '" title="' +
        e(name) +
        '" aria-expanded="' +
        open +
        '">' +
        ic("right") +
        "<span>" +
        e(name) +
        '</span><span class="rg-qty">' +
        (id ? count(id) : content.rows.length) +
        "</span></button>" +
        (id
          ? '<button data-manage="' +
            e(id) +
            '" aria-label="' +
            e(name) +
            ' 폴더 관리" title="폴더 관리">⋯</button>'
          : "") +
        "</h3>" +
        (open ? body || '<span class="rg-folder-empty">비어 있음</span>' : "") +
        "</section>"
      );
    }
    const top = bucket("");
    const key = shortcuts.keymap().effective.find((b) => b.command === "favorites.toggle")?.key;
    const hint = key ? key + "로 즐겨찾기에 추가하세요." : "설정에서 즐겨찾기 단축키를 지정하세요.";
    tree.innerHTML = top.folders.length
      ? top.folders.map(group).join("") + group({ id: "", name: "미분류", collapsed: rootFolded })
      : top.rows.map(row).join("") ||
        '<p class="hint">' + e(hint) + "</p>";
    if (readOnly) for (const b of $$("[data-manage]")) b.disabled = true;
    const note = $("#favorite-note");
    note.textContent = readOnly ? "저장 파일 복구 필요 · 읽기 전용" : writer ? "" : "이번 창에서만 유지됩니다.";
    note.title = writer ? "" : "개인 저장소가 연결되지 않아 이번 창에서만 유지됩니다.";
  }
  let rootFolded = false;
  function edit(id = "", parent = "") {
    editing = { id, parent };
    title.value = folder(id)?.name || "";
    form.hidden = false;
    form.querySelector("[role=alert]").textContent = "";
    title.placeholder = parent ? "하위 폴더 이름" : "폴더 이름";
    title.focus();
    title.select();
  }
  function close() {
    form.hidden = true;
    editing = null;
    $("#favorite-new").focus();
  }
  $("#favorite-new").onclick = () => edit();
  $("#favorite-cancel").onclick = close;
  title.onkeydown = (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      close();
    }
  };
  form.onsubmit = (ev) => {
    const ignore = !editing || blocked() || shortcuts.widgetBlocked(ev);
    ev.preventDefault();
    if (ignore) return;
    const { id, parent } = editing;
    try {
      const key = id || crypto.randomUUID();
      const next = folderEdit(get().model, {
        op: id ? "rename" : "create",
        id: key,
        parent,
        name: title.value,
      });
      close();
      change(next, id ? "폴더 이름 변경" : "폴더 생성");
      focus(key);
    } catch (err) {
      form.querySelector("[role=alert]").textContent = err.message;
      title.focus();
    }
  };
  function fold(id) {
    if (!id) {
      rootFolded = !rootFolded;
      render();
    } else change(folderEdit(get().model, { op: "fold", id }));
    focus(id);
  }
  function reorderFolder(id, to) {
    const { model } = get(),
      f = folder(id);
    const siblings = model.folders.filter((v) => v.parent === f.parent);
    if (to < 0 || to >= siblings.length || to === siblings.indexOf(f)) return;
    siblings.splice(to, 0, siblings.splice(siblings.indexOf(f), 1)[0]);
    change(
      { ...model, folders: model.folders.map((v) => (v.parent === f.parent ? siblings.shift() : v)) },
      "폴더 순서 변경",
    );
    focus(id);
  }
  function move(p, dest, at) {
    if (!dest) rootFolded = false;
    change(moveItem(get().model, p, dest, at), "즐겨찾기 이동");
    focus(p);
  }
  function step(btn, dir) {
    const { model } = get();
    if (btn.hasAttribute("data-pin-folder")) {
      const f = folder(btn.dataset.pinFolder);
      if (!f) return;
      return reorderFolder(f.id, model.folders.filter((v) => v.parent === f.parent).indexOf(f) + dir);
    }
    const p = item(btn),
      siblings = model.items.filter((v) => v.folder === p.folder);
    const to = siblings.indexOf(p) + dir;
    if (to >= 0 && to < siblings.length) return move(p, p.folder, to);
    const sections = groups().map((g) => g.dataset.pinFolder);
    const dest = sections[sections.indexOf(p.folder) + dir];
    if (dest !== undefined) move(p, dest, dir < 0 ? Infinity : 0);
  }
  function options(btn, ev) {
    if (get().readOnly) return;
    const id = btn.dataset.pinFolder;
    if (id === "") return;
    const rect = btn.getBoundingClientRect();
    const actions = [
      ["up", "위로 이동", () => step(btn, -1)],
      ["down", "아래로 이동", () => step(btn, 1)],
    ];
    if (id)
      actions.push(
        ["child", "하위 폴더 만들기", () => edit("", id)],
        ["rename", "이름 변경", () => edit(id)],
        [
          "dissolve",
          "폴더 풀기 · 항목 유지",
          () => {
            change(folderEdit(get().model, { op: "dissolve", id }), "폴더 풀기 · 항목 유지");
          },
        ],
      );
    else {
      const p = item(btn),
        batch = picks?.has(pinKey(p)) ? keys() : [p];
      actions.push([
        "unpin",
        "즐겨찾기 해제 " + batch.length + "개",
        () => change(removePins(get().model, batch), "고정 해제"),
      ]);
    }
    menu.open(
      { x: ev?.clientX ?? rect.left, y: ev?.clientY ?? rect.bottom, previous: btn },
      id ? folder(id).name : item(btn).name,
      actions,
    );
  }
  tree.addEventListener("contextmenu", (ev) => {
    const b = ev.target.closest("[data-pin-folder],[data-pin-index]");
    if (b && !blocked()) {
      ev.preventDefault();
      options(b, ev);
    }
  });
  tree.addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || blocked() || (suppress && ev.detail)) return;
    const d = b.dataset;
    if (d.manage) return options(b.previousElementSibling);
    if (d.pinFolder !== undefined) return fold(d.pinFolder);
    const p = item(b),
      key = pinKey(p);
    if (ev.ctrlKey || ev.shiftKey) {
      const visible = rows().map((el) => pinKey(item(el)));
      const first = visible.indexOf(anchor),
        last = visible.indexOf(key);
      if (!ev.ctrlKey && first >= 0)
        picks = new Set(visible.slice(Math.min(first, last), Math.max(first, last) + 1));
      else {
        picks ??= new Set();
        if (!picks.delete(key)) picks.add(key);
        anchor = key;
      }
      render();
      focus(p);
      return;
    }
    anchor = key;
    picks = null;
    openItem(p, ev);
  });
  tree.addEventListener("keydown", (ev) => {
    const b = ev.target.closest("[data-pin-folder],[data-pin-index]");
    if (!b || blocked() || ev.ctrlKey || ev.metaKey) return;
    if (ev.altKey && ["ArrowUp", "ArrowDown"].includes(ev.key)) {
      ev.preventDefault();
      step(b, ev.key === "ArrowUp" ? -1 : 1);
    } else if (
      !ev.altKey &&
      b.hasAttribute("data-pin-folder") &&
      ["ArrowLeft", "ArrowRight"].includes(ev.key)
    ) {
      ev.preventDefault();
      if ((ev.key === "ArrowRight") !== (b.ariaExpanded === "true")) fold(b.dataset.pinFolder);
    } else if (ev.key === "Escape" && picks) {
      picks = null;
      render();
      tabs[1].focus();
    }
  });
  function slot(d, ev) {
    const rect = tree.getBoundingClientRect();
    if (
      ev.clientX < rect.left ||
      ev.clientX >= rect.right ||
      ev.clientY < rect.top ||
      ev.clientY >= rect.bottom
    )
      return null;
    const y = ev.clientY;
    if (y < rect.top + 14) tree.scrollTop -= 10;
    if (y > rect.bottom - 14) tree.scrollTop += 10;
    if (d.folder) {
      const siblings = groups().filter((el) => folder(el.dataset.pinFolder)?.parent === d.folder.parent);
      const marker =
        siblings.find((el) => y < el.closest("section").getBoundingClientRect().bottom) ||
        siblings.at(-1);
      const from = siblings.indexOf(d.btn),
        to = siblings.indexOf(marker);
      return {
        marker: marker.closest("section"),
        to,
        side: to === from ? "" : to > from ? "after" : "before",
      };
    }
    const dst =
      $$("#favorite-list [data-section]").findLast((el) => {
        const r = el.getBoundingClientRect();
        return y >= r.top && y < r.bottom;
      }) || tree;
    const dest = dst.dataset.section || "";
    const visible = [...dst.querySelectorAll(":scope > .favorite-row")].filter(
      (el) => !el.contains(d.btn),
    );
    if (dst === tree && groups().length)
      return { dest: "", marker: groups().at(-1), to: Infinity, side: "inside" };
    if (!visible.length || y < dst.querySelector(":scope > h3")?.getBoundingClientRect().bottom)
      return { dest, marker: dst, to: Infinity, side: "inside" };
    const next = visible.find((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return {
      dest,
      marker: next || visible.at(-1),
      to: next ? visible.indexOf(next) : visible.length,
      side: next ? "before" : "after",
    };
  }
  function cancel() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.started) {
      suppress = true;
      d.preview?.cancel();
      ghost.hidden = zone.hidden = true;
      d.marker?.removeAttribute("data-pin-insert");
      d.btn.classList.remove("pin-dragging");
      if (tree.hasPointerCapture?.(d.pointer)) tree.releasePointerCapture(d.pointer);
    }
    setTimeout(settled, 0);
  }
  tree.addEventListener("pointerdown", (ev) => {
    if (blocked() || !ev.isPrimary || ev.button !== 0) return;
    suppress = false;
    const btn = ev.target.closest("[data-pin-folder],[data-pin-index]");
    if (!btn || btn.dataset.pinFolder === "") return;
    const f = folder(btn.dataset.pinFolder);
    drag = {
      btn,
      folder: f,
      entry: f ? null : item(btn),
      pointer: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
    };
  });
  window.addEventListener("pointermove", (ev) => {
    const d = drag;
    if (!d || ev.pointerId !== d.pointer) return;
    if (!d.started) {
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
      tree.setPointerCapture?.(ev.pointerId);
      d.started = true;
      const { model, index, state } = get();
      const targets = placement(d.folder ? folderItems(model, d.folder.id) : [d.entry], index.byId);
      d.targets = targets;
      const direct = !d.folder && d.entry.kind === "node";
      const ids = direct ? targets.nodes : targets.nodes.filter((id) => !state.placed.has(id));
      if (ids.length) d.preview = graph.listDrop(ids[0], ids);
      d.btn.classList.add("pin-dragging");
      ghost.textContent = d.folder?.name || d.entry.name;
      ghost.hidden = false;
    }
    d.marker?.removeAttribute("data-pin-insert");
    const dst = slot(d, ev);
    if (dst?.side) {
      d.marker = dst.marker;
      d.marker.dataset.pinInsert = dst.side;
    }
    const box = root.getBoundingClientRect();
    ghost.style.left = ev.clientX - box.left + 12 + "px";
    ghost.style.top = ev.clientY - box.top + "px";
    zone.hidden = !d.preview?.update({ ...point(ev), ctrlKey: !d.folder && ev.ctrlKey });
  });
  const point = (ev) => ({ clientX: ev.clientX, clientY: ev.clientY });
  window.addEventListener("pointerup", (ev) => {
    const d = drag;
    if (!d || d.pointer !== ev.pointerId) return;
    if (!d.started || blocked()) return cancel();
    const dst = slot(d, ev);
    const rect = $("#rg-board").getBoundingClientRect();
    const inside =
      ev.clientX >= rect.left &&
      ev.clientX < rect.right &&
      ev.clientY >= rect.top &&
      ev.clientY < rect.bottom;
    const drop = d.preview?.update({ ...point(ev), ctrlKey: !d.folder && ev.ctrlKey });
    cancel();
    if (inside) {
      if (!d.folder && d.entry.kind === "node" && drop) return openNode(d.entry.id, ev, drop);
      return place(d.targets, drop, !!d.folder);
    }
    if (!dst?.side) return;
    if (d.folder) reorderFolder(d.folder.id, dst.to);
    else move(d.entry, dst.dest, dst.to);
  });
  window.addEventListener(
    "keydown",
    (ev) => {
      if (drag && ev.key === "Escape") {
        ev.preventDefault();
        cancel();
      }
    },
    true,
  );
  for (const kind of ["pointercancel", "blur", "pagehide"]) window.addEventListener(kind, cancel);
  tree.addEventListener("lostpointercapture", cancel);
  return {
    render,
    cancel,
    dragging: () => !!drag,
    selection() {
      if (panel.hidden) return null;
      if (picks) return keys();
      const focused = document.activeElement?.closest("[data-pin-index]");
      return focused && tree.contains(focused) ? [item(focused)] : null;
    },
    clearPicks() {
      if (picks) {
        picks = anchor = null;
        render();
      }
    },
    reset() {
      cancel();
      rootFolded = false;
      form.hidden = true;
      panel.hidden = true;
      $("#library").classList.remove("show-favorites");
      picks = anchor = editing = null;
      tabs.forEach((b, i) => {
        b.setAttribute("aria-selected", String(!i));
        b.tabIndex = i ? -1 : 0;
      });
      $("#favorite-note").textContent = "";
    },
  };
}
