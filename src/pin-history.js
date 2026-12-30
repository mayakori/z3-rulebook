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
      const changed = new Map(changes.map(c=>[c.key,redo ? c.fresh : c.old]));
      for (const {key,old,fresh} of changes) {
        const now=live.get(key), expected=source.get(key);
        if (versions.get(key) !== (redo ? old : fresh) ||
            !!now !== !!expected || now?.lost !== expected?.lost ||
            now?.origin !== expected?.origin || now?.point?.left !== expected?.point?.left ||
            now?.point?.right !== expected?.point?.right || now?.point?.stamp !== expected?.point?.stamp)
          throw Error("즐겨찾기 변경 충돌");
      }
      // Restore the recorded relative order, preserving other windows'
      // removals and late additions. A restored older row precedes new rows.
      const items = actual.items.filter(p=>!changed.has(pinKey(p)));
      const slots=new Map(items.map((row,i)=>[pinKey(row),i]));
      let at=0,inserted=0;
      for (const [key,row] of target) {
        if (!changed.has(key)) {
          if (slots.has(key)) at=Math.max(at,slots.get(key)+1+inserted);
          continue;
        }
        // A newly appended row from another window might precede this
        // detached row by creation time, even without a shared neighbour.
        while (at<items.length && !target.has(pinKey(items[at])) &&
               version(pinKey(items[at]))<changed.get(key)) at++;
        items.splice(at++,0,row);
        inserted++;
      }
      const folderIds = new Set(folders.map(f=>f.id));
      if (items.some(p=>p.folder && !folderIds.has(p.folder))) throw Error("즐겨찾기 폴더 변경");
      publish({...actual,folders,items});
      for (const {key,old,fresh} of changes) versions.set(key,redo ? fresh : old);
    }};
  }
  return {capture,clear:()=>versions.clear()};
}
