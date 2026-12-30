// Reader-only context menu. Opening it does not move a bookmark or follow a link.
(() => {
  const menu = $("#reader-menu");
  let context;
  const open = () => menu.matches(":popover-open");
  const option = (action, text, enabled = true, key = "") =>
    `<button role="menuitem" tabindex="-1" data-menu="${action}" ${enabled ? "" : "disabled"}>${text}${key ? `<kbd>${key}</kbd>` : ""}</button>`;

  function dismiss(restoreFocus = false) {
    if (!open()) return;
    const target = context.focus;
    menu.hidePopover();
    context = null;
    if (restoreFocus && target?.isConnected) target.focus({preventScroll:true});
  }
  function show(ev, ctx, label, contents) {
    ev.preventDefault();
    context = ctx;
    menu.setAttribute("aria-label",label);
    menu.innerHTML = contents;
    menu.showPopover();
    const box = ctx.frame.getBoundingClientRect();
    const clamp = (value, low, high) => Math.max(4,Math.max(low,Math.min(value,high-4)));
    const x = clamp(ev.clientX, box.left, Math.min(box.right,innerWidth) - menu.offsetWidth);
    const top = ctx.link ? ctx.link.getBoundingClientRect().bottom + 2 : ev.clientY;
    const y = clamp(top, Math.max(4,box.top), Math.min(box.bottom,innerHeight) - menu.offsetHeight);
    menu.style.left = x + "px";
    menu.style.top = y + "px";
    ($("button:enabled",menu) || menu).focus({preventScroll:true});
  }
  function selectionText(box) {
    const selection = getSelection();
    return selection.rangeCount && box.contains(selection.getRangeAt(0).commonAncestorContainer)
      ? selection.toString() : "";
  }

  stage.addEventListener("contextmenu",ev => {
    dismiss();
    const frame = ev.target.closest(".reader");
    if (!frame) return;
    const link = ev.target.closest("[data-go]");
    const body = ev.target.closest(".markdown");
    if (!link && !body) return;
    selectFrame(frame);
    const w = current(), page = w.page;
    const editor = editors.get($(".md",frame));
    const ctx = {w,frame,page,focus:link || editor?.contentDOM || $(".reading",frame)};
    if (link) {
      show(ev, {...ctx,link},docs[link.dataset.go].name,
        option("open","열기") + option("new","새 창에서 열기"));
      return;
    }
    const block = ev.target.closest("p,li,td,th,h1,h2,h3,h4,h5,h6,pre,.cm-line");
    let copy = selectionText(body) || block?.textContent;
    let range;
    if (editor) {
      const at = editor.posAtCoords({x:ev.clientX,y:ev.clientY});
      const {from,to} = editor.state.selection.main;
      if (at != null && at >= from && at <= to && from !== to) {
        range = [from,to];
        copy = editor.state.doc.sliceString(from,to);
      } else if (at != null) range = [at,at];
    }
    show(ev,{...ctx,copy,editor,range,doc:editor?.state.doc},"세부 문서 본문",
      option("copy","복사",!!copy,"Ctrl+C") + option("paste","붙여넣기",!!range,"Ctrl+V"));
  });

  async function execute(action) {
    const ctx = context;
    if (!ctx) return;
    dismiss(true);
    const {w,page,frame,link,copy,editor,range} = ctx;
    const valid = () => frame.isConnected && current() === w && w.page === page;
    if (!valid()) return;
    if (link) {
      capture();
      activateLink(w,link,action === "new");
    } else if (action === "copy") {
      try {
        await navigator.clipboard.writeText(copy);
        if (valid()) tell("텍스트를 복사했습니다.");
      } catch {
        tell("복사할 글을 선택한 뒤 Ctrl+C를 누르세요.");
      }
    } else if (action === "paste" && editor && range) {
      try {
        const text = await navigator.clipboard.readText();
        if (!valid() || editor.state.doc !== ctx.doc) return;
        if (!text) { tell("붙여넣을 텍스트가 없습니다."); return; }
        replaceLiveText(editor,...range,text);
      } catch {
        if (!valid() || editor.state.doc !== ctx.doc) return;
        editor.dispatch({selection:{anchor:range[0],head:range[1]}});
        editor.focus();
        tell("클립보드 접근이 제한됩니다. Ctrl+V로 붙여넣으세요.");
      }
    }
  }
  menu.addEventListener("click",ev => {
    const button = ev.target.closest("button:enabled");
    if (button) void execute(button.dataset.menu);
  });
  menu.addEventListener("contextmenu",ev=>ev.preventDefault());
  menu.addEventListener("keydown",ev => {
    if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && ["KeyC","KeyV"].includes(ev.code)) {
      ev.preventDefault();
      const action = ev.code === "KeyC" ? "copy" : "paste";
      if ($(`[data-menu="${action}"]:enabled`,menu)) void execute(action);
      return;
    }
    if (ev.key === "Escape" || ev.key === "Tab") {
      ev.preventDefault();
      dismiss(true);
      return;
    }
    if (!["ArrowDown","ArrowUp","Home","End"].includes(ev.key)) return;
    ev.preventDefault();
    const items = $$("button:enabled",menu);
    const i = items.indexOf(document.activeElement);
    const offset = ev.key === "ArrowDown" ? 1 : -1;
    const next = ev.key === "Home" ? items[0] : ev.key === "End" ? items.at(-1)
      : items[(i + offset + items.length) % items.length];
    next?.focus();
  });
  document.addEventListener("pointerdown",ev => { if (!menu.contains(ev.target)) dismiss(); },true);
  $("#settings-sheet").addEventListener("focusin",()=>dismiss());
  document.addEventListener("scroll",ev => { if (!menu.contains(ev.target)) dismiss(); },true);
  window.addEventListener("blur",()=>dismiss());
  window.addEventListener("resize",()=>dismiss());
})();
