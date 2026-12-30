import { $, $$, e, ic, root, shortcuts } from "./common.js";
import { selectedItems, orderedClaims, isClaim } from "./selection.js";
import {
  emptyPins,
  pinKey,
  shortcut,
  status,
  placement,
  reconcilePins,
  togglePins,
} from "./favorite-model.js";
import { installFavoriteList } from "./favorite-list.js";

// Only the main window writes. Reader windows request operations on a
// project-specific channel and receive their own document's marks.
export function installFavorites({
  current,
  graph,
  list,
  history,
  menu,
  place,
  openNode,
  settled,
  blocked,
  notice,
}) {
  let model = emptyPins(),
    project,
    readOnly = false,
    channel,
    sources = {};
  const pending = new Map();
  const byId = () => current().index.byId;
  const active = () =>
    !!project && !blocked() && !graph.dragging() && !list.dragging() && !panel.dragging();
  function report(message) {
    $("#favorite-status").textContent = $("#rg-announcer").textContent = message;
    if ($("#favorite-panel").hidden) notice(message);
  }
  function matches(item) {
    return model.items.some((p) => pinKey(p) === pinKey(item));
  }
  function star(doc) {
    return (
      '<button class="pin-star" data-star="' +
      e(doc.id) +
      '" aria-pressed="' +
      matches(doc) +
      '" title="' +
      e(doc.name) +
      ' 즐겨찾기" aria-label="' +
      e(doc.name) +
      ' 즐겨찾기">' +
      ic("star") +
      "</button>"
    );
  }
  function paint() {
    for (const b of $$("[data-star]")) {
      const d = byId().get(b.dataset.star);
      b.disabled = readOnly;
      b.setAttribute("aria-pressed", String(!!d && matches(d)));
    }
    panel.render();
  }
  function sync() {
    channel?.postMessage({ type: "state", keys: model.items.filter((p) => !p.lost).map(pinKey) });
  }
  function publish(next) {
    model = next;
    if (!readOnly) current().writer?.edit("pins", model);
    paint();
    sync();
  }
  function change(next, message) {
    if (readOnly) {
      report("개인 기록을 복구한 뒤 폴더를 다시 열어 주세요.");
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(model)) return;
    history.recordPins(model, next, (view) => publish(reconcilePins(view, byId(), sources)));
    publish(next);
    if (message) report(message);
  }
  function command(items) {
    const missing = items.filter((p) => !matches(p));
    const action = missing.length ? "추가" : "해제";
    const label = "즐겨찾기 " + action + " " + (missing.length || items.length) + "개";
    return ["favorite", label, () => change(togglePins(model, items), label)];
  }
  function selected(graphOnly = false) {
    const { state, index, problems } = current();
    const picks = graphOnly
      ? null
      : (panel.selection() ?? (!$("#favorite-panel").hidden ? null : list.picked()));
    if (picks) return picks.map((p) => (typeof p === "string" ? shortcut(index.byId.get(p)) : p));
    const { nodes, claims } = selectedItems(state);
    const ids = index.listOrder.filter((id) => nodes.has(id));
    const ordered = orderedClaims([...index.byId.values()], state.placed, problems, state.sort);
    const rules = new Set([
      ...$$("[data-rule]").map((b) => b.dataset.rule),
      ...ordered.map((d) => d.id),
      ...claims,
    ]);
    for (const id of rules) if (claims.has(id) && isClaim(index.byId.get(id))) ids.push(id);
    return ids.map((id) => shortcut(index.byId.get(id)));
  }
  function openItem(p, ev) {
    const why = status(p, byId());
    if (why === "삭제됨") return report("삭제되거나 ID가 겹친 대상입니다.");
    if (!p.point && p.kind === "node") return openNode(p.id, ev);
    if (!p.point && isClaim(p) && !ev.altKey) return place(placement([p], byId()), null, false);
    const id =
      p.origin && why !== "출발 문서 삭제됨" && byId().get(p.origin)?.notes?.includes(p.id)
        ? p.origin
        : p.id;
    const key = project;
    void shortcuts.commands.run("document.open", {
      id,
      node: byId().get(id)?.kind === "node",
      receipt(label) {
        if (!label || !p.point || key !== project) return;
        const msg = { type: "locate", label, item: p };
        pending.set(label, msg);
        channel?.postMessage(msg);
        setTimeout(() => pending.delete(label), 15000);
      },
    });
  }
  const panel = installFavoriteList({
    get: () => ({ model, readOnly, ...current() }),
    change,
    report,
    menu,
    list,
    graph,
    place,
    openItem,
    openNode,
    settled,
    blocked: () => blocked() || list.dragging() || graph.dragging(),
  });
  function clearPicks() {
    if (list.picked()) list.clearPicks();
    panel.clearPicks();
  }
  root.addEventListener(
    "pointerdown",
    (ev) => {
      if (ev.target.closest("#rg-board,[data-rule]")) clearPicks();
    },
    true,
  );
  root.addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-star]");
    if (!button || !active()) return;
    const doc = byId().get(button.dataset.star);
    if (doc) command([shortcut(doc)])[2]();
  });
  root.addEventListener("contextmenu", (ev) => {
    const button = ev.target.closest("[data-list],[data-rule]");
    if (!button || button.disabled || !active()) return;
    ev.preventDefault();
    const id = button.dataset.list || button.dataset.rule;
    const picks = selected(),
      item = byId().get(id);
    if (item)
      menu.open({ x: ev.clientX, y: ev.clientY, previous: button }, item.name, [
        command(picks.some((p) => p.id === id && !p.point) ? picks : [shortcut(item)]),
      ]);
  });
  shortcuts.commands.register({
    id: "favorites.toggle",
    title: "즐겨찾기 추가·해제",
    enabled: (ctx) => ctx.rulesView && !ctx.recentFocused && !readOnly && !ctx.menuOpen && active() && selected().length > 0,
    run: () => command(selected())[2](),
  });

  function receive({ data }) {
    if (!data || !project) return;
    if (data.type === "ready") {
      sync();
      if (pending.has(data.label)) channel.postMessage(pending.get(data.label));
      return;
    }
    if (data.type === "located") {
      pending.delete(data.label);
      return;
    }
    if (readOnly) {
      channel.postMessage({
        type: "error",
        label: data.label,
        message: "저장 파일 복구 필요 · 읽기 전용",
      });
      return;
    }
    if (!active()) {
      channel.postMessage({
        type: "error",
        label: data.label,
        message: "진행 중인 조작을 마치고 다시 시도하세요.",
      });
      return;
    }
    if (data.type === "undo" || data.type === "redo") {
      history.travelPins(data.type === "redo");
      return;
    }
    if (data.type === "lost") {
      const item = pending.get(data.label)?.item;
      if (item && data.key === pinKey(item) && data.revision === current().catalog.revision) {
        publish({ ...model, items: model.items.map((p) => (p === item ? { ...p, lost: true } : p)) });
      }
      return;
    }
    if (data.type !== "toggle" && data.type !== "repair") return;
    const { item } = data,
      doc = byId().get(item?.id);
    if (!doc || data.revision !== current().catalog.revision) {
      channel.postMessage({
        type: "error",
        label: data.label,
        message: "문서가 변경됐습니다. 새로고침 후 다시 시도하세요.",
      });
      return;
    }
    let target = shortcut(doc);
    if (item.kind === "position") {
      const origin = byId().get(item.origin);
      if (
        !origin ||
        (origin.id !== doc.id && !origin.notes?.includes(doc.id)) ||
        !Number.isSafeInteger(item.point?.line) ||
        !Number.isSafeInteger(item.point?.column) ||
        typeof item.point.left !== "string" ||
        typeof item.point.right !== "string"
      )
        return;
      target = { ...target, kind: "position", origin: origin.id, point: item.point };
    }
    if (data.type === "repair") {
      const old = model.items.find((p) => p.lost && pinKey(p) === data.key);
      if (
        !old ||
        old.id !== target.id ||
        !target.point ||
        model.items.some((p) => p !== old && pinKey(p) === pinKey(target))
      ) {
        channel.postMessage({
          type: "error",
          label: data.label,
          message: "이미 고정됐거나 변경된 위치입니다.",
        });
        return;
      }
      change(
        { ...model, items: model.items.map((p) => (p === old ? { ...target, folder: p.folder } : p)) },
        "즐겨찾기 위치 재지정",
      );
      channel.postMessage({ type: "repaired", label: data.label });
    } else if (model.items.some((p) => p.lost && pinKey(p) === pinKey(target))) {
      channel.postMessage({
        type: "error",
        label: data.label,
        message: "위치 유실 항목을 열어 새 위치를 지정하세요.",
      });
    } else command([target])[2]();
    if (!current().writer)
      channel.postMessage({ type: "error", label: data.label, message: "이번 창에서만 유지됩니다." });
  }
  function bind(data, reset) {
    if (reset) {
      channel?.close();
      pending.clear();
      project = data.project;
      model = data.personal?.pins || emptyPins();
      readOnly = !!data.personal?.pinsReadOnly;
      if (readOnly)
        model = { ...model, folders: model.folders.map((f) => ({ ...f, collapsed: false })) };
      panel.reset();
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel("rulegraph.favorites." + project);
        channel.onmessage = receive;
      }
    }
    sources = data.pinSources || {};
    const next = reconcilePins(model, byId(), sources);
    if (JSON.stringify(next) !== JSON.stringify(model)) publish(next);
    else sync();
  }
  window.addEventListener("pagehide", () => channel?.close(), { once: true });
  return {
    bind,
    paint,
    star,
    command: () => command(selected(true)),
    cancel: panel.cancel,
    dragging: panel.dragging,
  };
}
