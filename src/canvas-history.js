// Keep only the affected rows. Tab navigation, working layouts and unrelated
// edits belong to the live workspace, not to a snapshot of this operation.
export function canvasHistory(tree, history, changed) {
  function position() {
    const {folder,current,anchor,chosen}=tree;
    return {folder,current,anchor,chosen:new Set(chosen)};
  }

  function record(kind,items,run) {
    const model=tree.model;
    const deleting=kind==="삭제";
    const ids=deleting ? tree.descendants(items) : new Set(items.map(item=>item.id));
    const rows=[];
    for (const key of ["folders","items"]) {
      model[key].forEach((item,index)=>{
        if (ids.has(item.id)) rows.push({key,item,index,parent:item.parent});
      });
    }
    const before=position(), folded=model.folders.filter(folder=>folder.collapsed);
    const error=run();
    if (error || !rows.length) return error;
    for (const row of rows) {
      row.destination=row.item.parent;
      row.newIndex=model[row.key].indexOf(row.item);
    }
    if (rows.every(row=>row.index===row.newIndex && row.parent===row.destination)) return error;
    const expanded=folded.filter(folder=>!folder.collapsed);
    const after=position();
    history.recordCanvas({
      command:"캔버스 "+kind,
      apply(redo) {
        if (model!==tree.model || tree.readOnly) throw Error("캔버스 목록 확인 필요");
        const restoring=deleting && !redo;
        for (const {item} of rows) {
          if (restoring ? tree.find(item.id) : tree.find(item.id)!==item)
            throw Error("캔버스 목록이 변경되었습니다.");
        }
        if (deleting && redo) {
          if (tree.descendants(items).size!==ids.size) throw Error("폴더 내용이 변경되었습니다.");
          tree.detach(items);
        } else {
          // Validate all names and depths before publishing either array.
          // Later creates and renames must never be overwritten by undo.
          const proposed=new Map(rows.map(row=>[row.item,redo ? row.destination : row.parent]));
          const entries=tree.entries();
          if (restoring) entries.push(...proposed.keys());
          const names=new Set(), parents=new Map();
          for (const item of entries) {
            const parent=proposed.get(item) ?? item.parent;
            const name=parent+"/"+item.name.toLowerCase();
            if (names.has(name)) throw Error("같은 폴더에 ‘"+item.name+"’ 이름이 있습니다.");
            names.add(name);
            if (tree.isFolder(item)) parents.set(item.id,parent);
          }
          for (const item of entries) {
            let depth=tree.isFolder(item) ? 1 : 0;
            for (let p=proposed.get(item) ?? item.parent;p;p=parents.get(p)) {
              if (!parents.has(p) || ++depth>64) throw Error("폴더 구조 확인 필요");
            }
          }
          const at=redo ? "newIndex" : "index";
          for (const key of ["folders","items"]) {
            const ordered=rows.filter(row=>row.key===key).sort((a,b)=>a[at]-b[at]);
            if (!ordered.length) continue;
            const list=model[key].filter(item=>!ids.has(item.id));
            for (const row of ordered) {
              row.item.parent=proposed.get(row.item);
              list.splice(row[at],0,row.item);
              tree.index.set(row.item.id,row.item);
            }
            model[key]=list;
          }
          for (const folder of expanded) folder.collapsed=!redo;
        }
        const state=redo ? after : before;
        Object.assign(tree,state,{chosen:new Set(state.chosen)});
        for (const id of tree.chosen) tree.expand(tree.find(id)?.parent);
        tree.error.textContent="";
        tree.render(tree.anchor);
        if (!deleting || !redo) changed();
      },
    });
    return error;
  }
  return {record};
}
