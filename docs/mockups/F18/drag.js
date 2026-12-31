// Graph drops and explorer history are preview-only. Keep the app's original
// hit testing, selection, scrolling, move validation and confirmation dialogs.
class DemoCanvasExplorer extends customElements.get("rg-canvas-explorer") {
  setup(host) {
    super.setup(host);
    this.board=document.querySelector("#rg-board");
    this.zone=document.querySelector("#canvas-drop");
    this.ghost=document.querySelector("#canvas-ghost");
    window.addEventListener("pointerup",event=>this.release(event),true);
    window.addEventListener("keydown",event=>{
      if (!this.drag?.active || event.key!=="Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelDrag();
    },true);
  }

  selection() {
    return this.visibleRows.filter(id=>this.chosen.has(id)).map(id=>this.find(id));
  }

  // Walk in the tree's display order, including children of collapsed folders.
  // A selected ancestor covers its entire subtree. Visit each saved ID once.
  canvases(items) {
    const ids=new Set(items.map(item=>item.id));
    const children=new Map();
    for (const item of this.entries()) {
      if (!children.has(item.parent)) children.set(item.parent,[]);
      children.get(item.parent).push(item);
    }
    const records=[];
    function visit(parent,included) {
      for (const item of children.get(parent) || []) {
        const picked=included || ids.has(item.id);
        if (item.view) {
          if (picked) records.push(item);
        } else visit(item.id,picked);
      }
    }
    visit("",false);
    return records;
  }

  context(target,x,y) {
    super.context(target,x,y);
    if (this.menu.hidden) return;
    const open=this.menu.querySelector('[data-tree-action="open"]');
    const batch=this.isFolder(this.menuEntry) || this.chosen.size>1;
    open.innerHTML=this.host.icon("graph")+(batch ? "캔버스 모두 열기" : "새 탭에서 열기<kbd>Enter</kbd>");
    if (!batch || !this.canvases(this.selection()).length) return;
    open.hidden=false;
    const box=this.menu.getBoundingClientRect();
    if (box.bottom>innerHeight-5) this.menu.style.top=Math.max(4,innerHeight-box.height-5)+"px";
    this.actions()[0]?.focus({preventScroll:true});
  }

  action(mode,entry) {
    if (mode==="open" && (this.isFolder(entry) || this.chosen.size>1)) {
      if (!this.host.blocked()) this.host.openBatch(this.canvases(this.selection()),"캔버스 모두 열기");
      return;
    }
    return super.action(mode,entry);
  }

  move(items,parent) {
    return this.history.record("이동",items,()=>super.move(items,parent));
  }

  rowAt(x,y) {
    const hit=document.elementFromPoint(x,y);
    if (!this.tree.contains(hit) || hit===this.tree) return null;
    // Include the connectors and indented space to the left of the label.
    return hit.closest("[data-entry]") ||
      document.elementFromPoint(this.viewport().right-4,y)?.closest("#tree [data-entry]");
  }

  dropTarget(x,y) {
    return super.dropTarget(x,y) || this.rowAt(x,y)?.closest("[data-branch]");
  }

  // Canvas rows offer their entire width as an insertion target. A folder
  // keeps the middle half for nesting, with sibling positions at its edges.
  spot(items,x,y) {
    if (this.overBoard(x,y)) return {target:this.board};
    const target=this.rowAt(x,y);
    if (!target) return {target:this.dropTarget(x,y)};
    const box=target.getBoundingClientRect();
    const ratio=(y-box.top)/box.height;
    if (target.hasAttribute("data-branch")) {
      if (!items.some(item=>this.isFolder(item)) || (ratio>=.25 && ratio<=.75)) return {target};
    } else if (items.every(item=>this.isFolder(item))) {
      // Folders precede files. Show the actual end of this folder group.
      const first=this.model.items.find(item=>item.parent===target.dataset.folder);
      return {target:this.row(first.id),side:"before"};
    }
    return {target,side:ratio<.5 ? "before" : "after"};
  }

  // Both halves bordering a gap resolve to the same element, line and label.
  // DOM siblings stop at the list boundary even when two depths share a y.
  gap(target,side) {
    const row=target.closest(".tree-node");
    const above=side==="after" ? row : row.previousElementSibling;
    const below=side==="before" ? row : row.nextElementSibling;
    const node=above || below;
    return {
      node, target:node.querySelector("[data-entry]"), side:above ? "after" : "before",
      list:row.parentElement.matches(".rg-entries") ? row.parentElement : null,
    };
  }

  insertion(items,gap) {
    const anchor=this.find(gap.target.dataset.entry);
    const parent=anchor.parent;
    const error=this.checkMove(items,parent);
    if (error) return {error};
    const selected=new Set(items.map(item=>item.id));
    const roots=items.filter(item=>!this.ancestors(item.parent).some(f=>selected.has(f.id)));
    const moved=new Set(roots);
    const across=roots.some(item=>item.parent!==parent);
    // Count only stationary siblings before the cut. A moving item may itself
    // border this gap, and folders and canvases have separate backing arrays.
    const siblings=this.entries().filter(item=>item.parent===parent);
    const cut=siblings.indexOf(anchor)+Number(gap.side==="after");
    const left=siblings.slice(0,cut).filter(item=>!moved.has(item));
    const right=siblings.slice(cut).filter(item=>!moved.has(item));
    const order={};
    for (const key of ["folders","items"]) {
      const list=this.model[key];
      const group=roots.filter(item=>this.isFolder(item)===(key==="folders"));
      if (!group.length) continue;
      const rest=list.filter(item=>!moved.has(item));
      const sameKind=item=>this.isFolder(item)===(key==="folders");
      const next=right.find(sameKind), previous=left.findLast(sameKind);
      const index=next ? rest.indexOf(next) : previous ? rest.indexOf(previous)+1 : rest.length;
      rest.splice(index,0,...group);
      // Ignore changes to global indexes that leave all siblings in place.
      const before=list.filter(item=>item.parent===parent);
      const after=rest.filter(item=>item.parent===parent || moved.has(item));
      if (before.length!==after.length || before.some((item,i)=>item!==after[i])) order[key]=rest;
    }
    if (!Object.keys(order).length) return null;
    const folder=this.find(parent)?.name || "최상위";
    const where=!right.length ? "맨 아래" : !left.length ? "맨 위" : `${left.length+1}번째 위치`;
    return {roots,parent,order,kind:across ? "이동" : "순서 변경",hint:folder+" · "+where};
  }

  insert(plan) {
    const {roots,parent,order,kind,hint}=plan;
    return this.history.record(kind,roots,()=>{
      // The shared move validates the whole batch, then renders it once.
      const previous={folders:this.model.folders,items:this.model.items};
      Object.assign(this.model,order);
      const error=super.move(roots,parent);
      if (error) Object.assign(this.model,previous);
      else this.host.positioned(kind,hint,parent);
      return error;
    });
  }

  remove(items) {
    return this.history.record("삭제",items,()=>super.remove(items));
  }

  overBoard(x,y) {
    const hit=document.elementFromPoint(x,y);
    return this.board.contains(hit) && !hit.closest("#sheet-path,.rg-zoom,.rg-align");
  }

  release(event) {
    const drag=this.drag;
    if (!drag?.active || !drag.id || drag.pointer!==event.pointerId || this.host.blocked()) return;
    const {clientX:x,clientY:y}=event;
    const items=drag.items;
    const {target,side}=this.spot(items,x,y);
    if (side) {
      event.preventDefault();
      const plan=this.insertion(items,this.gap(target,side));
      this.cancelDrag(!!plan && !plan.error);
      if (plan) this.error.textContent=plan.error || this.insert(plan);
      return;
    }
    if (target!==this.board) {
      if (target && items.every(item=>item.parent===(target.dataset.branch || ""))) this.cancelDrag();
      return;
    }
    // End capture before replacing the inspector. Aborting the tree's drag
    // listeners prevents this release from also moving the selection.
    event.preventDefault();
    const records=this.canvases(items);
    this.cancelDrag(records.length>0);
    if (records.length) this.host.openBatch(records);
  }

  paintDrag(drag) {
    super.paintDrag(drag);
    if (!drag.id) return;
    drag.items ??= this.selection();
    const {x,y}=drag;
    const {target,side}=this.spot(drag.items,x,y);
    if (side) target.classList.remove("drop-target");
    this.preview(drag.items,target,x,y,null,side);
  }

  cancelDrag(commit=false) {
    super.cancelDrag(commit);
    this.hidePreview();
  }

  // Run the existing batch checks on a detached copy only when the target
  // changes. Saved layouts are never copied, edited or persisted by hovering.
  checkMove(items,parent) {
    const probe=document.createElement("rg-canvas-explorer");
    probe.model={
      folders:this.model.folders.map(folder=>({...folder})),
      items:this.model.items.map(({id,name,parent})=>({id,name,parent})),
    };
    probe.index=new Map(probe.entries().map(item=>[item.id,item]));
    probe.render=()=>{};
    probe.host={changed() {}};
    return probe.move(items.map(item=>probe.find(item.id)),parent);
  }

  hint(items,target,gap) {
    if (!target) return ["idle"];
    if (gap) {
      const plan=this.insertion(items,gap);
      if (!plan) return ["idle"];
      if (plan.error) return ["blocked","warn",plan.error];
      return ["insert","arrowNext",plan.hint];
    }
    if (target===this.board) {
      if (items.some(item=>this.isFolder(item))) {
        const count=this.canvases(items).length;
        return count ? ["open","pop",`캔버스 ${count}개 새 탭에서 열기`] : ["blocked","warn","열 캔버스가 없습니다"];
      }
      return ["open","pop",items.length===1 ? "새 탭에서 열기" : "각각 새 탭에서 열기"];
    }
    const parent=target.dataset.branch || "";
    if (items.every(item=>item.parent===parent)) return ["idle","folderOpen","현재 폴더"];
    const error=this.checkMove(items,parent);
    if (error) return ["blocked","warn",error];
    return ["move","arrowNext","이동 · "+(this.find(parent)?.name || "최상위")];
  }

  // Retain the same list while moving across its gaps or its folder heading.
  highlightList(list) {
    if (this.dropList===list) return;
    this.dropList?.classList.remove("drop-list");
    this.dropList=list;
    list?.classList.add("drop-list");
  }

  clearMarker() {
    this.marker?.remove();
    this.marker=null;
    this.target?.classList.remove("ghost-blocked");
    this.target=null;
  }

  hidePreview() {
    if (!this.ghost || this.ghost.hidden) return;
    this.zone.hidden=this.ghost.hidden=true;
    this.clearMarker();
    this.highlightList(null);
    this.ghost.classList.remove("tour-art");
    this.classList.remove("dragging-entries");
  }

  preview(items,target,x,y,from,side) {
    const ghost=this.ghost;
    const gap=side && this.gap(target,side);
    if (gap) {
      target=gap.target;
      side=gap.side;
    }
    if (ghost.hidden || target!==this.target || side!==this.side) {
      this.clearMarker();
      this.target=target;
      this.side=side;
      const [kind,icon,hint]=this.hint(items,target,gap);
      // A gap belongs to its parent list. A direct drop on a folder belongs
      // to the child list of that folder, even when the folder is nested.
      let list=gap?.list;
      if (!gap && target?.matches("[data-branch]")) {
        list=target.closest(".tree-node").querySelector(":scope > .rg-entries:not([hidden]):not(:empty)");
      }
      this.highlightList(kind==="blocked" ? null : list);
      if (kind==="insert") {
        this.marker=document.createElement("div");
        this.marker.className="canvas-insertion";
        this.marker.dataset.side=side;
        this.marker.setAttribute("aria-hidden","true");
        // An expanded folder and its visible descendants form a single block.
        gap.node.append(this.marker);
      }
      const {icon:ic,escape}=this.host;
      const rows=items.slice(0,2).map((item,index)=>{
        const more=index===1 && items.length>2 ? `<b>+${items.length-2}</b>` : "";
        return `<div>${ic(this.isFolder(item)?"folderOpen":"graph")}<span>${escape(item.name)}</span>${more}</div>`;
      });
      const page=items.length===1 && items[0].view?.at(-1);
      if (page) rows.push(this.host.thumbnail(page));
      if (hint) rows.push(`<div class="ghost-action">${ic(icon)}<span>${escape(hint)}</span></div>`);
      ghost.innerHTML=rows.join("");
      ghost.dataset.kind=kind;
      this.zone.hidden=kind!=="open";
      if (kind==="blocked" && target!==this.board) target.classList.add("ghost-blocked");
      this.classList.add("dragging-entries");
      ghost.hidden=false;
    }
    // Flip near the viewport edges and keep the pointer's target unobstructed.
    const place=(pos,size,limit)=>Math.max(6,Math.min(limit-size-6,
      pos+size+20<=limit ? pos+14 : pos-size-14));
    let left=place(x,ghost.offsetWidth,innerWidth);
    let top=place(y,ghost.offsetHeight,innerHeight);
    if (this.contains(target)) {
      // Leave the candidate row and its neighbors readable. In the stacked
      // layout use the space above the explorer instead of its left side.
      const panel=this.getBoundingClientRect();
      if (panel.left>=ghost.offsetWidth+16) left=panel.left-ghost.offsetWidth-10;
      else if (panel.top>=ghost.offsetHeight+16) top=panel.top-ghost.offsetHeight-10;
    }
    ghost.style.left=left+"px";
    ghost.style.top=top+"px";
    if (from) {
      ghost.style.setProperty("--from-x",place(from.x,ghost.offsetWidth,innerWidth)-left+"px");
      ghost.style.setProperty("--from-y",place(from.y,ghost.offsetHeight,innerHeight)-top+"px");
      ghost.classList.add("tour-art");
    }
  }
}

customElements.define("rg-demo-explorer",DemoCanvasExplorer);
