import { pinKey } from "./favorite-model.js";

// Only the main WebView holds private pin snapshots. A reader receives a
// receipt for its own operation, never the folders or another reader's edits.
export function pinHistory({ current, publish, blocked }) {
  const versions = new Map();
  let serial = 0;
  const index = items => new Map(items.map(p => [pinKey(p), p]));
  const version = key => {
    if (!versions.has(key)) versions.set(key, ++serial);
    return versions.get(key);
  };

  function capture(next, command) {
    const previous = current();
    const before = index(previous.items), after = index(next.items);
    // Q14 preserves object identity for untouched rows. Explicit moves
    // replace the row, even when it stays in the same folder.
    const keys = new Set([...before.keys(),...after.keys()]);
    const changes = [];
    for (const key of keys) {
      const old = version(key);
      if (before.get(key) === after.get(key)) continue;
      const fresh = ++serial;
      changes.push({ key, old, fresh });
      versions.set(key,fresh);
    }
    const foldersChanged = previous.folders !== next.folders;
    return { command, apply(redo) {
      if (blocked()) throw Error("즐겨찾기 변경 불가");
      const actual = current(), live = index(actual.items);
      const source = redo ? before : after, target = redo ? after : before;
      const folders = foldersChanged ? (redo ? next : previous).folders : actual.folders;
      const changed = new Set(changes.map(c=>c.key));
      for (const {key,old,fresh} of changes) {
        if (versions.get(key) !== (redo ? old : fresh) ||
            live.has(key) !== source.has(key) ||
            live.get(key)?.lost !== source.get(key)?.lost)
          throw Error("즐겨찾기 변경 충돌");
      }
      // Restore the recorded relative order, preserving other windows'
      // removals and late additions. A restored older row precedes new rows.
      const items = [];
      for (const [key,p] of target) {
        if (changed.has(key)) items.push(p);
        else if (live.has(key)) items.push(live.get(key));
      }
      for (const [key,p] of live) {
        if (changed.has(key) || target.has(key)) continue;
        const at = items.findIndex(row => {
          const id = pinKey(row);
          const change = changes.find(c=>c.key===id);
          return (change ? (redo ? change.fresh : change.old) : version(id)) > version(key);
        });
        items.splice(at===-1 ? items.length : at,0,p);
      }
      const folderIds = new Set(folders.map(f=>f.id));
      if (items.some(p=>p.folder && !folderIds.has(p.folder))) throw Error("즐겨찾기 폴더 변경");
      publish({...actual,folders,items});
      for (const {key,old,fresh} of changes) versions.set(key,redo ? fresh : old);
    }};
  }
  return {capture,clear:()=>versions.clear()};
}
