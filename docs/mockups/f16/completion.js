// In-memory Markdown trial only. The text remains usable in a plain editor.
function installCompletion(view, menu) {
  const editor = view.contentDOM;
  let start, items, index;
  function close() {
    menu.hidden = true;
    editor.removeAttribute("aria-activedescendant");
  }
  function choose(i) {
    const key = items[i];
    if (!key) return;
    const name = docs[key].name;
    const target = wikiMatches(name).length === 1 ? name : file(key);
    const end = view.state.selection.main.head;
    const rest = view.state.doc.sliceString(end);
    // Leave an existing alias and closing brackets in place when replacing a name.
    const closer = /^(?:\||\]\])/.test(rest) ? "" : "]]";
    replaceLiveText(view,start,end,"[[" + target + closer);
    close();
  }
  function highlight(i) {
    index = (i + items.length) % items.length;
    for (const item of menu.children) item.ariaSelected = String(item === menu.children[index]);
    const selected = menu.children[index];
    editor.setAttribute("aria-activedescendant",selected.id);
    selected.scrollIntoView({block:"nearest"});
  }
  function complete() {
    close();
    const {head,empty} = view.state.selection.main;
    if (!current() || !empty || !view.hasFocus) return;
    const before = view.state.doc.sliceString(0,head);
    const match = /\[\[([^\[\]\n|]*)$/.exec(before);
    if (!match || /[!\\]/.test(before[match.index-1] || "")) return;
    const {tree} = readMarkup(current().page.id);
    for (let n = tree.resolveInner(match.index,1); n; n = n.parent) {
      if (["InlineCode","FencedCode","CodeBlock","Link","Image","HTMLBlock","Comment","BlockComment","InlineMath","DisplayMath"].includes(n.name)) return;
    }
    start = match.index;
    const query = match[1].trim().toLowerCase();
    items = availableIds().filter(key => !problem(key) &&
      (file(key) + " " + docs[key].name + " id:" + key).toLowerCase().includes(query));
    if (!items.length) return;
    if (query) {
      const rank = name => name === query ? 0 : name.startsWith(query) ? 1 : 2;
      items.sort((a,b) => rank(docs[a].name) - rank(docs[b].name) ||
        docs[a].name.length - docs[b].name.length);
    }
    menu.innerHTML = items.map((key,i) =>
      `<li role="option" id="${menu.id}-${i}" data-index="${i}">
        ${docs[key].art ? art(key) : ic("page")}<span>${docs[key].name}</span><small>${file(key)}</small></li>`
    ).join("");
    const caret = view.coordsAtPos(head);
    if (!caret) return;
    const box = menu.parentElement.getBoundingClientRect();
    const reading = menu.closest(".reading").getBoundingClientRect();
    menu.hidden = false;
    const above = reading.bottom-caret.bottom < menu.offsetHeight && caret.top-reading.top > menu.offsetHeight;
    menu.style.left = Math.max(6, Math.min(box.width-menu.offsetWidth-6,caret.left-box.left))+"px";
    menu.style.top = (above ? caret.top-menu.offsetHeight-3 : caret.bottom+3)-box.top+"px";
    menu.scrollTop = 0;
    highlight(0);
  }
  editor.addEventListener("compositionend",()=>requestAnimationFrame(complete));
  editor.addEventListener("blur",close);
  editor.addEventListener("keydown", ev => {
    if (menu.hidden || ev.isComposing || composing) return;
    if (!["Enter","ArrowDown","ArrowUp","Escape"].includes(ev.key)) { close(); return; }
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === "Enter") choose(index);
    else if (ev.key === "Escape") close();
    else highlight(index + (ev.key === "ArrowDown" ? 1 : -1));
  },true);
  menu.addEventListener("mousedown", ev => ev.preventDefault());
  menu.addEventListener("click", ev => {
    const option = ev.target.closest("[data-index]");
    if (option) choose(+option.dataset.index);
  });
  return {update:complete};
}
