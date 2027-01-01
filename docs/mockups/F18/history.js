// The preview models explorer changes in the main window's history.
// Store the affected records, not snapshots of the workspace or edited sheets.
class CanvasHistory {
  constructor(tree,tabs,notify) {
    this.tree=tree;
    this.tabs=tabs;
    this.notify=notify;
    this.undo=document.getElementById("work-undo");
    this.redo=document.getElementById("work-redo");
    this.reset();
  }

  reset() {
    this.past=[];
    this.future=[];
    this.update();
  }

  update() {
    for (const [button,stack,label,keys] of [
      [this.undo,this.past,"실행 취소","Ctrl+Z"],
      [this.redo,this.future,"다시 실행","Ctrl+Shift+Z / Ctrl+Y"],
    ]) {
      const last=stack.at(-1);
      button.disabled=!last;
      button.title=(last ? last.kind+" " : "")+label+" · "+keys;
    }
  }

  // A new save, creation or rename also ends the redo branch. Folding,
  // selecting and opening items must leave both directions available.
  revision() {
    return JSON.stringify(this.tree.entries().map(item=>[item.id,item.name,item.parent]));
  }

  checkEdits(layoutSaved=false) {
    if (this.future.length && (layoutSaved || this.revision()!==this.redoBase)) {
      this.future=[];
      this.update();
    }
  }

  position() {
    const {folder,current,anchor,chosen}=this.tree;
    return {folder,current,anchor,chosen:new Set(chosen)};
  }

  links(ids) {
    return this.tabs().filter(tab=>ids.has(tab.canvas?.id)).map(tab=>[tab,tab.canvas]);
  }

  record(kind,items,run) {
    const tree=this.tree;
    const step={kind,before:this.position()};
    if (kind==="삭제") {
      step.ids=tree.descendants(items);
      step.links=this.links(step.ids);
      step.rows=[];
      for (const key of ["folders","items"]) {
        tree.model[key].forEach((item,index)=>{
          if (step.ids.has(item.id)) step.rows.push({key,index,item});
        });
      }
    } else {
      step.rows=items.map(item=>{
        const key=tree.isFolder(item) ? "folders" : "items";
        return {key,item,from:item.parent,fromIndex:tree.model[key].indexOf(item)};
      });
      step.expanded=tree.model.folders.filter(item=>item.collapsed);
    }
    const error=run();
    if (error) return error;
    if (step.ids) {
      if (step.rows.some(({item})=>tree.find(item.id))) return;
    } else {
      for (const row of step.rows) {
        row.to=row.item.parent;
        row.toIndex=tree.model[row.key].indexOf(row.item);
      }
      if (step.rows.every(row=>row.from===row.to && row.fromIndex===row.toIndex)) return error;
      step.expanded=step.expanded.filter(item=>!item.collapsed);
    }
    if (step.rows.length) {
      step.after=this.position();
      this.past.push(step);
      this.future=[];
      this.update();
    }
    return error;
  }

  // Check the complete proposed tree before restoring any member of a batch.
  conflict(step,forward) {
    const targets=new Map(step.rows.map(({item,from,to})=>[item,forward?to:from]));
    const entries=this.tree.entries();
    if (step.ids) entries.push(...targets.keys());
    const names=new Set(), parents=new Map();
    for (const item of entries) {
      const parent=targets.get(item) ?? item.parent;
      const key=parent+"/"+item.name.toLowerCase();
      if (names.has(key)) return "같은 폴더에 ‘"+item.name+"’ 이름이 있습니다.";
      names.add(key);
      if (this.tree.isFolder(item)) parents.set(item.id,parent);
    }
    for (const id of parents.keys()) {
      let depth=0;
      for (let p=id;p;p=parents.get(p)) {
        if (!parents.has(p) || ++depth>64) return "원래 폴더 구조를 복원할 수 없습니다.";
      }
    }
    return "";
  }

  apply(forward) {
    const tree=this.tree;
    const source=forward ? this.future : this.past;
    const step=source.at(-1);
    if (!step || tree.drag || tree.edit || !tree.menu.hidden || tree.host.blocked()) return;
    tree.host.pause();
    if (!step.ids || !forward) {
      const error=this.conflict(step,forward);
      if (error) return this.notify("복원 보류",error);
    }
    if (!step.ids) {
      for (const row of step.rows) row.item.parent=forward ? row.to : row.from;
      // Restore only the moved entries. Later additions and unrelated edits stay.
      const index=forward ? "toIndex" : "fromIndex";
      for (const key of ["folders","items"]) {
        const rows=step.rows.filter(row=>row.key===key).sort((a,b)=>a[index]-b[index]);
        if (!rows.length) continue;
        const moved=new Set(rows.map(row=>row.item));
        const list=tree.model[key].filter(item=>!moved.has(item));
        for (const row of rows) list.splice(row[index],0,row.item);
        tree.model[key]=list;
      }
      for (const folder of step.expanded) folder.collapsed=!forward;
    } else if (forward) {
      // Tabs opened after undo also keep their working layouts on redo.
      step.links=this.links(step.ids);
      for (const [tab] of step.links) tab.canvas=null;
      for (const key of ["folders","items"]) {
        tree.model[key]=tree.model[key].filter(item=>!step.ids.has(item.id));
      }
      for (const id of step.ids) tree.index.delete(id);
    } else {
      for (const {key,index,item} of step.rows) {
        tree.model[key].splice(index,0,item);
        tree.index.set(item.id,item);
      }
      for (const [tab,record] of step.links) {
        if (this.tabs().includes(tab) && !tab.canvas) tab.canvas=record;
      }
    }
    const state=forward ? step.after : step.before;
    Object.assign(tree,state,{chosen:new Set(state.chosen)});
    for (const id of tree.chosen) tree.expand(tree.find(id)?.parent);
    tree.error.textContent="";
    tree.render(tree.anchor);
    source.pop();
    (forward ? this.past : this.future).push(step);
    if (this.future.length) this.redoBase=this.revision();
    this.update();
    const message=step.ids ? (forward ? "저장본을 다시 삭제했습니다." : "삭제한 항목을 원래 위치에 복원했습니다.")
      : step.kind==="순서 변경" ? (forward ? "바꾼 순서를 다시 적용했습니다." : "원래 순서로 돌려놓았습니다.")
      : (forward ? "항목을 다시 옮겼습니다." : "옮긴 항목을 원래 폴더와 위치에 돌려놓았습니다.");
    this.notify(step.kind+(forward ? " 다시 실행" : " 취소"),message,forward);
  }
}
