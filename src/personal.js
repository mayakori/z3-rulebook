import { invoke } from "./project.js";
import { restoredSelection, selectionSnapshot } from "./selection.js";

// A missing or conflicting document is dormant. Never choose a similarly
// named file or let a temporary scan failure erase its last placement.
export function restoreSheet(view, index) {
  const node = (id) => index.byId.get(id)?.kind === "node";
  const placed = new Set(view.placed.filter(node));
  return {
    placed,
    hidden: new Set(view.hidden),
    folded: new Set(view.folded),
    library: view.library,
    expanded: new Set(view.expanded),
    companions: new Set(view.companions),
    ...restoredSelection(view, index, placed),
  };
}

export function snapshotSheet(state, board, previous, index) {
  const placed = new Set(state.placed);
  const positions = new Map(board.positions);
  for (const id of previous?.placed || []) {
    if (index.byId.get(id)?.kind !== "node" && !state.hidden.has(id))
      placed.add(id);
  }
  for (const [id, point] of previous?.board.positions || []) {
    if (!positions.has(id) && (state.hidden.has(id) || placed.has(id)))
      positions.set(id, point);
  }
  const expanded = [...state.expanded].filter((id) => placed.has(id));
  const companions = [...state.companions].filter((id) => placed.has(id));
  return {
    version: 1,
    selected: state.selected,
    mark: state.mark,
    selection: selectionSnapshot(state),
    placed: [...placed],
    hidden: [...state.hidden],
    folded: [...state.folded],
    ...(state.library && { library: state.library }),
    ...(expanded.length && { expanded }),
    ...(companions.length && { companions }),
    board: { ...board, positions: [...positions] },
  };
}

// One writer per open project, at most one waiting snapshot per file.
// Changes to a failed file stay in memory until the user explicitly retries.
export function personalWriter({ project, personal }, update) {
  const queued = new Map(), failures = new Map();
  const saved = new Map(Object.entries(personal));
  let canvasRevision = personal.canvasRevision ?? null;
  let unconfirmedCanvas = null;
  let discardExpansions = null, discardNotice = "";
  let notice = personal.notice || "", running = null;
  function matchesSaved(list, autoExpanded) {
    const previous = saved.get("canvases") ?? {version:1,folders:[],items:[]};
    // Normalize only folders that actually opened to reveal the discarded
    // copy. Keep changes made by the user on other branches retryable.
    const folders = previous.folders.map((folder,i) =>
      autoExpanded.has(folder.id) && folder.collapsed && list.folders[i]?.collapsed === false
        ? {...folder,collapsed:false} : folder);
    return JSON.stringify([list.version,list.items,list.folders]) ===
      JSON.stringify([previous.version,previous.items,folders]);
  }
  // Persist the referenced records before publishing their workspace links.
  // Keep unrelated settings and favorites writable on a canvas failure.
  function nextItem() {
    if (queued.has("canvases") && !failures.has("canvases"))
      return ["canvases",queued.get("canvases")];
    return [...queued].find(([key])=>!failures.has(key) &&
      !(key==="workspace" && failures.has("canvases")));
  }
  function status() {
    const error = failures.values().next().value;
    update(error ? "저장 안 됨 · 종료 시 변경분이 사라집니다. " + error :
      [notice,discardNotice].filter(Boolean).join(" "), !!error);
  }
  async function drain() {
    while (true) {
      const item = nextItem();
      if (!item) break;
      const [key, value] = item;
      queued.delete(key);
      const discarding = key === "canvases" && discardExpansions;
      if (key === "canvases") discardExpansions = null;
      try {
        if (key === "canvases" && unconfirmedCanvas && unconfirmedCanvas !== value) {
          const checkpoint = await invoke("save_personal", {
            project,
            change: {canvases: {...unconfirmedCanvas, ifMatch: canvasRevision, checkOnly: true}},
          });
          canvasRevision = checkpoint?.canvasRevision ?? canvasRevision;
        }
        // Coalesced edits must build on the last completed write, not on the
        // revision that was current when the user started typing.
        const payload = key === "canvases" ? { ...value, ifMatch: canvasRevision } : value;
        if (key === "canvases") unconfirmedCanvas = value;
        const result = await invoke("save_personal", { project, change: { [key]: payload } });
        if (key === "canvases") {
          unconfirmedCanvas = null;
          discardNotice = "";
          canvasRevision = result?.canvasRevision ?? canvasRevision;
        }
        saved.set(key, value);
        if (result?.notice != null) notice = result.notice;
      } catch (err) {
        // A later edit or acknowledgement may have changed either side of
        // the comparison while this request waited for an IPC response.
        if (discarding && matchesSaved(value, discarding) &&
            (!queued.has(key) || matchesSaved(queued.get(key), discarding))) {
          // No local library edit is left. A stale revision must not block the
          // surviving tabs or be replaced with the other window's revision.
          queued.delete(key);
          unconfirmedCanvas = null;
          discardNotice = "저장 취소를 확인하지 못했습니다. 폴더를 다시 열어 캔버스 목록을 확인하세요.";
        } else {
          if (!queued.has(key)) queued.set(key, value);
          failures.set(key, String(err));
        }
      }
      if (!(key === "canvases" && unconfirmedCanvas) && queued.has(key) &&
          JSON.stringify(queued.get(key)) === JSON.stringify(saved.get(key))) {
        queued.delete(key);
        failures.delete(key);
      }
    }
    running = null;
    status();
  }
  function start() {
    if (!running && nextItem()) running = drain();
    else if (!running) status();
    return running;
  }
  status();
  return {
    failed: key => failures.has(key),
    hasCanvas: id => !!saved.get("canvases")?.items?.some(item=>item.id===id),
    edit(key, value) {
      queued.set(key, value);
      if (!(key === "canvases" && unconfirmedCanvas) && failures.has(key) &&
          JSON.stringify(saved.get(key)) === JSON.stringify(value)) {
        failures.delete(key);
        queued.delete(key);
      }
      start();
    },
    retry() {
      failures.clear();
      return start();
    },
    retryAfterDiscard(autoExpanded) {
      // Retrying a workspace failure must never discard a separate rename.
      if (failures.has("canvases")) discardExpansions = new Set(autoExpanded);
      failures.delete("canvases");
      failures.delete("workspace");
      return start();
    },
    async flush() {
      await running;
      return !failures.size;
    },
  };
}
