import { $, $$, root, shortcuts } from "./common.js";
import { selectedItems, orderedClaims, isClaim } from "./selection.js";
import {
  emptyPins,
  pinKey,
  shortcut,
  status,
  placement,
  reconcilePins,
  removePins,
  togglePins,
} from "./favorite-model.js";
import { installFavoriteList } from "./favorite-list.js";
import { pinHistory } from "./pin-history.js";

function validPoint(p) {
  return (
    p &&
    Number.isSafeInteger(p.line) &&
    p.line > 0 &&
    p.line <= 8388608 &&
    Number.isSafeInteger(p.column) &&
    p.column > 0 &&
    p.column <= 8388608 &&
    typeof p.left === "string" &&
    typeof p.right === "string" &&
    (p.left.length || p.right.length) &&
    p.left.length <= 160 &&
    p.right.length <= 160 &&
    (p.stamp === undefined ||
      (Number.isSafeInteger(p.stamp) && p.stamp >= 0 && p.stamp <= 0xffffffff)) &&
    Object.keys(p).every((key) => ["line", "column", "left", "right", "stamp"].includes(key))
  );
}

// Only the main window writes. Reader windows request operations on a
// project-specific channel and receive their own document's marks.
export function installFavorites({
  codexAction,
  current,
  graph,
  list,
  history,
  menu,
  place,
  openNode,
  settled,
  blocked,
}) {
  let model = emptyPins(),
    pinRevision,
    project,
    readOnly = false,
    channel,
    sources = {};
  const pending = new Map();
  const receipts = new Map();
  const edits = pinHistory({
    current: () => model,
    blocked: () => readOnly || !active(),
    publish(next) {
      clearFeedback();
      publish(reconcilePins(next, byId(), sources));
    },
  });
  window.addEventListener("rulegraph-released", ev => receipts.delete(ev.detail));
  const deferred = new Map();
  let wake;
  const byId = () => current().index.byId;
  const active = () =>
    !!project && !blocked() && !graph.dragging() && !list.dragging() && !panel.dragging();
  // Saving can finish in the same frame. Its status must not clear the
  // user's action, and a short confirmation must never hide a save error.
  const feedback = $("#favorite-status");
  let feedbackTimer;
  function clearFeedback() {
    clearTimeout(feedbackTimer);
    feedback.textContent = feedback.title = "";
  }
  function report(message) {
    clearTimeout(feedbackTimer);
    feedback.textContent = feedback.title = message;
    feedbackTimer = setTimeout(clearFeedback, 2000);
  }
  function matches(item) {
    return model.items.some((p) => pinKey(p) === pinKey(item));
  }
  function paint() {
    panel.render();
  }
  function sync(label) {
    channel?.postMessage({
      type: "state",
      label,
      revision: current().catalog.revision,
      pinRevision,
      readOnly,
      keys: model.items.filter((p) => !p.lost).map(pinKey),
    });
  }
  function publish(next) {
    model = next;
    pinRevision = crypto.randomUUID();
    if (!readOnly) current().writer?.edit("pins", model);
    paint();
    sync();
  }
  function change(next, message, reader) {
    if (readOnly) {
      report("개인 기록을 복구한 뒤 폴더를 다시 열어 주세요.");
      return;
    }
    if (JSON.stringify(next) === JSON.stringify(model)) return;
    const command = message?.startsWith("즐겨찾기 추가") ? "고정 추가" :
      message?.startsWith("즐겨찾기 해제") ? "고정 해제" : message || "폴더 접기·펼치기";
    const step = edits.capture(next, command);
    if (reader) {
      const token = crypto.randomUUID();
      if (!receipts.has(reader)) receipts.set(reader,new Map());
      const entries=receipts.get(reader);
      for (const [id,entry] of entries) if (entry.undone) entries.delete(id);
      entries.set(token,step);
      if (entries.size>256) entries.delete(entries.keys().next().value);
      channel.postMessage({type:"record", label:reader, token, command});
    } else history.recordPins(step);
    publish(next);
    if (message) report(message);
  }
  function toggle(items, reader) {
    const missing = items.filter((p) => !matches(p));
    const action = missing.length ? "추가" : "해제";
    const label = "즐겨찾기 " + action + " " + (missing.length || items.length) + "개";
    change(togglePins(model, items), label, reader);
  }
  const changedNotice = "즐겨찾기가 변경됐습니다. 해제할 항목을 다시 선택하세요.";
  function unpinAction(items = selected(true), action = "favorite") {
    if (readOnly || !items.length || !items.every(matches)) return null;
    const label = "즐겨찾기 해제 " + items.length + "개";
    const seen = pinRevision;
    return [
      action,
      label,
      () => {
        if (pinRevision !== seen) return report(changedNotice);
        change(removePins(model, items), label);
      },
    ];
  }
  function selected(graphOnly = false) {
    const { state, index, problems } = current();
    const picks = graphOnly || $("#library").hidden
      ? null
      : (panel.selection() ?? ($("#elements-tab").getAttribute("aria-selected") === "true" ? list.picked() : null));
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
    unpinAction,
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
  root.addEventListener("contextmenu", (ev) => {
    const button = ev.target.closest("[data-list],[data-rule]");
    if (!button || button.disabled || !active()) return;
    ev.preventDefault();
    const id = button.dataset.list || button.dataset.rule;
    const picks = selected(),
      item = byId().get(id);
    if (!item) return;
    const targets = picks.some(p=>p.id===id && !p.point) ? picks : [shortcut(item)];
    const actions = [unpinAction(targets),codexAction(targets.map(p=>p.id))].filter(Boolean);
    menu.open({ x: ev.clientX, y: ev.clientY, previous: button }, item.name, actions);
  });
  // A preview card is not part of the sheet selection. Its focused menu
  // accepts the configured favorite shortcut without committing the card.
  function preview() {
    const doc = menu.previewNode();
    return doc && byId().get(doc.id) === doc ? doc : null;
  }
  shortcuts.commands.register({
    id: "favorites.toggle",
    title: "즐겨찾기 추가·해제",
    enabled: (ctx) => ctx.rulesView && !ctx.recentFocused && !readOnly && active() &&
      (ctx.menuOpen ? !!preview() : selected().length > 0),
    run: () => {
      const doc = preview();
      if (!doc) return toggle(selected());
      menu.close(true);
      toggle([shortcut(doc)]);
    },
  });

  // A reader may resolve an off-budget anchor during a dialog or drag.
  // Keep its original key until repainting the list is safe. A project
  // change discards the queue before installing the next writer.
  function settleLocations() {
    clearTimeout(wake);
    if (!deferred.size) return;
    if (!active()) {
      wake = setTimeout(settleLocations, 120);
      return;
    }
    const revision = current().catalog.revision;
    for (const [label, { data, key }] of deferred) {
      if (data.revision > revision) continue; // main scan still outstanding
      deferred.delete(label);
      if (data.revision !== revision) continue; // wait for reader refresh
      pending.delete(label);
      const old = model.items.find((p) => p.point && !p.lost && pinKey(p) === key);
      if (!old || readOnly || (data.type === "relocated" && old.id !== data.id)) continue;
      if (!data.lost && !validPoint(data.point)) continue;
      const moved = { ...old, point: data.point };
      if (!data.lost && pinKey(moved) === pinKey(old) && old.point.stamp === data.point.stamp) continue;
      const duplicate = model.items.some((p) => p !== old && pinKey(p) === pinKey(moved));
      const next = data.lost || duplicate ? { ...old, lost: true } : moved;
      publish({ ...model, items: model.items.map((p) => (p === old ? next : p)) });
    }
  }
  function receive({ data }) {
    if (!data || !project) return;
    if (data.type==="release-all") {
      receipts.delete(data.label);
      return;
    }
    if (data.type === "release") {
      receipts.get(data.label)?.delete(data.token);
      return;
    }
    if (data.type === "ready") {
      sync(data.label);
      if (data.revision === current().catalog.revision && pending.has(data.label))
        channel.postMessage(pending.get(data.label));
      return;
    }
    if (data.type === "located" || data.type === "relocated") {
      // The reader also resolves positions in documents outside the main
      // scan budget. Match the original key, never its old array index.
      const request = pending.get(data.label);
      const key = request ? pinKey(request.item) : data.type === "relocated" ? data.from : null;
      if (key && Number.isSafeInteger(data.revision)) {
        deferred.set(data.label, { data, key });
        settleLocations();
      }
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
    settleLocations();
    if (data.type === "undo" || data.type === "redo") {
      const {label,token}=data;
      const step=receipts.get(label)?.get(token);
      const redo=data.type==="redo";
      try {
        if (!step || !!step.undone !== redo) throw Error("고정 기록 확인 필요");
        step.apply(redo);
        step.undone=!redo;
        channel.postMessage({type:"applied",label,token,redo});
      } catch (err) {
        channel.postMessage({type:"error",label,token,message:err.message});
      }
      return;
    }
    if (!["toggle", "repair", "unpin"].includes(data.type)) return;
    const { item } = data,
      doc = byId().get(item?.id);
    // Require Q14's synchronized revision and the document versions captured
    // when the reader rendered the page. An embedded note has its own source.
    const { revision, documentVersions } = current().catalog;
    const originId = item?.kind === "position" ? item.origin : item?.id;
    const sameText = Number.isSafeInteger(data.revision) && data.revision > 0 &&
      typeof data.sourceVersion === "string" && !!data.sourceVersion &&
      typeof data.originVersion === "string" && !!data.originVersion &&
      data.sourceVersion === documentVersions?.[item?.id] &&
      data.originVersion === documentVersions?.[originId];
    const checkText = documentVersions != null || data.sourceVersion != null || data.originVersion != null;
    if (!doc || data.revision !== revision || (checkText && !sameText)) {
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
        !validPoint(item.point)
      ) {
        channel.postMessage({
          type: "error",
          label: data.label,
          message: "원본 위치를 확인할 수 없습니다.",
        });
        return;
      }
      target = { ...target, kind: "position", origin: origin.id, point: item.point };
    }
    if (data.type === "toggle" && typeof data.expected === "boolean" && matches(target)!==data.expected) {
      sync(data.label);
      channel.postMessage({type:"error",label:data.label,message:"다른 창에서 고정 상태가 변경되었습니다."});
      return;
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
        data.label,
      );
      channel.postMessage({ type: "repaired", label: data.label });
    } else if (model.items.some((p) => p.lost && pinKey(p) === pinKey(target))) {
      channel.postMessage({
        type: "error",
        label: data.label,
        message: "위치 유실 항목을 열어 새 위치를 지정하세요.",
      });
    } else if (data.type === "unpin") {
      // A document revision can stay unchanged across an unpin and re-pin.
      if (data.pinRevision !== pinRevision) {
        sync(data.label);
        channel.postMessage({ type: "error", label: data.label, message: changedNotice });
        return;
      }
      change(removePins(model, [target]), "즐겨찾기 해제 1개", data.label);
    } else toggle([target], data.label);
    if (!current().writer)
      channel.postMessage({ type: "error", label: data.label, message: "이번 창에서만 유지됩니다." });
  }
  function bind(data, reset) {
    if (reset) {
      clearFeedback();
      channel?.close();
      pending.clear();
      receipts.clear();
      edits.clear();
      deferred.clear();
      clearTimeout(wake);
      project = data.project;
      model = data.personal?.pins || emptyPins();
      pinRevision = crypto.randomUUID();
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
    settleLocations();
  }
  window.addEventListener(
    "pagehide",
    () => {
      clearFeedback();
      clearTimeout(wake);
      channel?.close();
    },
    { once: true },
  );
  return {
    bind,
    paint,
    report,
    unpinAction,
    selectedIds:()=>selected().filter(p=>!p.point).map(p=>p.id),
    previewUnpin: doc => unpinAction([shortcut(doc)]),
    cancel: panel.cancel,
    dragging: panel.dragging,
  };
}
