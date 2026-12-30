import {catalog, targets} from "./links.js";
import {markdownParser} from "./syntax.js";

let serial=0;
export function installCompletion(view,part) {
  const editor=view.contentDOM;
  const menu=document.createElement("ul");
  menu.id="document-matches-"+(++serial);
  menu.className="document-completion";
  menu.hidden=true;
  menu.setAttribute("role","listbox");
  menu.setAttribute("aria-label","문서 링크 후보");
  editor.setAttribute("aria-controls",menu.id);
  view.dom.append(menu);
  let start, items, index, composing=false;
  function close() {
    menu.hidden=true;
    editor.removeAttribute("aria-activedescendant");
  }
  function choose(i) {
    const doc=items[i];
    if (!doc || composing) return;
    const target=targets(part,doc.name).length===1 ? doc.name : doc.file;
    const end=view.state.selection.main.head;
    const rest=view.state.doc.sliceString(end);
    const closer=/^(?:\\?\||\]\])/.test(rest) ? "" : "]]";
    const insert="[["+target+closer;
    close();
    view.dispatch({changes:{from:start,to:end,insert},selection:{anchor:start+insert.length},
      scrollIntoView:true,userEvent:"input.complete"});
    view.focus();
  }
  function highlight(i) {
    index=(i+items.length)%items.length;
    const selected=menu.children[index];
    for (const el of menu.children) el.setAttribute("aria-selected",String(el===selected));
    editor.setAttribute("aria-activedescendant",selected.id);
    selected.scrollIntoView?.({block:"nearest"});
  }
  function complete() {
    close();
    const {head,empty}=view.state.selection.main;
    if (!empty || !view.hasFocus || composing || !view.dom.isConnected) return;
    const line=view.state.doc.lineAt(head);
    const before=line.text.slice(0,head-line.from);
    const match=/\[\[([^\[\]\n|]*)$/.exec(before);
    if (!match || before[match.index-1]==="\\") return;
    start=line.from+match.index;
    const tree=markdownParser.parse(view.state.doc.toString());
    for (let n=tree.resolveInner(start,1);n;n=n.parent)
      if (["InlineCode","FencedCode","CodeBlock","Link","Image","HTMLBlock","Comment","BlockComment","InlineMath","DisplayMath"].includes(n.name)) return;
    const query=match[1].trim().toLowerCase();
    items=catalog(part).filter(d=>(d.file+" "+d.name+" id:"+d.id).toLowerCase().includes(query));
    if (!items.length) return;
    const score=d=>d.name===query ? 0 : d.name.toLowerCase().startsWith(query) ? 1 : 2;
    items.sort((a,b)=>score(a)-score(b) || a.name.length-b.name.length);
    menu.replaceChildren(...items.map((doc,i)=>{
      const li=document.createElement("li"), label=document.createElement("span"), path=document.createElement("small");
      li.setAttribute("role","option");
      li.id=menu.id+"-"+i;
      li.dataset.index=i;
      label.textContent=doc.name;
      path.textContent=doc.file;
      li.append(label,path);
      return li;
    }));
    const caret=Range.prototype.getClientRects ? view.coordsAtPos(head) : null;
    const box=view.dom.getBoundingClientRect();
    const reading=view.dom.closest(".reading")?.getBoundingClientRect() ?? box;
    menu.hidden=false;
    if (caret) {
      const above=reading.bottom-caret.bottom<menu.offsetHeight && caret.top-reading.top>menu.offsetHeight;
      menu.style.left=Math.max(0,Math.min(box.width-menu.offsetWidth,caret.left-box.left))+"px";
      menu.style.top=((above ? caret.top-menu.offsetHeight-3 : caret.bottom+3)-box.top)+"px";
    }
    menu.scrollTop=0;
    highlight(0);
  }
  let pending;
  function update() {
    if (pending) cancelAnimationFrame(pending);
    pending=requestAnimationFrame(complete);
  }
  editor.addEventListener("compositionstart",()=>{composing=true;close();});
  editor.addEventListener("compositionend",()=>{composing=false;update();});
  editor.addEventListener("blur",close);
  editor.addEventListener("keydown",ev=>{
    if (ev.isComposing || composing || ev.keyCode===229) {
      if (ev.key==="Enter") ev.stopImmediatePropagation();
      return;
    }
    if (menu.hidden) return;
    if (!["Enter","ArrowDown","ArrowUp","Escape"].includes(ev.key)) { close(); return; }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.key==="Enter") choose(index);
    else if (ev.key==="Escape") close();
    else highlight(index+(ev.key==="ArrowDown" ? 1 : -1));
  },true);
  menu.addEventListener("mousedown",ev=>ev.preventDefault());
  menu.addEventListener("click",ev=>{
    const option=ev.target.closest("[data-index]");
    if (option) choose(+option.dataset.index);
  });
  return {update};
}
