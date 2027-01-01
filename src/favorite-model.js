// Private order and identity are independent of the library and graph order.
export const emptyPins = () => ({ version: 1, folders: [], items: [] });
export const pinKey = (p) => JSON.stringify([p.kind, p.id, p.point?.line, p.point?.column]);
export const shortcut = (doc) => ({
  id: doc.id,
  kind: doc.kind,
  name: doc.name,
  folder: "",
  ...(doc.file && { file: doc.file }),
});

// Use the original coordinates only when the ordered source runs are
// unchanged. The stamp is a fast identity hint, not a substitute for text.
const stamps = new WeakMap(), legacyStamps = new WeakMap();
function stamp(runs, delta=0) {
  const cache = delta ? legacyStamps : stamps;
  if (!cache.has(runs)) {
    let value = 2166136261;
    for (const run of runs) {
      const text = (run.line - delta) + ":" + run.column + ":" + run.text + "\n";
      for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    }
    cache.set(runs, value >>> 0);
  }
  return cache.get(runs);
}
export function pointAt(run, offset, runs) {
  const text = Array.from(run.text);
  const at = Math.max(0, Math.min(offset, text.length));
  return {
    line: run.line,
    column: run.column + at,
    ...(runs && { stamp: stamp(runs) }),
    left: text.slice(Math.max(0, at - 40), at).join(""),
    right: text.slice(at, at + 40).join(""),
  };
}

// A right-hand match follows the original word when text is inserted at
// the caret. A plain numeric offset is never a fallback for removed text.
export function relocate(point, runs) {
  // A new note header alone shifts all lines by one constant. Only trust
  // that offset if the full ordered text still matches the original stamp.
  const same = point.stamp === stamp(runs);
  const delta = runs[0]?.legacyLineDelta;
  if (same || (Number.isSafeInteger(delta) && point.stamp === stamp(runs, delta))) {
    const line = same ? point.line : point.line + delta;
    const run = runs.find(
      (r) =>
        !r.unmapped &&
        r.line === line &&
        r.column <= point.column &&
        point.column <= r.column + Array.from(r.text).length,
    );
    if (run) {
      const at = pointAt(run, point.column - run.column, runs);
      if (at.left === point.left && at.right === point.right) return at;
    }
  }
  let best = 0,
    match = null;
  const needle = point.right || point.left;
  if (!needle) return null;
  for (const run of runs) {
    if (run.unmapped) continue;
    let cursor = 0,
      column = 0;
    for (;;) {
      const found = run.text.indexOf(needle, cursor);
      if (found < 0) break;
      column += Array.from(run.text.slice(cursor, found)).length;
      const pos = found + (point.right ? 0 : needle.length);
      const offset = column + (point.right ? 0 : Array.from(needle).length);
      const exact = run.text.slice(Math.max(0, pos - point.left.length), pos) === point.left;
      if (!exact && needle.length < 3) {
        cursor = found + 1;
        column++;
        continue;
      }
      const score = exact ? 2 : 1;
      if (score > best) {
        best = score;
        match = { run, offset };
      } else if (score === best) match = null;
      if (!match && best === 2) return null;
      cursor = found + 1;
      column++;
    }
  }
  return match ? pointAt(match.run, match.offset, runs) : null;
}

export function status(pin, byId) {
  const doc = byId.get(pin.id);
  if (!doc || (pin.kind !== "position" && doc.kind !== pin.kind)) return "삭제됨";
  if (pin.lost) return "위치 유실";
  if (pin.kind === "position" && pin.origin !== pin.id && !byId.get(pin.origin)?.notes?.includes(pin.id))
    return "출발 문서 삭제됨";
  return "";
}

export function reconcilePins(model, byId, sources = {}) {
  const items = model.items.map((p) => {
    const original = byId.get(p.id);
    if (!original || (p.kind !== "position" && original.kind !== p.kind)) return p;
    // Only an explicit legacy link can move an old owner position. Keep
    // its origin for opening the reader and leave whole-document pins alone.
    const moved = p.kind === "position" && p.origin === p.id && original.kind !== "note" &&
      original.legacyNoteId && original.notes?.includes(original.legacyNoteId) && byId.get(original.legacyNoteId);
    const doc = moved?.kind === "note" && !moved.conflict ? moved : original;
    const next = { ...p, id: doc.id, name: doc.name, file: doc.file || "" };
    // The owner entry retains the line delta for the old Markdown header.
    const source = Object.hasOwn(sources,p.id) ? p.id : doc.id;
    if (p.point && !p.lost && Object.hasOwn(sources, source)) {
      const at = relocate(p.point, sources[source]);
      if (at) next.point = at;
      else next.lost = true;
    }
    return next;
  });
  // Reserve every original coordinate of a collision. A third move into
  // one of those coordinates must in turn retain its own original key.
  const destinations = new Map();
  items.forEach((p, i) => {
    const key = pinKey(p);
    if (!destinations.has(key)) destinations.set(key, []);
    destinations.get(key).push(i);
  });
  const conflicts = new Set();
  for (const indices of destinations.values())
    if (indices.length > 1) for (const i of indices) conflicts.add(i);
  for (const i of conflicts) {
    const original = model.items[i];
    items[i] = { ...original, lost: true };
    for (const j of destinations.get(pinKey(original)) || []) conflicts.add(j);
  }
  return { ...model, items };
}

// A stale removal menu or reader must never re-add a pin removed elsewhere.
export function removePins(model, chosen) {
  const keys = new Set(chosen.map(pinKey));
  return { ...model, items: model.items.filter((p) => !keys.has(pinKey(p))) };
}

export function togglePins(model, chosen) {
  const unique = new Map(chosen.map((p) => [pinKey(p), p]));
  if (!unique.size) return model;
  const existing = new Set(model.items.map(pinKey));
  const missing = [...unique.values()].filter((p) => !existing.has(pinKey(p)));
  return {
    ...model,
    items: missing.length
      ? [...model.items, ...missing.map((p) => ({ ...p, folder: "" }))]
      : model.items.filter((p) => !unique.has(pinKey(p))),
  };
}

export function folderEdit(model, { op, id, name, parent = "" }) {
  const folder = model.folders.find((f) => f.id === id);
  if (op !== "create" && !folder) return model;
  if (op === "fold")
    return {
      ...model,
      folders: model.folders.map((f) => (f === folder ? { ...f, collapsed: !f.collapsed } : f)),
    };
  if (op === "dissolve") {
    const up = folder.parent;
    const taken = new Set(
      model.folders.filter((f) => f.parent === up && f !== folder).map((f) => f.name),
    );
    if (!up) taken.add("미분류");
    const children = model.folders
      .filter((f) => f.parent === id)
      .map((f) => {
        let label = f.name;
        for (let i = 2; taken.has(label); i++) label = f.name + " (" + i + ")";
        taken.add(label);
        return { ...f, name: label, parent: up };
      });
    return {
      ...model,
      folders: model.folders.flatMap((f) => (f === folder ? children : f.parent === id ? [] : [f])),
      items: [
        ...model.items.filter((i) => i.folder !== id),
        ...model.items.filter((i) => i.folder === id).map((i) => ({ ...i, folder: up })),
      ],
    };
  }
  parent = folder?.parent ?? parent;
  name = name.trim();
  if (
    !name ||
    (!parent && name === "미분류") ||
    model.folders.some((f) => f.id !== id && f.parent === parent && f.name === name)
  )
    throw Error("같은 단계에서 사용하지 않는 폴더 이름을 입력하세요.");
  if (op === "rename")
    return { ...model, folders: model.folders.map((f) => (f === folder ? { ...f, name } : f)) };
  if (folder || !id || op !== "create") throw Error("잘못된 폴더입니다.");
  let ancestor = parent,
    depth = 1;
  while (ancestor) {
    const next = model.folders.find((f) => f.id === ancestor);
    if (!next || ++depth > 32) throw Error("폴더는 32단계까지 만들 수 있습니다.");
    ancestor = next.parent;
  }
  return {
    ...model,
    folders: [
      ...model.folders.map((f) => (f.id === parent ? { ...f, collapsed: false } : f)),
      { id, name, parent, collapsed: false },
    ],
  };
}

export function folderItems(model, id) {
  const result = model.items.filter((p) => p.folder === id);
  for (const child of model.folders.filter((f) => f.parent === id))
    result.push(...folderItems(model, child.id));
  return result;
}

export function moveItem(model, item, folder, at) {
  if (!model.items.includes(item) || (folder && !model.folders.some((f) => f.id === folder)))
    return model;
  const items = model.items.filter((p) => p !== item);
  const dest = items.filter((p) => p.folder === folder);
  const target = dest[at];
  items.splice(target ? items.indexOf(target) : items.length, 0, { ...item, folder });
  return {
    ...model,
    items,
    folders: model.folders.map((f) => (f.id === folder ? { ...f, collapsed: false } : f)),
  };
}

export function placement(items, byId) {
  const nodes = new Set(),
    claims = new Set(),
    explicit = new Set();
  let skipped = 0;
  for (const p of items) {
    if (status(p, byId)) {
      skipped++;
      continue;
    }
    const d = byId.get(p.origin || p.id);
    if (d?.kind === "node") {
      nodes.add(d.id);
      explicit.add(d.id);
    } else if (
      ["definition", "relation"].includes(d?.kind) &&
      d.nodes.length &&
      d.nodes.every((id) => byId.get(id)?.kind === "node")
    ) {
      claims.add(d.id);
      for (const id of d.nodes) nodes.add(id);
    } else skipped++;
  }
  return {
    nodes: [...nodes],
    explicit: [...explicit],
    claims: [...claims],
    skipped,
    duplicates: items.length - skipped - claims.size - explicit.size,
  };
}
