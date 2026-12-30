// Shared by the Tauri workspace and the standalone file:// design preview.
// Storage, tab activation and window modality stay with the host.
class CanvasExplorer extends HTMLElement {
  setup(host) {
    this.host = host;
    const {icon} = host;
    this.innerHTML = `
      <h2>${icon("canvases")}캔버스 탐색기
        <button id="add-folder" title="새 폴더" aria-label="새 폴더">${icon("folderPlus")}</button>
        <button id="hide-explorer" title="명제 패널로 돌아가기" aria-label="탐색기 닫기">${icon("close")}</button>
      </h2>
      <div id="tree" tabindex="0" aria-label="저장한 캔버스와 폴더" aria-haspopup="menu"></div>
      <p id="tree-error" role="alert"></p>`;
    const frame = this.closest(".rg-window");
    frame.insertAdjacentHTML("beforeend", `
      <div id="canvas-menu" role="menu" aria-label="캔버스 탐색기 메뉴" hidden>
        <button role="menuitem" data-tree-action="new" tabindex="-1">${icon("graph")}새 캔버스</button>
        <button role="menuitem" data-tree-action="folder" tabindex="-1">${icon("folderPlus")}새 폴더</button>
        <button role="menuitem" data-tree-action="rename" tabindex="-1">${icon("pencil")}이름 바꾸기<kbd>F2</kbd></button>
        <button role="menuitem" data-tree-action="move" tabindex="-1">${icon("folderOpen")}폴더로 이동</button>
        <button role="menuitem" data-tree-action="delete" tabindex="-1">${icon("trash")}삭제<kbd>Del</kbd></button>
      </div>
      <dialog id="canvas-move" class="canvas-dialog" aria-labelledby="canvas-move-title">
        <h2 id="canvas-move-title"></h2>
        <select id="canvas-destination" aria-label="이동할 폴더"></select>
        <p id="canvas-move-error" role="alert"></p>
        <div class="canvas-actions"><button id="canvas-move-confirm">이동</button><button id="canvas-move-cancel">취소</button></div>
      </dialog>
      <dialog id="canvas-delete" class="canvas-dialog" aria-labelledby="canvas-delete-title">
        <h2 id="canvas-delete-title"></h2>
        <div class="canvas-actions"><button id="canvas-delete-cancel">취소</button><button id="canvas-delete-confirm">삭제</button></div>
      </dialog>`);
    const $ = selector => frame.querySelector(selector);
    this.tree = $("#tree");
    this.menu = $("#canvas-menu");
    this.error = $("#tree-error");
    this.moveDialog = $("#canvas-move");
    this.deleteDialog = $("#canvas-delete");
    this.destination = $("#canvas-destination");
    this.moveError = $("#canvas-move-error");
    this.addButton = $("#add-folder");
    this.addButton.onclick = () => this.action("folder");
    $("#hide-explorer").onclick = host.close;
    this.tree.onclick = ev => this.clickRow(ev);
    this.oncontextmenu = ev => {
      if (ev.target.closest("input")) return;
      ev.preventDefault();
      this.context(ev.target, ev.clientX, ev.clientY);
    };
    this.tree.onkeydown = ev => this.key(ev);
    // Bringing a row into view can queue a scroll notification just before
    // contextmenu. Dismiss only on movement after the menu was positioned.
    this.tree.onscroll = () => {
      if (!this.menu.hidden && this.tree.scrollTop !== this.menuScroll) this.dismissMenu();
    };
    this.menu.onkeydown = ev => this.menuKey(ev);
    this.menu.onclick = ev => {
      const button = ev.target.closest("[data-tree-action]");
      if (!button) return;
      const entry = this.menuEntry;
      this.dismissMenu();
      this.action(button.dataset.treeAction, entry);
    };
    for (const dialog of [this.moveDialog,this.deleteDialog]) {
      $("#" + dialog.id + "-cancel").onclick = () => dialog.close();
    }
    $("#canvas-move-confirm").onclick = () => {
      const error = this.move(this.pending, this.destination.value);
      if (error) this.moveError.textContent = error;
      else this.moveDialog.close();
    };
    this.destination.onchange = () => { this.moveError.textContent = ""; };
    $("#canvas-delete-confirm").onclick = () => {
      const targets = this.pending;
      this.deleteDialog.close();
      this.remove(targets);
    };
    document.addEventListener("pointerdown", ev => {
      if (!this.menu.hidden && !this.menu.contains(ev.target)) this.dismissMenu();
    },true);
    window.addEventListener("resize", () => this.dismissMenu());
    window.addEventListener("blur", () => { this.dismissMenu(); this.cancelDrag(); });
    this.installDrag();
    this.bind();
  }

  bind(data, readOnly = false) {
    this.dismissMenu();
    this.cancelDrag();
    for (const dialog of [this.moveDialog,this.deleteDialog]) if (dialog.open) dialog.close();
    this.edit = null;
    this.pending = [];
    this.index = new Map();
    this.model = data ? structuredClone(data) : {version:1,folders:[],items:[]};
    for (const entry of this.entries()) this.index.set(entry.id,entry);
    this.readOnly = readOnly;
    this.addButton.disabled = readOnly;
    this.folder = "";
    this.current = null;
    this.chosen = new Set();
    this.drafts = new Set();
    this.anchor = null;
    this.error.textContent = readOnly ? "캔버스를 저장할 수 없습니다. 개인 저장 상태를 확인하세요." : "";
    this.render();
  }
  entries() { return [...this.model.folders,...this.model.items]; }
  find(id) { return id && this.index.get(id); }
  isFolder(entry) { return entry && "collapsed" in entry; }
  ancestors(parent) {
    const result = [];
    for (let node = this.find(parent); node; node = this.find(node.parent)) result.unshift(node);
    return result;
  }
  path(entry) { return [...this.ancestors(entry.parent), entry].map(node => node.name).join(" › "); }
  expand(parent) {
    for (const node of this.ancestors(parent)) node.collapsed = false;
  }
  // Reserve the existing titles first, so closing or reordering a tab never
  // renumbers another draft. Both the preview and the app use the same names.
  nameDrafts(tabs) {
    const used = new Set(this.entries().map(item=>item.name.toLowerCase()));
    this.drafts.clear();
    for (const tab of tabs) {
      if (tab.canvas || used.has(tab.draftName)) tab.draftName = null;
      if (tab.draftName) used.add(tab.draftName);
    }
    let serial = 1;
    for (const tab of tabs) {
      if (tab.canvas) continue;
      if (!tab.draftName) {
        let candidate;
        do {
          candidate = serial === 1 ? "새 캔버스" : "새 캔버스 (" + serial + ")";
          serial++;
        } while (used.has(candidate));
        tab.draftName = candidate;
        used.add(candidate);
      }
      this.drafts.add(tab.draftName);
    }
  }
  unique(parent, base, canvas = false, ownDraft) {
    const taken = new Set(this.entries().filter(item=>canvas || item.parent===parent).map(item=>item.name.toLowerCase()));
    if (canvas) {
      for (const draft of this.drafts) if (draft!==ownDraft) taken.add(draft);
      if (taken.has(base) && /^새 캔버스 \(\d+\)$/.test(base)) base = "새 캔버스";
    }
    let value = base;
    for (let i=2; taken.has(value.toLowerCase()); i++) {
      const suffix = " ("+i+")";
      const stem = base.slice(0,120-suffix.length).replace(/[\uD800-\uDBFF]$/, "");
      value = stem.trimEnd()+suffix;
    }
    return value;
  }
  add(view, base, parent=this.folder, ownDraft) {
    const item = {id:crypto.randomUUID(),parent,name:this.unique(parent,base,true,ownDraft),view};
    this.model.items.push(item);
    this.index.set(item.id,item);
    this.expand(parent);
    this.setCurrent(item);
    return item;
  }
  setCurrent(item) {
    this.folder = item ? (this.isFolder(item) ? item.id : item.parent) : "";
    this.current = item?.id;
    this.anchor = this.current;
    this.chosen.clear();
  }
  row(id) { return this.tree.querySelector(`[data-entry="${id}"]`); }
  render(reveal) {
    const {icon,escape} = this.host;
    const children = new Map();
    for (const item of this.entries()) {
      if (!children.has(item.parent)) children.set(item.parent, []);
      children.get(item.parent).push(item);
    }
    this.visibleRows = [];
    const rows = (parent,depth) => (children.get(parent)||[]).map(item => {
      this.visibleRows.push(item.id);
      const label = escape(item.name);
      const attrs = `data-entry="${item.id}" style="--depth:${Math.min(7,depth)}"`;
      if (!this.isFolder(item)) {
        return `<div class="rg-lib-row"><button class="rg-lib-item" ${attrs} data-canvas="${item.id}" data-folder="${parent}"
          title="${label} · 새 탭에서 열기">${icon("graph")}<span>${label}</span></button></div>`;
      }
      const count = children.get(item.id)?.length || 0;
      return `<section class="rg-group"><h3><button class="rg-folder" ${attrs} data-branch="${item.id}"
        aria-expanded="${!item.collapsed}" title="${label}">${icon("right")}${icon("folderOpen")}<span>${label}</span><b class="rg-qty">${count}</b></button></h3>
        <div class="rg-entries" ${item.collapsed?"hidden":""}>${item.collapsed?"":rows(item.id,depth+1)}</div></section>`;
    }).join("");
    this.tree.innerHTML = rows("",0) || '<p class="canvas-empty">저장한 캔버스가 없습니다.</p>';
    this.sync();
    if (reveal) this.row(reveal)?.scrollIntoView?.({block:"nearest",inline:"nearest"});
  }
  sync() {
    for (const button of this.tree.querySelectorAll("[data-entry]")) {
      const id = button.dataset.entry;
      const picked = this.chosen.has(id);
      const active = picked || (!this.chosen.size && this.current === id);
      button.setAttribute("aria-pressed",String(picked));
      const row = button.closest(".rg-lib-row") || button;
      row.classList.toggle("is-active",active);
    }
  }
  clear() {
    this.chosen.clear();
    this.anchor = null;
    this.sync();
  }
  clickRow(ev) {
    if (this.dragClick) { this.dragClick = false; return; }
    if (this.host.blocked() || this.edit || ev.target.closest("input")) return;
    this.host.pause?.();
    const button = ev.target.closest("[data-entry]");
    if (!button) { this.current = null; this.folder = ""; this.clear(); return; }
    const item = this.find(button.dataset.entry);
    if (!item) return;
    if (!this.readOnly && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) {
      this.pick(item,ev);
      return;
    }
    this.setCurrent(item);
    if (this.isFolder(item)) {
      item.collapsed = !item.collapsed;
      this.render(item.id);
      this.row(item.id)?.focus({preventScroll:true});
      if (!this.readOnly) this.host.changed();
    } else {
      this.sync();
      this.host.open(item);
    }
  }
  pick(item, ev) {
    const id = item.id;
    if (ev.shiftKey) {
      if (!this.visibleRows.includes(this.anchor)) this.anchor = id;
      const a=this.visibleRows.indexOf(this.anchor), b=this.visibleRows.indexOf(id);
      if (!ev.ctrlKey && !ev.metaKey) this.chosen.clear();
      for (const key of this.visibleRows.slice(Math.min(a,b),Math.max(a,b)+1)) {
        // Folder operations include the entire subtree, even when collapsed.
        // Require an explicit folder pick, including at the ends of a range.
        if (!this.isFolder(this.find(key))) this.chosen.add(key);
      }
    } else {
      if (this.chosen.has(id)) this.chosen.delete(id); else this.chosen.add(id);
      this.anchor = id;
    }
    this.sync();
  }
  key(ev) {
    if (ev.isComposing || ev.keyCode === 229 || this.edit || this.host.blocked()) return;
    const button = ev.target.closest("[data-entry]");
    const entry = this.find(button?.dataset.entry);
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (ev.key === "Escape") {
      if (this.chosen.size) this.clear(); else this.host.close();
    } else if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      this.context(ev.target);
    } else if ((ev.key==="ArrowDown" || ev.key==="ArrowUp") && this.visibleRows.length) {
      const i=this.visibleRows.indexOf(entry?.id);
      const index=Math.min(this.visibleRows.length-1,Math.max(0,i+(ev.key==="ArrowUp"?-1:1)));
      const next=this.visibleRows[index];
      this.row(next).focus();
      if (ev.shiftKey && !this.readOnly) { this.anchor ??= entry?.id; this.pick(this.find(next),ev); }
    } else if (this.readOnly) return;
    else if (ctrl && ev.key.toLowerCase()==="a") {
      this.chosen = new Set(this.visibleRows.filter(id=>!this.isFolder(this.find(id))));
      this.sync();
    } else if (entry && ev.key===" ") this.pick(entry,ev);
    else if (ev.key==="Delete" && (entry || this.chosen.size)) this.action("delete",entry);
    else if (entry && ev.key==="F2" && this.chosen.size<2) this.action("rename",entry);
    else return;
    ev.stopPropagation();
    ev.preventDefault();
  }
  actions() { return Array.from(this.menu.querySelectorAll("button:not([hidden])")); }
  dismissMenu(restore = false) {
    this.menu.hidden = true;
    const button = this.menuTarget;
    this.menuTarget = this.menuEntry = null;
    button?.classList.remove("menu-target");
    if (restore) button?.focus({preventScroll:true});
  }
  context(target,x,y) {
    if (this.readOnly || this.edit || this.host.blocked()) return;
    this.host.pause?.();
    this.dismissMenu();
    const button = target.closest("[data-entry]");
    const entry = this.find(button?.dataset.entry);
    if (!this.chosen.has(entry?.id)) this.clear();
    this.menuEntry = entry;
    this.menuTarget = button || this.tree;
    this.menuScroll = this.tree.scrollTop;
    button?.classList.add("menu-target");
    for (const b of this.menu.querySelectorAll("button")) {
      const mode = b.dataset.treeAction;
      b.hidden = mode==="new" || mode==="folder" ? this.chosen.size>1 :
        !entry || (mode==="rename" && this.chosen.size>1);
    }
    this.menu.hidden = false;
    const rect = this.menuTarget.getBoundingClientRect();
    // App zoom can differ from the system scale. Anchor with actual CSS pixels.
    const box = this.menu.getBoundingClientRect();
    const top = this.closest(".rg-window").querySelector(".titlebar")?.getBoundingClientRect().bottom ?? 4;
    this.menu.style.left = Math.max(4,Math.min(x??rect.left+8,innerWidth-box.width-5))+"px";
    this.menu.style.top = Math.max(top,Math.min(y??rect.top+22,innerHeight-box.height-5))+"px";
    this.actions()[0]?.focus({preventScroll:true});
  }
  menuKey(ev) {
    ev.stopPropagation();
    if (ev.key==="Escape" || ev.key==="Tab") {
      ev.preventDefault();
      this.dismissMenu(true);
    } else if (["ArrowUp","ArrowDown","Home","End"].includes(ev.key)) {
      ev.preventDefault();
      const buttons = this.actions();
      const i = buttons.indexOf(document.activeElement);
      const next = ev.key==="Home"?0:ev.key==="End"?buttons.length-1:
        (i+(ev.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;
      buttons[next].focus();
    }
  }
  action(action, entry) {
    if (this.host.blocked() || this.readOnly) return;
    this.host.pause?.();
    this.error.textContent = "";
    const parent=this.isFolder(entry)?entry.id:entry?.parent || "";
    if (action==="new") {
      this.folder = parent;
      this.host.create();
    } else if (action==="folder") {
      if (this.ancestors(parent).length>=64) {
        this.error.textContent="하위 폴더를 더 만들 수 없습니다.";
        return;
      }
      const item={id:crypto.randomUUID(),parent,name:this.unique(parent,"새 폴더"),collapsed:false};
      this.model.folders.push(item);
      this.index.set(item.id,item);
      this.expand(parent);
      this.setCurrent(item);
      this.host.changed();
      this.rename(item);
    } else if (action==="rename" && entry) {
      this.setCurrent(entry);
      this.rename(entry);
    } else {
      const ids = this.chosen.size ? this.chosen : new Set(entry?[entry.id]:[]);
      const targets = this.entries().filter(item=>ids.has(item.id));
      if (!targets.length) return;
      this.pending = targets;
      if (action==="move") this.chooseFolder(targets);
      if (action==="delete") {
        const removed=this.descendants(targets);
        const count=this.model.items.filter(item=>removed.has(item.id)).length;
        const folders=removed.size-count;
        const title=[folders && "폴더 "+folders+"개",count && "캔버스 "+count+"개"].filter(Boolean).join("와 ");
        this.deleteDialog.querySelector("h2").textContent=removed.size===1?
          "‘"+targets[0].name+"’ 항목을 삭제할까요?":title+"를 삭제할까요?";
        this.host.dialog(this.deleteDialog);
        this.deleteDialog.querySelector("#canvas-delete-cancel").focus();
      }
    }
  }
  descendants(items) {
    const selected=new Set(items.map(item=>item.id));
    const removed=new Set(selected);
    for (const entry of this.entries()) {
      if (this.ancestors(entry.parent).some(f=>selected.has(f.id))) removed.add(entry.id);
    }
    return removed;
  }
  chooseFolder(items) {
    const blocked=this.descendants(items);
    this.moveDialog.querySelector("h2").textContent=items.length===1?
      "‘"+items[0].name+"’ 이동":items.length+"개 항목 이동";
    this.moveError.textContent="";
    const list=[new Option("최상위","")];
    for (const folder of this.model.folders) {
      if (!blocked.has(folder.id)) list.push(new Option(this.path(folder),folder.id));
    }
    this.destination.replaceChildren(...list);
    this.host.dialog(this.moveDialog);
    this.destination.focus();
  }
  move(items,parent) {
    if (this.readOnly || !items.length || items.some(item=>this.find(item.id)!==item)) return "목록이 변경되었습니다.";
    if ((parent && !this.isFolder(this.find(parent))) || this.descendants(items).has(parent))
      return "자기 자신이나 하위 폴더로 이동할 수 없습니다.";
    // Validate the whole batch before changing any entry. When both a directory
    // and a child are selected, move the directory once and keep its subtree.
    const picked=new Set(items.map(item=>item.id));
    const roots=items.filter(item=>!this.ancestors(item.parent).some(f=>picked.has(f.id)));
    const names=new Set(this.entries().filter(item=>item.parent===parent&&!roots.includes(item))
      .map(item=>item.name.toLowerCase()));
    for (const item of roots) {
      const name=item.name.toLowerCase();
      if (names.has(name)) return "‘"+item.name+"’ 이름이 겹칩니다. 다른 폴더를 선택하세요.";
      names.add(name);
      if (this.isFolder(item)) {
        const extra=this.ancestors(parent).length-this.ancestors(item.parent).length;
        if (extra>0 && this.model.folders.some(f=>this.ancestors(f.id).includes(item) && this.ancestors(f.id).length+extra>64))
          return "폴더 깊이가 64단계를 넘습니다.";
      }
    }
    for (const item of roots) item.parent=parent;
    this.expand(parent);
    this.folder=parent;
    this.chosen=new Set(roots.map(f=>f.id));
    this.anchor=roots[0].id;
    this.render(this.anchor);
    this.host.changed();
    return "";
  }
  remove(items) {
    if (this.readOnly || items.some(item=>this.find(item.id)!==item)) return;
    const ids=this.descendants(items);
    this.model.folders=this.model.folders.filter(item=>!ids.has(item.id));
    this.model.items=this.model.items.filter(item=>!ids.has(item.id));
    for (const id of ids) this.index.delete(id);
    if (ids.has(this.folder)) this.folder="";
    if (ids.has(this.current)) this.current=null;
    this.chosen.clear();
    this.anchor=null;
    this.render();
    this.host.changed(ids);
  }
  rename(entry) {
    this.render(entry.id);
    const button=this.row(entry.id);
    if (!button) return;
    const field=document.createElement("div");
    field.className=button.className+" name-row";
    field.style.cssText=button.style.cssText;
    field.innerHTML=button.innerHTML;
    const input=document.createElement("input");
    input.id="tree-name";
    input.maxLength=120;
    input.value=entry.name;
    input.autocomplete="off";
    input.setAttribute("aria-label",this.isFolder(entry)?"폴더 이름":"캔버스 이름");
    input.setAttribute("aria-describedby","tree-error");
    field.querySelector("span").replaceWith(input);
    button.replaceWith(field);
    this.edit=input;
    const clearError=()=>{this.error.textContent="";input.removeAttribute("aria-invalid");};
    clearError();
    const finish = mode => {
      if (this.edit!==input) return;
      const name=input.value.trim();
      const duplicate=this.entries().some(i=>i!==entry && i.parent===entry.parent && i.name.toLowerCase()===name.toLowerCase());
      const message=!name || name.length>120 || /[\x00-\x1f\x7f-\x9f]/.test(name)
        ? "이름을 1~120자로 입력하세요." : duplicate ? "같은 위치에 이 이름이 있습니다." : "";
      if (message && mode==="enter") {
        input.setAttribute("aria-invalid","true");
        this.error.textContent=message;
        input.select();
        return;
      }
      this.edit=null;
      clearError();
      const changed=mode!=="cancel" && !message && entry.name!==name;
      if (changed) entry.name=name;
      if (message && mode==="blur") this.error.textContent=message+" 원래 이름을 유지합니다.";
      button.querySelector("span").textContent=entry.name;
      button.title=entry.name+(this.isFolder(entry)?"":" · 새 탭에서 열기");
      field.replaceWith(button);
      if (changed) this.host.changed();
      this.host.named?.(entry);
      if (mode!=="blur") button.focus({preventScroll:true});
    };
    input.oninput=()=>{this.host.pause?.(); clearError();};
    input.onpointerdown=()=>this.host.pause?.();
    input.onkeydown=ev=>{
      ev.stopPropagation();
      this.host.pause?.();
      if (ev.isComposing || ev.keyCode===229) return;
      if (ev.key==="Enter" || ev.key==="Escape") {
        ev.preventDefault();
        finish(ev.key==="Enter"?"enter":"cancel");
      }
    };
    input.onblur=()=>finish("blur");
    field.scrollIntoView?.({block:"nearest",inline:"nearest"});
    input.focus({preventScroll:true});
    input.select();
  }
  cancelDrag() {
    this.drag=null;
    this.tree.querySelector(".drop-target")?.classList.remove("drop-target");
    this.tree.classList.remove("drop-root");
  }
  installDrag() {
    const tree=this.tree;
    tree.addEventListener("pointerdown",ev=>{
      this.dragClick=false;
      this.cancelDrag();
      if (ev.button || this.readOnly || this.host.blocked() || ev.ctrlKey || ev.shiftKey || ev.metaKey) return;
      const id=ev.target.closest("[data-entry]")?.dataset.entry;
      if (id) {
        // Dragging a different row can be the gesture that finishes naming
        // the new destination. Keep that very first pointerdown.
        this.edit?.blur();
        this.error.textContent="";
        this.drag={id, pointer:ev.pointerId, x:ev.clientX, y:ev.clientY};
      }
    });
    tree.addEventListener("pointermove",ev=>{
      const drag=this.drag;
      if (!drag || drag.pointer!==ev.pointerId || !(ev.buttons & 1)) return;
      if (!drag.active) {
        if (Math.hypot(ev.clientX-drag.x, ev.clientY-drag.y)<5) return;
        drag.active=true;
        this.host.pause?.();
        tree.setPointerCapture(ev.pointerId);
        if (!this.chosen.has(drag.id)) this.chosen=new Set([drag.id]);
        this.sync();
      }
      const hit=document.elementFromPoint(ev.clientX,ev.clientY);
      const folder=hit?.closest("[data-branch]");
      const root=hit===tree || hit?.classList.contains("canvas-empty");
      tree.querySelector(".drop-target")?.classList.remove("drop-target");
      tree.classList.toggle("drop-root",root);
      if (folder && tree.contains(folder)) folder.classList.add("drop-target");
      const area=tree.getBoundingClientRect();
      if (ev.clientY<area.top+14) tree.scrollTop-=8;
      if (ev.clientY>area.bottom-14) tree.scrollTop+=8;
    });
    tree.addEventListener("pointerup",ev=>{
      const drag=this.drag;
      if (!drag || drag.pointer!==ev.pointerId) return;
      this.cancelDrag();
      if (!drag.active) return;
      this.dragClick=true;
      const hit=document.elementFromPoint(ev.clientX,ev.clientY);
      if (!tree.contains(hit) || this.host.blocked()) return;
      const parent=hit?.closest("[data-branch]")?.dataset.branch;
      if (parent===undefined && hit!==tree) return;
      this.error.textContent=this.move(this.entries().filter(e=>this.chosen.has(e.id)),parent || "");
    });
    for (const event of ["pointercancel","lostpointercapture"]) tree.addEventListener(event,()=>this.cancelDrag());
  }
}

if (!customElements.get("rg-canvas-explorer")) customElements.define("rg-canvas-explorer", CanvasExplorer);
