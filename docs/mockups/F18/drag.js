// Only the mockup accepts saved canvases on the graph. Selection, pointer
// capture, marquee, scrolling and committed folder moves use the app's tree.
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

  overBoard(x,y) {
    const hit=document.elementFromPoint(x,y);
    return this.board.contains(hit) && !hit.closest("#sheet-path,.rg-zoom,.rg-align");
  }

  release(event) {
    const drag=this.drag;
    if (!drag?.active || !drag.id || drag.pointer!==event.pointerId || this.host.blocked()) return;
    const {clientX:x,clientY:y}=event;
    const items=drag.items;
    if (!this.overBoard(x,y)) {
      const folder=this.dropTarget(x,y);
      if (folder && items.every(item=>item.parent===(folder.dataset.branch || ""))) this.cancelDrag();
      return;
    }
    // End capture before replacing the inspector. Aborting the tree's drag
    // listeners prevents this release from also moving the selection.
    event.preventDefault();
    const open=items.every(item=>!this.isFolder(item));
    this.cancelDrag(open);
    if (open) this.host.openDropped(items);
  }

  paintDrag(drag) {
    super.paintDrag(drag);
    if (!drag.id) return;
    drag.items ??= this.selection();
    const {x,y}=drag;
    const target=this.overBoard(x,y) ? this.board : this.dropTarget(x,y);
    this.preview(drag.items,target,x,y);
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

  hint(items,target) {
    if (!target) return ["idle"];
    if (target===this.board) {
      if (items.some(item=>this.isFolder(item))) return ["blocked","warn","캔버스만 열 수 있습니다"];
      return ["open","pop",items.length===1 ? "새 탭에서 열기" : "각각 새 탭에서 열기"];
    }
    const parent=target.dataset.branch || "";
    if (items.every(item=>item.parent===parent)) return ["idle","folderOpen","현재 폴더"];
    const error=this.checkMove(items,parent);
    if (error) return ["blocked","warn",error];
    return ["move","arrowNext","이동 · "+(this.find(parent)?.name || "최상위")];
  }

  hidePreview() {
    if (!this.ghost || this.ghost.hidden) return;
    this.zone.hidden=this.ghost.hidden=true;
    this.target?.classList.remove("ghost-blocked");
    this.target=null;
    this.ghost.classList.remove("tour-art");
    this.classList.remove("dragging-entries");
  }

  preview(items,target,x,y,from) {
    const ghost=this.ghost;
    if (ghost.hidden || target!==this.target) {
      this.hidePreview();
      this.target=target;
      const [kind,icon,hint]=this.hint(items,target);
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
    const left=place(x,ghost.offsetWidth,innerWidth);
    const top=place(y,ghost.offsetHeight,innerHeight);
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
