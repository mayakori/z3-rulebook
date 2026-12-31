import { $, e, ic, shortcuts } from "./common.js";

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

export function installSheets({ get, show, save, blocked, closeTab, discardPages }) {
  let tabs = [],
    active,
    sequence = 0;
  const path = $("#sheet-path"),
    bar = $("#sheet-tabs");
  const page = () => active?.current;
  const title = (p) => (p.center ? get().index?.byId.get(p.center)?.name || "삭제됨" : "노드 뷰");
  const tabFor = (current) => ({ current, back: [], forward: [], sequence: ++sequence });
  function chain(p) {
    const parts = [];
    for (; p; p = p.parent) parts.push(p);
    return parts.reverse();
  }
  function paint() {
    if (!active) return;
    path.innerHTML = chain(page())
      .map(
        (p, i) =>
          `<button data-sheet-index="${i}" title="${i}단계 · ${e(title(p))}" ${p === page() ? 'aria-current="page"' : ""}>${e(title(p))}</button>`,
      )
      .join(ic("right"));
    path.scrollLeft = path.scrollWidth;
    bar.innerHTML = tabs
      .map(
        (t, i) =>
          `<button data-work-tab="${i}" role="tab" aria-selected="${t === active}" title="탭 ${t.sequence} · ${e(title(t.current))}">${t.sequence}</button>`,
      )
      .join("");
    $("#sheet-close").disabled = tabs.length === 1;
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
  bindTravel(
    "visit",
    (dir) => !!active?.[dir].length && !blocked(),
    (dir) => go(active[dir].at(-1), dir),
  );
  path.onclick = (ev) => {
    const b = ev.target.closest("[data-sheet-index]");
    if (b) go(chain(page())[+b.dataset.sheetIndex]);
  };
  bar.onclick = (ev) => {
    const b = ev.target.closest("[data-work-tab]");
    if (b) select(tabs[+b.dataset.workTab]);
  };
  $("#sheet-new").onclick = () => {
    if (blocked()) return;
    save();
    active = tabFor({ center: null });
    tabs.push(active);
    show(page());
    paint();
  };
  $("#sheet-close").onclick = () => {
    if (tabs.length < 2 || blocked()) return;
    closeTab?.(page());
    const i = tabs.indexOf(active);
    tabs.splice(i, 1);
    active = tabs[Math.min(i, tabs.length - 1)];
    show(page());
    paint();
  };
  window.addEventListener("keydown", (ev) => {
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
  function bind(stored) {
    sequence = 0;
    pending.clear();
    const nav = stored?.navigation;
    tabs = nav
      ? nav.tabs.map((items) => tabFor(items.reduce((parent, item) => ({ ...item, parent }), null)))
      : [tabFor({ center: null, view: stored })];
    active = tabs[nav?.active ?? 0];
    return page().view;
  }
  function snapshot(view) {
    page().view = view;
    if (tabs.length === 1 && !page().parent) return view;
    return {
      ...view,
      navigation: {
        version: 1,
        active: tabs.indexOf(active),
        tabs: tabs.map((t) => chain(t.current).map(({ center, view }) => ({ center, view }))),
      },
    };
  }
  return {
    bind,
    snapshot,
    paint,
    page,
    opener,
    enter(id) {
      if (page() && get().index.byId.get(id)?.kind === "node") go({ center: id, parent: page() });
    },
  };
}
