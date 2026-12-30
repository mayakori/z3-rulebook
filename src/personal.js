import { invoke } from "./project.js";

// A missing or conflicting document is dormant. Never choose a similarly
// named file or let a temporary scan failure erase its last placement.
export function restoreSheet(view, index) {
  const node = (id) => index.byId.get(id)?.kind === "node";
  const placed = new Set(view.placed.filter(node));
  const selected = placed.has(view.selected) ? view.selected : null;
  const claim = index.byId.get(view.mark);
  return {
    placed,
    hidden: new Set(view.hidden),
    folded: new Set(view.folded),
    library: view.library,
    expanded: new Set(view.expanded),
    companions: new Set(view.companions),
    selected,
    mark: selected && claim?.nodes.includes(selected) ? claim.id : null,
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
  let notice = personal.notice || "", running = null;
  function status() {
    const error = failures.values().next().value;
    update(error ? "저장 안 됨 · 종료 시 변경분이 사라집니다. " + error : notice, !!error);
  }
  async function drain() {
    while (true) {
      const item = [...queued].find(([key]) => !failures.has(key));
      if (!item) break;
      const [key, value] = item;
      queued.delete(key);
      try {
        const result = await invoke("save_personal", { project, change: { [key]: value } });
        saved.set(key, value);
        if (result?.notice != null) notice = result.notice;
      } catch (err) {
        if (!queued.has(key)) queued.set(key, value);
        failures.set(key, String(err));
      }
      if (queued.has(key) && JSON.stringify(queued.get(key)) === JSON.stringify(saved.get(key))) {
        queued.delete(key);
        failures.delete(key);
      }
    }
    running = null;
    status();
  }
  function start() {
    if (!running && queued.size > failures.size) running = drain();
    else if (!running) status();
    return running;
  }
  status();
  return {
    edit(key, value) {
      queued.set(key, value);
      if (failures.has(key) && JSON.stringify(saved.get(key)) === JSON.stringify(value)) {
        failures.delete(key);
        queued.delete(key);
      }
      start();
    },
    retry() {
      failures.clear();
      return start();
    },
    async flush() {
      await running;
      return !failures.size;
    },
  };
}
