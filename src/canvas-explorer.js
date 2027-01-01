// Shared by the Tauri workspace and the standalone file:// design preview.
// Storage, tab activation and window modality stay with the host.
class CanvasExplorer extends HTMLElement {
  setup(host) {
    this.host = host;
    const {icon} = host;
    this.innerHTML = `
      <h2><button id="canvas-root" title="최상위 폴더 · 끌어 놓아 이동" aria-label="캔버스 탐색기 최상위 폴더">${icon("canvases")}캔버스 탐색기</button>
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
        <button role="menuitem" data-tree-action="open" tabindex="-1">${icon("graph")}새 탭에서 열기<kbd>Enter</kbd></button>
        <button role="menuitem" data-tree-action="reveal" tabindex="-1">${icon("pop")}파일 탐색기에서 열기</button>
        <button role="menuitem" data-tree-action="rename" tabindex="-1">${icon("pencil")}이름 바꾸기<kbd>F2</kbd></button>
        <button role="menuitem" data-tree-action="move" tabindex="-1">${icon("folderOpen")}폴더로 이동</button>
        <button role="menuitem" data-tree-action="delete" tabindex="-1">${icon("trash")}삭제<kbd>Del</kbd></button>
      </div>
      <dialog id="canvas-move" class="canvas-dialog" aria-labelledby="canvas-move-title">
        <h2 id="canvas-move-title"></h2>
        <rg-choice><select id="canvas-destination" aria-label="이동할 폴더"></select></rg-choice>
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
    this.root = $("#canvas-root");
    this.root.onclick = () => {
      this.setCurrent(null);
      this.sync();
      this.tree.scrollTop = 0;
      this.tree.scrollLeft = 0;
    };
    this.tree.onclick = ev => this.clickRow(ev);
    this.tree.ondblclick = ev => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || this.dragClick || this.edit) return;
      const button=ev.target.closest("[data-entry]");
      if (button && !this.onArrow(button,ev.target)) this.activate(this.find(button.dataset.entry));
    };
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
    this.board=document.querySelector("#rg-board");
    this.zone=document.querySelector("#canvas-drop");
    this.ghost=document.querySelector("#canvas-ghost");
    window.addEventListener("keydown",event=>{
      if (!this.drag?.active || event.key!=="Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelDrag();
    },true);
    this.installDrag();
    this.bind();
  }

  bind(data, readOnly = false) {
    this.dismissMenu();
    this.cancelDrag();
    this.dragClick = false;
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
    this.host.edited?.();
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
    const rows = parent => (children.get(parent)||[]).map(item => {
      this.visibleRows.push(item.id);
      const label = escape(item.name);
      const attrs = `data-entry="${item.id}"`;
      if (!this.isFolder(item)) {
        return `<div class="rg-lib-row tree-node"><button class="rg-lib-item" ${attrs} data-canvas="${item.id}" data-folder="${parent}"
          title="${label} · 더블클릭 또는 Enter로 열기">${icon("graph")}<span>${label}</span></button></div>`;
      }
      const count = children.get(item.id)?.length || 0;
      return `<section class="rg-group tree-node"><h3><button class="rg-folder" ${attrs} data-branch="${item.id}"
        aria-expanded="${!item.collapsed}" title="${label}">${icon("right")}${icon("folderOpen")}<span>${label}</span><b class="rg-qty">${count}</b></button></h3>
        <div class="rg-entries" ${item.collapsed?"hidden":""}>${item.collapsed?"":rows(item.id)}</div></section>`;
    }).join("");
    this.tree.innerHTML = rows("") || '<p class="canvas-empty">저장한 캔버스가 없습니다.</p>';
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
    this.current=null;
    this.chosen.clear();
    this.anchor = null;
    this.sync();
  }
  onArrow(button, target) {
    return button.hasAttribute("data-branch") && button.firstElementChild?.contains(target);
  }
  activate(item) {
    if (!item || this.host.blocked()) return;
    if (!this.isFolder(item)) return this.host.open(item);
    this.setCurrent(item);
    item.collapsed = !item.collapsed;
    this.render(item.id);
    this.row(item.id)?.focus({preventScroll:true});
    if (!this.readOnly) this.host.changed();
  }
  clickRow(ev) {
    if (this.dragClick) { this.dragClick = false; if (ev.detail) return; }
    if (this.host.blocked() || this.edit || ev.target.closest("input")) return;
    this.host.pause?.();
    const button = ev.target.closest("[data-entry]");
    if (!button) { this.folder = ""; this.clear(); return; }
    const item = this.find(button.dataset.entry);
    if (!item) return;
    if (this.onArrow(button,ev.target)) return this.activate(item);
    if (!this.readOnly && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) return this.pick(item,ev);
    // One click establishes a range anchor. Opening a tab takes an explicit
    // double-click or Enter, so a plain click can begin a multi-selection.
    this.setCurrent(item);
    this.chosen.add(item.id);
    this.sync();
  }
  pick(item, ev) {
    const id = item.id;
    this.current = null;
    if (ev.shiftKey) {
      if (!this.visibleRows.includes(this.anchor)) this.anchor = id;
      const a=this.visibleRows.indexOf(this.anchor), b=this.visibleRows.indexOf(id);
      if (!ev.ctrlKey && !ev.metaKey) this.chosen.clear();
      // Only a range explicitly anchored at two folders can select subtrees.
      const folders = !!(this.isFolder(item) && this.isFolder(this.find(this.anchor)));
      for (const key of this.visibleRows.slice(Math.min(a,b),Math.max(a,b)+1)) {
        if (!!this.isFolder(this.find(key))===folders) this.chosen.add(key);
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
      if (this.drag) this.cancelDrag();
      else if (this.chosen.size) this.clear(); else this.host.close();
    } else if (this.drag) return;
    else if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      this.context(ev.target);
    } else if (entry && ev.key==="Enter") {
      if (!ev.repeat) this.activate(entry);
    } else if (entry && ["ArrowLeft","ArrowRight"].includes(ev.key)) {
      const right=ev.key==="ArrowRight";
      if (this.isFolder(entry) && entry.collapsed===right) this.activate(entry);
      else if (!right && entry.parent) this.row(entry.parent)?.focus();
      else if (right && this.isFolder(entry)) button.closest("section")?.querySelector(".rg-entries [data-entry]")?.focus();
    } else if (["ArrowDown","ArrowUp","Home","End"].includes(ev.key) && this.visibleRows.length) {
      const i=this.visibleRows.indexOf(entry?.id);
      const last=this.visibleRows.length-1;
      const index=ev.key==="Home"?0:ev.key==="End"?last:Math.min(last,Math.max(0,i+(ev.key==="ArrowUp"?-1:1)));
      const next=this.find(this.visibleRows[index]);
      this.row(next.id).focus();
      if (ev.shiftKey && !this.readOnly) { this.anchor ??= entry?.id; this.pick(next,ev); }
      else if (!ctrl) { this.setCurrent(next); this.chosen.add(next.id); this.sync(); }
    } else if (this.readOnly) return;
    else if (ctrl && ev.key.toLowerCase()==="a") {
      this.current=null;
      this.chosen = new Set(this.visibleRows.filter(id=>!this.isFolder(this.find(id))));
      this.sync();
    } else if (entry && ev.key===" ") this.pick(entry,ev);
    else if (ev.key==="Delete" && (entry || this.chosen.size)) this.action("delete",entry);
    else if (entry && ev.key==="F2" && this.chosen.size<2) this.action("rename",entry);
    else return;
    ev.stopPropagation();
    ev.preventDefault();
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

  actions() { return Array.from(this.menu.querySelectorAll("button:not([hidden])")); }
  dismissMenu(restore = false) {
    this.menu.hidden = true;
    const button = this.menuTarget;
    this.menuTarget = this.menuEntry = null;
    button?.classList.remove("menu-target");
    if (restore) button?.focus({preventScroll:true});
  }
  context(target,x,y) {
    if (this.readOnly || this.edit || this.host.blocked() || this.drag?.active) return;
    this.host.pause?.();
    this.dismissMenu();
    const button = target.closest("[data-entry]");
    const entry = this.find(button?.dataset.entry);
    if (!this.chosen.has(entry?.id)) {
      this.setCurrent(entry);
      if (entry) this.chosen.add(entry.id);
      this.sync();
    }
    this.menuEntry = entry;
    this.menuTarget = button || this.tree;
    this.menuScroll = this.tree.scrollTop;
    button?.classList.add("menu-target");
    for (const b of this.menu.querySelectorAll("button")) {
      const mode = b.dataset.treeAction;
      const multi=this.chosen.size>1;
      if (mode==="reveal") b.hidden = multi || !this.host.reveal;
      else if (mode==="open") {
        const batch=multi || this.isFolder(entry);
        b.hidden=!entry || (batch && !this.canvases(this.selection()).length);
        b.innerHTML=this.host.icon("graph")+(batch ? "캔버스 모두 열기" : "새 탭에서 열기<kbd>Enter</kbd>");
      }
      else if (mode==="new" || mode==="folder") b.hidden = multi;
      else b.hidden = !entry || (mode==="rename" && multi);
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
  async action(action, entry) {
    if (this.host.blocked() || this.readOnly) return;
    this.host.pause?.();
    this.error.textContent = "";
    const parent=this.isFolder(entry)?entry.id:entry?.parent || "";
    if (action==="reveal") {
      const model=this.model;
      try { await this.host.reveal(entry); }
      catch (error) { if (this.model===model) this.error.textContent=String(error.message || error); }
    } else if (action==="open") {
      if (this.isFolder(entry) || this.chosen.size>1) {
        this.host.openBatch(this.canvases(this.selection()),"캔버스 모두 열기");
      } else this.activate(entry);
    } else if (action==="new") {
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
      this.host.edited?.();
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
  checkMove(items,parent) {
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
    return "";
  }
  move(items,parent,placement=null) {
    const error=this.checkMove(items,parent);
    if (error) return error;
    const picked=new Set(items.map(item=>item.id));
    const roots=items.filter(item=>!this.ancestors(item.parent).some(f=>picked.has(f.id)));
    if (!placement) {
      if (roots.every(item=>item.parent===parent)) return "";
      const position=new Map(this.visibleRows.map((id,i)=>[id,i]));
      roots.sort((a,b)=>position.get(a.id)-position.get(b.id));
    }
    return this.history.record(placement?.kind || "이동",roots,()=>{
      if (placement) Object.assign(this.model,placement.order);
      else {
        // Direct folder drops and the Move dialog append the same block,
        // regardless of the order in which the user created or picked it.
        const moving=new Set(roots);
        for (const key of ["items","folders"]) {
          const group=roots.filter(item=>this.isFolder(item)===(key==="folders"));
          if (!group.length) continue;
          const tail=this.model[key].filter(item=>item.parent===parent || moving.has(item)).slice(-group.length);
          if (group.some((item,index)=>item!==tail[index]))
            this.model[key]=this.model[key].filter(item=>!moving.has(item)).concat(group);
        }
      }
      for (const item of roots) item.parent=parent;
      this.expand(parent);
      this.folder=parent;
      this.chosen=new Set(roots.map(f=>f.id));
      this.anchor=roots[0].id;
      this.render(this.anchor);
      this.host.changed();
      if (placement) this.host.positioned?.(placement.kind,placement.hint,parent);
      return "";
    });
  }
  remove(items) {
    if (this.readOnly || !items.length || items.some(item=>this.find(item.id)!==item)) return;
    return this.history.record("삭제",items,()=>this.detach(items));
  }
  // Rolling back uncommitted close copies must never create an undo entry.
  detach(items) {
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
      button.title=entry.name+(this.isFolder(entry)?"":" · 더블클릭 또는 Enter로 열기");
      field.replaceWith(button);
      if (changed) {
        this.host.edited?.();
        this.host.changed();
      }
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
  cancelDrag(commit=false) {
    const drag=this.drag;
    if (!drag) return;
    this.drag=null;
    drag.listeners.abort();
    if (drag.frame) cancelAnimationFrame(drag.frame);
    if (this.tree.hasPointerCapture?.(drag.pointer)) this.tree.releasePointerCapture(drag.pointer);
    drag.box?.remove();
    this.hidePreview();
    this.querySelector(".drop-target")?.classList.remove("drop-target");
    this.tree.classList.remove("drop-root");
    if (!drag.active) return;
    this.dragClick=true;
    if (!commit) {
      this.chosen=drag.original;
      this.current=drag.current;
      this.anchor=drag.anchor;
      this.sync();
    }
  }
  viewport() {
    const tree=this.tree, rect=tree.getBoundingClientRect();
    const left=rect.left+tree.clientLeft, top=rect.top+tree.clientTop;
    return {left,top,right:left+tree.clientWidth,bottom:top+tree.clientHeight};
  }
  marquee(drag, bounds) {
    const tree=this.tree;
    const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
    const x=clamp(drag.x,bounds.left,bounds.right)-bounds.left+tree.scrollLeft;
    const y=clamp(drag.y,bounds.top,bounds.bottom)-bounds.top+tree.scrollTop;
    const top=Math.min(y,drag.y0), bottom=Math.max(y,drag.y0);
    const left=Math.min(x,drag.x0), right=Math.max(x,drag.x0);
    const chosen=new Set(drag.add ? drag.original : []);
    const hits=drag.rows.filter(row=>row.bottom>top && row.top<bottom && row.right>left && row.left<right);
    for (const row of hits) chosen.add(row.id);
    this.chosen=chosen;
    this.anchor=(drag.y0<=y ? hits[0] : hits.at(-1))?.id ?? (drag.add ? drag.anchor : null);
    this.sync();
    const x0=clamp(drag.x0,tree.scrollLeft,tree.scrollLeft+tree.clientWidth);
    const y0=clamp(drag.y0,tree.scrollTop,tree.scrollTop+tree.clientHeight);
    Object.assign(drag.box.style,{
      left:Math.min(x,x0)+"px",top:Math.min(y,y0)+"px",
      width:Math.abs(x-x0)+"px",height:Math.abs(y-y0)+"px",
    });
  }
  folderTarget(x,y) {
    const hit=document.elementFromPoint(x,y);
    if (this.root.contains(hit)) return this.root;
    if (!this.tree.contains(hit)) return null;
    if (hit===this.tree || hit.closest(".canvas-empty")) return this.tree;
    return hit.closest("[data-branch]");
  }
  rowAt(x,y) {
    const hit=document.elementFromPoint(x,y);
    if (!this.tree.contains(hit) || hit===this.tree) return null;
    // Include the connectors and indented space to the left of the label.
    return hit.closest("[data-entry]") ||
      document.elementFromPoint(this.viewport().right-4,y)?.closest("#tree [data-entry]");
  }

  dropTarget(x,y) {
    return this.folderTarget(x,y) || this.rowAt(x,y)?.closest("[data-branch]");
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
    return this.move(plan.roots,plan.parent,plan);
  }
  overBoard(x,y) {
    const hit=document.elementFromPoint(x,y);
    return this.board.contains(hit) && !hit.closest("#sheet-path,.rg-zoom,.rg-align");
  }

  paintDrag(drag) {
    const bounds=this.viewport(), tree=this.tree;
    if (drag.id) {
      drag.items ??= this.selection();
      const {target,side}=this.spot(drag.items,drag.x,drag.y);
      this.querySelector(".drop-target")?.classList.remove("drop-target");
      tree.classList.toggle("drop-root",target===tree);
      if (!side && target && target!==this.board && target!==tree) target.classList.add("drop-target");
      this.preview(drag.items,target,drag.x,drag.y,null,side);
    } else this.marquee(drag,bounds);
    // Continue scrolling even while the pointer pauses at a viewport edge.
    const speed=drag.y<bounds.top+10 ? -7 : drag.y>bounds.bottom-10 ? 7 : 0;
    if (!drag.frame && speed && (!drag.id || drag.y>=bounds.top)) {
      drag.frame=requestAnimationFrame(()=>{
        drag.frame=0;
        if (this.drag!==drag) return;
        const before=tree.scrollTop;
        tree.scrollTop+=speed;
        if (tree.scrollTop!==before) this.paintDrag(drag);
      });
    }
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
      const page=items.length===1 && items[0].view;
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

  installDrag() {
    const tree=this.tree;
    tree.addEventListener("pointerdown",ev=>{
      this.cancelDrag();
      this.dragClick=false;
      if (ev.button || ev.isPrimary===false || this.readOnly || this.host.blocked() ||
          ev.target.closest("input,.name-row")) return;
      const area=this.viewport();
      if (ev.clientX>=area.right || ev.clientY>=area.bottom) return; // scrollbar
      const button=ev.target.closest("[data-entry]");
      if (button && this.onArrow(button,ev.target)) return;
      this.edit?.blur();
      this.error.textContent="";
      const id=button?.dataset.entry;
      const add=ev.ctrlKey || ev.metaKey || ev.shiftKey;
      // Names/icons move a row. Unused row space starts a selection box,
      // except on selected rows, which move as a group.
      const move=id && !add && (this.chosen.has(id) || ev.target.closest("svg,span") ||
        ev.clientX<=button.querySelector("span").getBoundingClientRect().right+4);
      const drag=this.drag={
        id:move?id:null,pointer:ev.pointerId,startX:ev.clientX,startY:ev.clientY,
        x0:ev.clientX-area.left+tree.scrollLeft,y0:ev.clientY-area.top+tree.scrollTop,
        original:new Set(this.chosen),anchor:this.anchor,current:this.current,
        add,listeners:new AbortController(),
      };
      const options={signal:drag.listeners.signal};
      const cancel=()=>this.cancelDrag();
      window.addEventListener("pointercancel",cancel,options);
      tree.addEventListener("lostpointercapture",cancel,options);
      window.addEventListener("pointermove",e=>{
        if (e.pointerId!==drag.pointer || !(e.buttons & 1)) return;
        if (!drag.active) {
          if (Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5) return;
          drag.active=true;
          this.host.pause?.();
          tree.setPointerCapture(drag.pointer);
          this.current=null;
          if (drag.id) {
            if (!this.chosen.has(drag.id)) this.chosen=new Set([drag.id]);
            this.sync();
          } else {
            drag.rows=Array.from(tree.querySelectorAll("[data-entry]"),el=>{
              const r=el.getBoundingClientRect(), dy=tree.scrollTop-area.top, dx=tree.scrollLeft-area.left;
              return {id:el.dataset.entry, top:r.top+dy, bottom:r.bottom+dy, left:r.left+dx, right:r.right+dx};
            });
            drag.box=document.createElement("div");
            drag.box.className="canvas-marquee";
            drag.box.setAttribute("aria-hidden","true");
            tree.append(drag.box);
          }
        }
        drag.x=e.clientX;drag.y=e.clientY;
        this.paintDrag(drag);
      },options);
      window.addEventListener("pointerup",e=>{
        if (e.pointerId!==drag.pointer) return;
        if (!drag.active || this.host.blocked()) return cancel();
        if (!drag.id) {
          drag.x=e.clientX;drag.y=e.clientY;
          this.marquee(drag,this.viewport());
          this.cancelDrag(true);
          tree.focus({preventScroll:true});
          return;
        }
        const {items}=drag;
        const {target,side}=this.spot(items,e.clientX,e.clientY);
        if (!target) return cancel();
        e.preventDefault();
        if (target===this.board) {
          const records=this.canvases(items);
          this.cancelDrag(records.length>0);
          if (records.length) this.host.openBatch(records);
        } else if (side) {
          const plan=this.insertion(items,this.gap(target,side));
          this.cancelDrag(!!plan && !plan.error);
          if (plan) this.error.textContent=plan.error || this.insert(plan);
        } else {
          const parent=target.dataset.branch || "";
          if (items.every(item=>item.parent===parent)) return cancel();
          this.cancelDrag(true);
          this.error.textContent=this.move(items,parent);
        }
      },options);
    });
  }
}

if (!customElements.get("rg-canvas-explorer")) customElements.define("rg-canvas-explorer", CanvasExplorer);
