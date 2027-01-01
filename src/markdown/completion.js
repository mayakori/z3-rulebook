import {catalog, targets} from "./links.js";
import {markdownParser} from "./syntax.js";
import {searchQuery} from "../palette-model.js";

const wikiText = value => value && value===value.trim() && !/[\[\]#|\r\n]/.test(value);
function linkTarget(part,doc) {
  // F2 changes the Note title, leaving its file and ID intact. Prefer the
  // ID for generated files and titles that no longer match the filename.
  const stem=doc.file?.split(/[/\\]/).at(-1).replace(/\.md$/i,"");
  const id="id:"+doc.id;
  const stable=doc.kind==="note" && stem && (stem===doc.id || stem!==doc.name);
  return (stable ? [id,doc.file,doc.name] : [doc.name,doc.file,id]).find(value=>{
    if (!wikiText(value)) return false;
    const found=targets(part,value);
    return found.length===1 && found[0].id===doc.id;
  });
}

function linkable(part) {
  const unique=new Map();
  for (const doc of catalog(part)) unique.set(doc.id,unique.has(doc.id) ? null : doc);
  // A unique, literal id: reference is a guaranteed fallback. Only unusual
  // IDs need a full lookup before the user picks a row.
  return [...unique.values()].filter(doc=>doc?.id?.trim() && doc.name && !doc.unavailable &&
    ["node","relation","definition","note"].includes(doc.kind) &&
    ((wikiText(doc.id) && !doc.id.includes("\\")) || linkTarget(part,doc)));
}

function labelText(el,text,hit) {
  if (!hit) { el.textContent=text; return; }
  const chars=[...text];
  let from=0;
  for (const at of hit.indices) {
    const mark=document.createElement("mark");
    mark.textContent=chars[at];
    el.append(chars.slice(from,at).join(""),mark);
    from=at+1;
  }
  el.append(chars.slice(from).join(""));
}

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
  let docs, start, limit, query, items, index, pending, composing=false;
  function close() {
    if (pending!=null) cancelAnimationFrame(pending);
    pending=null;
    menu.hidden=true;
    editor.removeAttribute("aria-activedescendant");
  }
  function choose(i) {
    if (menu.hidden || composing || !items[i]) return;
    const target=linkTarget(part,items[i].doc);
    if (!target) return close();
    const {head}=view.state.selection.main;
    const rest=view.state.doc.sliceString(head,limit);
    // Editing an existing link replaces just the target. Keep the fragment,
    // escaped table separator and alias, and move past the existing closer.
    const existing=/^[^\[\]|#]*?((?:#|\\?\|)[^\[\]]*)?\]\]/.exec(rest)
      ?? /^((?:#|\\?\|)[^\[\]]*)\]?$/.exec(rest);
    const end=head+(existing?.[0].length ?? (rest.startsWith("]") ? 1 : 0));
    const insert="[["+target+(existing?.[1] ?? "")+"]]";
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
    pending=null;
    const {head,empty}=view.state.selection.main;
    if (!empty || !view.hasFocus || !view.dom.isConnected) return close();
    const line=view.state.doc.lineAt(head);
    const before=line.text.slice(0,head-line.from);
    const token=/\[\[([^\[\]\n|#]*)$/.exec(before);
    if (!token || before[token.index-1]==="\\") return close();
    const at=line.from+token.index;
    const tree=markdownParser.parse(view.state.doc.toString());
    limit=line.to;
    for (let n=tree.resolveInner(at,1);n;n=n.parent) {
      // A table cell includes escaped pipes but ends before a column separator.
      if (n.name==="TableCell") limit=Math.max(head,n.to);
      if (["InlineCode","FencedCode","CodeBlock","Link","Image","HTMLBlock","Comment","BlockComment","InlineMath","DisplayMath"].includes(n.name)) return close();
    }
    const next=searchQuery(token[1],{composing});
    const sameQuery=!menu.hidden && start===at && query===next.key;
    const previous=sameQuery && items[index]?.id;
    const changed=!sameQuery || !docs;
    if (changed) {
      docs ??= linkable(part);
      const results=next.rank(docs,(doc,match)=>({hits:[
        ...match(doc.name,"name"),
        ...match(doc.file,"file"),
        ...match(next.normalized.startsWith("id:") ? "id:"+doc.id : doc.id,"id"),
      ]}));
      if (!results.length) {
        if (!composing) close();
        return;
      }
      start=at;
      query=next.key;
      items=results;
      menu.replaceChildren(...items.map(({doc,hits:[hit]},i)=>{
        const li=document.createElement("li"), label=document.createElement("span"), path=document.createElement("small");
        li.setAttribute("role","option");
        li.id=menu.id+"-"+i;
        li.dataset.index=i;
        labelText(label,doc.name,hit?.field==="name" && hit);
        labelText(path,doc.file,hit?.field==="file" && hit);
        if (hit?.field==="id") {
          const id=document.createElement("small");
          labelText(id,hit.text,hit);
          li.append(label,path,id);
        } else li.append(label,path);
        return li;
      }));
      menu.hidden=false;
      if(!sameQuery)menu.scrollTop=0;
    }
    const caret=Range.prototype.getClientRects ? view.coordsAtPos(head) : null;
    const box=view.dom.getBoundingClientRect();
    const reading=view.dom.closest(".reading")?.getBoundingClientRect() ?? box;
    if (caret) {
      const above=reading.bottom-caret.bottom<menu.offsetHeight && caret.top-reading.top>menu.offsetHeight;
      menu.style.left=Math.max(0,Math.min(box.width-menu.offsetWidth,caret.left-box.left))+"px";
      menu.style.top=((above ? caret.top-menu.offsetHeight-3 : caret.bottom+3)-box.top)+"px";
    }
    if (changed) highlight(Math.max(0,items.findIndex(row=>row.id===previous)));
  }
  function update() {
    pending ??= requestAnimationFrame(complete);
  }
  function flush() {
    if (pending==null) return;
    cancelAnimationFrame(pending);
    complete();
  }
  editor.addEventListener("compositionstart",()=>{composing=true;});
  editor.addEventListener("compositionend",()=>{composing=false;update();});
  editor.addEventListener("blur",close);
  editor.addEventListener("keydown",ev=>{
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
    if (ev.isComposing || composing || ev.keyCode===229) {
      if (ev.key==="Enter" || ev.key==="Tab") ev.stopImmediatePropagation();
      return;
    }
    if (!["Enter","Tab","ArrowDown","ArrowUp","Escape"].includes(ev.key)) return;
    flush();
    if (menu.hidden) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.key==="Enter" || ev.key==="Tab") choose(index);
    else if (ev.key==="Escape") close();
    else highlight(index+(ev.key==="ArrowDown" ? 1 : -1));
  },true);
  menu.addEventListener("mousedown",ev=>ev.preventDefault());
  menu.addEventListener("click",ev=>{
    const option=ev.target.closest("[data-index]");
    if (!option || menu.hidden || composing) return;
    const selected=items[+option.dataset.index];
    flush();
    choose(items.findIndex(row=>row.id===selected.id));
  });
  return {update,bind(next){
    part=next;
    docs=null;
    if(!menu.hidden)update();
  }};
}
