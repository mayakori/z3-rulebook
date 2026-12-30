// Inline editing and the context menu belong only to the mock explorer.
function installExplorerEditing(pause, action) {
  const explorer = document.querySelector("#explorer");
  const tree = explorer.querySelector("#tree");
  const error = explorer.querySelector("#tree-error");
  const menu = document.querySelector("#canvas-menu");
  const items = () => [...menu.querySelectorAll("button:not([hidden])")];
  let origin, target, edit;

  function closeMenu(restore = false) {
    menu.hidden = true;
    target?.classList.remove("menu-target");
    if (restore && origin?.isConnected) origin.focus({preventScroll:true});
    target = origin = null;
  }
  function showMenu(element, x, y) {
    pause();
    closeMenu();
    target = element.closest("[data-branch],[data-open]") ||
      element.closest(".rg-group")?.querySelector("[data-branch]");
    origin = target || tree;
    target?.classList.add("menu-target");
    menu.querySelector('[data-tree-action="rename"]').hidden = !target;
    menu.hidden = false;
    const rect = origin.getBoundingClientRect();
    const left = x ?? rect.left + 10;
    const top = y ?? rect.top + 20;
    menu.style.left = Math.max(4, Math.min(left, document.documentElement.clientWidth - menu.offsetWidth - 5)) + "px";
    menu.style.top = Math.max(4, Math.min(top, window.innerHeight - menu.offsetHeight - 5)) + "px";
    items()[0].focus({preventScroll:true});
  }
  explorer.addEventListener("contextmenu", event => {
    if (event.target.closest("input")) return;
    event.preventDefault();
    showMenu(event.target,event.clientX,event.clientY);
  });
  tree.addEventListener("keydown", event => {
    if (event.isComposing || event.target.closest("input")) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      showMenu(event.target);
    } else if (event.key === "F2") {
      const button = event.target.closest("[data-branch],[data-open]");
      if (!button) return;
      event.preventDefault();
      pause();
      action("rename",button);
    }
  });
  menu.addEventListener("click", event => {
    const button = event.target.closest("[data-tree-action]");
    if (!button) return;
    event.stopPropagation();
    const row = target;
    closeMenu();
    action(button.dataset.treeAction,row);
  });
  menu.addEventListener("keydown", event => {
    event.stopPropagation();
    const buttons = items();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
    } else if (["ArrowUp","ArrowDown","Home","End"].includes(event.key)) {
      event.preventDefault();
      const i = buttons.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length-1 :
        (i + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (!menu.hidden && !menu.contains(event.target)) closeMenu();
  },true);
  tree.addEventListener("scroll", () => closeMenu());
  window.addEventListener("resize", () => closeMenu());
  window.addEventListener("blur", () => closeMenu());

  function rename(button, entry, siblings, finished) {
    const original = entry.name;
    const field = document.createElement("div");
    field.className = button.className + " name-row";
    field.innerHTML = button.innerHTML;
    const input = document.createElement("input");
    input.id = "tree-name";
    input.value = original;
    input.autocomplete = "off";
    input.setAttribute("aria-label",entry.saved ? "캔버스 이름" : "폴더 이름");
    input.setAttribute("aria-describedby","tree-error");
    field.querySelector("span").replaceWith(input);
    button.replaceWith(field);

    function clearError() {
      error.textContent = "";
      input.removeAttribute("aria-invalid");
    }
    function finish(mode) {
      if (edit !== input) return;
      const name = input.value.trim();
      const message = !name ? "이름을 입력하세요." :
        siblings.some(item => item !== entry && item.name === name) ? "같은 위치에 이 이름이 있습니다." : "";
      if (message && mode === "enter") {
        input.setAttribute("aria-invalid","true");
        error.textContent = message;
        input.select();
        return;
      }
      edit = null;
      clearError();
      entry.name = mode === "cancel" || message ? original : name;
      button.querySelector("span").textContent = entry.name;
      button.title = entry.saved ? entry.name+" · 시트 "+entry.saved.length+"개 · 새 탭에서 열기" : entry.name;
      field.replaceWith(button);
      finished(mode === "blur" && message);
      if (mode !== "blur") button.focus({preventScroll:true});
    }
    edit = input;
    input.oninput = () => { pause(); clearError(); };
    input.onpointerdown = pause;
    input.onkeydown = event => {
      event.stopPropagation();
      pause();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        finish(event.key === "Enter" ? "enter" : "cancel");
      }
    };
    input.onblur = () => finish("blur");
    field.scrollIntoView({block:"nearest",inline:"nearest"});
    input.focus({preventScroll:true});
    input.select();
  }
  return {
    rename,
    reset() {
      edit = null;
      error.textContent = "";
      closeMenu();
    },
  };
}
