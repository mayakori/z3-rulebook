import { $, e, ic, shortcuts } from "./common.js";
import { invoke } from "./project.js";

// Both navigation surfaces use the normal command dispatcher and input guards.
export function bindTravel(prefix, canMove, move) {
  for (const dir of ["back", "forward"]) {
    const button = $("#" + prefix + "-" + dir);
    const id = "navigation." + dir;
    shortcuts.commands.register({
      id,
      title: dir === "back" ? "뒤로 가기" : "앞으로 가기",
      enabled: (ctx) => ctx.dataFolderOpen && !ctx.dialogOpen && !ctx.menuOpen && canMove(dir),
      run: () => move(dir),
    });
    button.onclick = () => void shortcuts.commands.run(id);
  }
  function side(ev) {
    if (![3, 4].includes(ev.button)) return;
    const handle = ev.type === "mousedown" && !shortcuts.widgetBlocked(ev);
    ev.preventDefault();
    if (handle) void shortcuts.commands.run(ev.button === 3 ? "navigation.back" : "navigation.forward");
  }
  for (const event of ["mousedown", "mouseup", "auxclick"]) window.addEventListener(event, side);
}

// Only a sheet's graph belongs to a named canvas. The shared library and
// per-tab visit stacks stay in their own domains.
function canvasView(view) {
  const {library, navigation, ...rest} = view;
  return structuredClone({...rest, folded:[]});
}
function comparable(view) {
  const copy = canvasView(view);
  // A fit recalculated for another window size is not an edit.
  if (copy.board.fitted) delete copy.board.camera;
  return JSON.stringify(copy, (_,value) => value && typeof value==="object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
}

export function installSheets({ get, show, save, capture, blocked, showContentDialog, closeIssues, closeTab, discardPages }) {
  let tabs = [], active;
  const path = $("#sheet-path"),
    bar = $("#sheet-tabs"),
    explorer = $("#explorer"),
    toggle = $("#explore"),
    confirm = $("#unsaved");
  const page = () => active?.current;
  const title = (p) => (p.center ? get().index?.byId.get(p.center)?.name || "삭제됨" : "노드 뷰");
  const tabFor = (current,canvas=null) => ({ current, back: [], forward: [], canvas });
  function chain(p) {
    const parts = [];
    for (; p; p = p.parent) parts.push(p);
    return parts.reverse();
  }
  function paint() {
    if (!active) return;
    explorer.nameDrafts(tabs);
    path.innerHTML = chain(page())
      .map(
        (p, i) =>
          `<button data-sheet-index="${i}" title="${e(title(p))}" ${p === page() ? 'aria-current="page"' : ""}>${ic(p.center?"cube":"graph")}${e(title(p))}</button>`,
      )
      .join(ic("right"));
    path.scrollLeft = path.scrollWidth;
    bar.innerHTML = tabs
      .map((t,i) => {
        const name = e(t.canvas?.name || t.draftName);
        return `<div class="canvas-tab" role="presentation">
          <button data-work-tab="${i}" role="tab" aria-selected="${t === active}" title="${name}"><span>${name}</span></button>
          <button data-close-tab="${i}" aria-label="${name} 탭 닫기" title="탭 닫기" ${tabs.length===1?"disabled":""}>${ic("close")}</button>
        </div>`;
      })
      .join("");
    $("#save").disabled = explorer.readOnly;
    bar.querySelector("[aria-selected=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    for (const dir of ["back", "forward"]) {
      const b = $("#visit-" + dir),
        target = active[dir].at(-1);
      b.disabled = !target;
      b.title = (dir === "back" ? "뒤로 가기" : "앞으로 가기") + (target ? " · " + title(target) : "");
    }
  }
  function go(target, dir = "new") {
    if (!target || target === page() || blocked()) return;
    save();
    if (dir === "new") {
      if (active.forward.length) {
        const reachable = new Set();
        for (let p of [target, page(), ...active.back]) {
          for (; p && !reachable.has(p); p=p.parent) reachable.add(p);
        }
        const abandoned = new Set();
        for (let p of active.forward) {
          for (; p && !reachable.has(p) && !abandoned.has(p); p=p.parent) abandoned.add(p);
        }
        discardPages?.(abandoned);
      }
      active.forward.length = 0;
    }
    else active[dir].pop();
    active[dir === "back" ? "forward" : "back"].push(page());
    active.current = target;
    show(target);
    paint();
  }
  function select(tab) {
    if (!tab || tab === active || blocked()) return;
    save();
    active = tab;
    show(page());
    paint();
  }
  function setExplorer(open) {
    const restore = explorer.contains(document.activeElement);
    if (open) {
      if (explorer.hidden) capture();
      closeIssues();
    }
    explorer.hidden = !open;
    $(".rg-verification").hidden = open;
    $("#rg-inspect-body").hidden = open;
    toggle.setAttribute("aria-expanded",String(open));
    $("#rg-inspect").setAttribute("aria-label",open ? "캔버스 탐색기" : "설명 패널");
    if (open) explorer.render(explorer.current);
    else {
      explorer.cancelDrag();
      explorer.dismissMenu();
      explorer.clear();
      if (restore) toggle.focus({preventScroll:true});
    }
  }
  function newTab(item) {
    if (blocked()) return;
    save();
    const view = item && {...structuredClone(item.view),folded:page().view?.folded || []};
    active = tabFor({center:null,view,canvasId:item?.id},item);
    tabs.push(active);
    setExplorer(false);
    show(page());
    paint();
  }
  function changed(removed) {
    for (const t of tabs) {
      if (removed?.has(t.canvas?.id)) t.canvas = null;
      // A manual fold ends the automatic reveal, even if the user later
      // reopens the folder while deciding whether to discard the copy.
      for (const id of t.autoExpanded || []) {
        if (explorer.find(id)?.collapsed !== false) t.autoExpanded.delete(id);
      }
    }
    get().writer?.edit("canvases",structuredClone(explorer.model));
    paint();
    save();
  }
  explorer.setup({
    icon:ic, escape:e, blocked, dialog:showContentDialog, changed,
    open:newTab, close:()=>setExplorer(false),
    async reveal(entry) {
      const {writer,project}=get();
      if (!writer) throw Error("캔버스 저장소를 사용할 수 없습니다.");
      await writer.flush();
      if (get().writer!==writer || get().project!==project || blocked()) return;
      if (writer.failed("canvases")) throw Error("캔버스를 저장한 뒤 다시 시도하세요.");
      if (entry && explorer.find(entry.id)!==entry) return;
      await invoke("open_canvas_folder",{project,entry:entry?.id ?? null});
    },
    create() {
      newTab();
      saveAs(active,explorer.folder);
    },
  });
  function saveAs(target, parent) {
    if (explorer.readOnly || !get().writer) return;
    capture();
    const record = explorer.add(canvasView(target.current.view), target.canvas?.name || target.draftName,
      parent, target.draftName);
    target.current.canvasId = record.id;
    target.canvas = record;
    changed();
    setExplorer(true);
    explorer.rename(record);
  }
  toggle.onclick = () => { if (!blocked()) setExplorer(explorer.hidden); };
  $("#save").onclick = () => {
    if (!blocked()) saveAs(active,explorer.folder);
  };
  function source(sheet) {
    const record = explorer.find(sheet.canvasId);
    return record?.view ? record : null;
  }
  // Closing a tab releases every live sheet in its navigation graph. A saved
  // child must not hide an unsaved parent, or a branch reached via Back.
  function unsaved(target) {
    const seen = new Set();
    const out = [];
    for (const start of [target.current,...target.back,...target.forward]) {
      for (let sheet=start; sheet && !seen.has(sheet); sheet=sheet.parent) {
        seen.add(sheet);
        const record=source(sheet);
        if (record ? comparable(sheet.view)!==comparable(record.view) :
          sheet===target.current || sheet.view.placed.length || sheet.view.hidden.length || !sheet.view.board.fitted)
          out.push(sheet);
      }
    }
    return out;
  }
  function savePending(target) {
    if (explorer.readOnly || !get().writer) return;
    capture();
    const added=[];
    for (const sheet of unsaved(target)) {
      const old=source(sheet);
      const parent=old?.parent ?? target.canvas?.parent ?? explorer.folder;
      for (const folder of explorer.ancestors(parent)) {
        if (folder.collapsed) (target.autoExpanded ??= new Set()).add(folder.id);
      }
      const draft=sheet===target.current ? target.draftName : null;
      const record=explorer.add(canvasView(sheet.view),old?.name || draft || "새 캔버스",parent,draft);
      sheet.canvasId=record.id;
      if (sheet===target.current) target.canvas=record;
      added.push(record);
    }
    if (!added.length) return;
    target.closingCopies = [...(target.closingCopies || []), ...added];
    explorer.setCurrent(added[0]);
    changed();
    setExplorer(true);
    explorer.rename(added[0]);
  }
  function removeTab(target,focus) {
    const i=tabs.indexOf(target);
    if (i<0 || tabs.length<2) return;
    closeTab?.(target.current);
    tabs.splice(i,1);
    if (target===active) {
      active=tabs[Math.min(i,tabs.length-1)];
      show(page());
    } else save();
    paint();
    if (focus) bar.querySelector("[aria-selected=true]")?.focus({preventScroll:true});
  }
  let pendingClose;
  function saveFailed() {
    const writer=get().writer;
    return writer?.failed("canvases") || writer?.failed("workspace");
  }
  async function finishClose(target,focus) {
    if (target.closing) return;
    target.closing=true;
    const writer=get().writer;
    const ok=!writer || await writer.flush();
    target.closing=false;
    if ((!ok && saveFailed()) || !tabs.includes(target) || writer!==get().writer) return;
    target.closingCopies = null;
    target.autoExpanded = null;
    capture();
    if (!unsaved(target).length) removeTab(target,focus);
  }
  function requestClose(target,focus=false) {
    if (!target || blocked() || target.closing || tabs.length<2) return;
    explorer.edit?.blur();
    capture();
    const pending=unsaved(target);
    if (!pending.length && !saveFailed()) return void finishClose(target,focus);
    pendingClose={target,focus};
    $("#unsaved-title").textContent=!pending.length ? "저장을 다시 시도할까요?" :
      pending.length>1 || pending[0]!==target.current
      ? "이 탭에 남은 미저장 시트를 각각 저장할까요?"
      : "‘"+(target.canvas?.name || target.draftName)+"’의 변경 사항을 저장할까요?";
    confirm.querySelector('[data-answer="save"]').disabled=explorer.readOnly;
    showContentDialog(confirm);
  }
  confirm.onclick = ev => {
    const answer=ev.target.closest("[data-answer]")?.dataset.answer;
    if (!answer || !pendingClose) return;
    const {target,focus}=pendingClose;
    pendingClose=null;
    confirm.close();
    if (answer==="cancel" || !tabs.includes(target)) return;
    if (answer==="discard") {
      const writer=get().writer;
      const copies=[], keptParents=new Set();
      for (const item of target.closingCopies || []) {
        if (explorer.find(item.id)!==item) continue;
        if (writer?.hasCanvas(item.id)) {
          // A later write can fail after this copy was already accepted.
          for (const folder of explorer.ancestors(item.parent)) keptParents.add(folder.id);
        } else copies.push(item);
      }
      // Restore only automatic openings *before* queuing the rollback. The
      // writer then compares exact lists, including any later user toggles.
      let restored = false;
      if (writer?.failed("canvases") && target.autoExpanded) {
        for (const id of target.autoExpanded) {
          if (keptParents.has(id)) continue;
          const folder = explorer.find(id);
          if (folder && !folder.collapsed) {
            folder.collapsed = true;
            restored = true;
          }
        }
      }
      if (copies.length || restored) explorer.remove(copies);
      removeTab(target,focus);
      // Discard is explicit permission to reconcile the provisional copies.
      // Flush the remaining list before releasing the queued workspace.
      if (target.closingCopies?.length && saveFailed())
        void writer.retryAfterDiscard();
      return;
    }
    // Wait until the caption-aware dialog releases the workspace before
    // focusing the inline editor. A failed write must keep the source tab.
    queueMicrotask(() => {
      if (blocked() || !tabs.includes(target)) return;
      savePending(target);
      if (saveFailed()) void get().writer.retry();
      void finishClose(target,false);
    });
  };
  confirm.onclose=()=>{ if (!confirm.open) pendingClose=null; };
  bar.addEventListener("mousedown",ev=>{ if (ev.button===1) ev.preventDefault(); });
  bar.addEventListener("auxclick",ev=>{
    if (ev.button!==1) return;
    ev.preventDefault();
    const b=ev.target.closest(".canvas-tab")?.querySelector("[data-work-tab]");
    if (b) requestClose(tabs[+b.dataset.workTab]);
  });
  for (const type of ["pointerdown","dblclick"]) path.addEventListener(type,ev=>ev.stopPropagation());
  for (const el of [path,bar]) el.addEventListener("wheel",ev=>{
    if (el.scrollWidth<=el.clientWidth) return;
    ev.preventDefault();
    ev.stopPropagation();
    el.scrollLeft+=ev.deltaX || ev.deltaY;
  },{passive:false});
  bindTravel(
    "visit",
    (dir) => !!active?.[dir].length && !blocked(),
    (dir) => go(active[dir].at(-1), dir),
  );
  path.onclick = (ev) => {
    ev.stopPropagation();
    const b = ev.target.closest("[data-sheet-index]");
    if (b) go(chain(page())[+b.dataset.sheetIndex]);
  };
  bar.onclick = (ev) => {
    const close=ev.target.closest("[data-close-tab]");
    if (close) return requestClose(tabs[+close.dataset.closeTab],ev.detail===0);
    const b = ev.target.closest("[data-work-tab]");
    if (b) select(tabs[+b.dataset.workTab]);
  };
  window.addEventListener("keydown", (ev) => {
    if (!ev.defaultPrevented && !ev.isComposing && ev.key==="Escape" && !explorer.hidden && !blocked()) {
      if (explorer.chosen.size) explorer.clear(); else setExplorer(false);
      ev.preventDefault();
      return;
    }
    if (ev.defaultPrevented || !active || !ev.ctrlKey || ev.altKey || ev.key !== "Tab" || blocked())
      return;
    ev.preventDefault();
    select(tabs[(tabs.indexOf(active) + (ev.shiftKey ? -1 : 1) + tabs.length) % tabs.length]);
  });
  const pending = new Map();
  function opener(onReader) {
    const tab = active,
      origin = page(),
      target = document.activeElement;
    return (label) => {
      if (!label || !tabs.includes(tab)) return;
      const row = target?.closest("[data-visit-id]");
      pending.set(label, {
        tab: new WeakRef(tab),
        origin: new WeakRef(origin),
        target: target && new WeakRef(target),
        visit: row?.dataset.visitId,
        resumeSearch: onReader?.(label),
      });
    };
  }
  window.addEventListener("rulegraph-return", (ev) => {
    const entry = pending.get(ev.detail);
    if (!entry || blocked()) return;
    const tab = entry.tab.deref();
    if (!tabs.includes(tab)) return;
    select(tab);
    if (entry.origin.deref() !== page()) return;
    if (entry.resumeSearch) {
      entry.resumeSearch();
      return;
    }
    if (entry.visit && !$("#recent-panel").hidden) {
      const row = Array.from($("#recent-rows").querySelectorAll("[data-visit-id]:enabled")).find(
        (button) => button.dataset.visitId === entry.visit,
      );
      (row || $("#recent-tab")).focus();
      return;
    }
    const target = entry.target?.deref();
    if (target?.isConnected) target.focus({ preventScroll: true });
  });
  window.addEventListener("rulegraph-released", (ev) => pending.delete(ev.detail));
  function bind(personal) {
    const stored=personal?.workspace;
    pendingClose=null;
    if (confirm.open) confirm.close();
    explorer.bind(personal?.canvases,!personal || !!personal.canvasesReadOnly ||
      (personal.available===false && !personal.canvasesLocal));
    setExplorer(false);
    pending.clear();
    const nav = stored?.navigation;
    tabs = nav
      ? nav.tabs.map((items,i) => {
          const current=items.reduce((parent,item)=>({...item,parent}),null);
          const record=explorer.find(nav.links?.[i]);
          if (record?.view && !items.some(item=>item.canvasId)) current.canvasId=record.id;
          return tabFor(current,record?.view ? record : null);
        })
      : [tabFor({ center: null, view: stored })];
    active = tabs[nav?.active ?? 0];
    return page().view;
  }
  function snapshot(view) {
    page().view = view;
    const links=tabs.map(t=>t.canvas?.id || null);
    const linked=links.some(Boolean);
    if (tabs.length === 1 && !page().parent && !linked && !source(page())) return view;
    return {
      ...view,
      navigation: {
        version: 1,
        ...(linked && {links}),
        active: tabs.indexOf(active),
        tabs: tabs.map(t=>chain(t.current).map(p=>({
          center:p.center,view:p.view,...(source(p) && {canvasId:p.canvasId}),
        }))),
      },
    };
  }
  return {
    bind,
    snapshot,
    paint,
    page,
    opener,
    openBlank: () => newTab(),
    dragging: () => !!explorer.drag?.active,
    hideExplorer: () => setExplorer(false),
    menuOpen: () => !explorer.menu.hidden,
    enter(id) {
      if (page() && get().index.byId.get(id)?.kind === "node") go({ center: id, parent: page() });
    },
  };
}
