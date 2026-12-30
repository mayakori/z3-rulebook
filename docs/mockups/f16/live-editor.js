// The document is Markdown. Decorations format that same editable text.
// No HTML is converted back to Markdown; offsets stay in source coordinates.
const editors = new WeakMap();
const imageEdit = CM.StateField.define({
  create:()=>-1,
  update:(at,tr)=>{
    if (tr.isUserEvent("select.image")) return tr.newSelection.main.head-1;
    if (at<0) return -1;
    const line=tr.newDoc.lineAt(Math.min(at,tr.newDoc.length));
    const head=tr.newSelection.main.head;
    return head>at && head<line.to ? at : -1;
  }
});

class RenderedToken extends CM.WidgetType {
  constructor(html,offset=null) { super(); this.html = html; this.offset=offset; }
  eq(other) { return other.html === this.html && other.offset === this.offset && other.cell === this.cell; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "rendered-token"+(this.cell ? " md-cell align-"+this.cell : "");
    if (this.offset != null) span.dataset.liveAt=this.offset;
    // Only output from the same restricted renderer as the reading view.
    span.innerHTML = this.html;
    return span;
  }
}

function liveFormatting(id, state, interacted=true) {
  const doc = state.doc, text = doc.toString();
  const tree = text === rawText(id) ? readMarkup(id).tree : markdownParser.parse(text);
  const ranges = [], rows = new Map(), notes=footnoteIndex(tree,text,true);
  let currentCell;
  // Inclusive on both ends, including non-empty and reversed selections.
  // An initial selection is not an instruction to reveal syntax on open.
  const touching = node => interacted && state.selection.ranges.some(r=>r.from<=node.to && r.to>=node.from);
  function lineStyle(pos, cls, attrs = {}) {
    const n = doc.lineAt(pos).number;
    const row = rows.get(n) || {classes:[],attrs:{}};
    row.classes.push(cls);
    Object.assign(row.attrs,attrs);
    rows.set(n,row);
  }
  function mark(from,to,cls,tagName = "span") {
    if (from < to) ranges.push(CM.Decoration.mark({class:cls,tagName}).range(from,to));
  }
  function hide(from,to,widget) {
    // A widget that consumes an entire cell replaces the cell's marked span.
    if (widget && currentCell?.from===from && currentCell.to===to) widget.cell=currentCell.align;
    if (from < to) ranges.push(CM.Decoration.replace({widget}).range(from,to));
  }
  function syntax(from,to,reveal) {
    if (reveal) mark(from,to,"md-syntax cm-formatting");
    else hide(from,to);
  }
  function decoratedTable(n) {
    const layout=tableLayout(n,text);
    if (!layout) return;
    lineStyle(layout.divider.from,"md-separator");
    hide(layout.divider.from,layout.divider.to);
    for (const {row,cells,header} of layout.rows) {
      lineStyle(row.from,header ? "md-row md-header" : "md-row",{style:`--cells:${layout.align.length}`});
      let start=row.from;
      for (const cell of cells) {
        hide(start,cell.from);
        mark(cell.from,cell.to,"md-cell align-"+cell.align);
        currentCell=cell;
        if (cell.cell) for (let child=cell.cell.firstChild;child;child=child.nextSibling) visit(child);
        currentCell=null;
        start=cell.to;
      }
      hide(start,row.to);
    }
  }
  function blockLines(n,cls) {
    for (let i=doc.lineAt(n.from).number;i<=doc.lineAt(n.to).number;i++) lineStyle(doc.line(i).from,cls);
  }
  function visit(n, parentOpen=false, skip=0) {
    const {name,from,to} = n;
    if (to<=skip) return;
    const reveal = parentOpen || touching(n);
    if (name === "Table") return decoratedTable(n);
    if (name === "BlockComment" || name === "Comment") {
      const limit = n.firstChild?.from ?? to;
      mark(from,limit,"md-comment cm-comment");
      if (n.firstChild) visit(n.firstChild);
      return;
    }
    if (name === "NoteRef") {
      if (reveal) mark(from,to,"md-link-source");
      else hide(from,to,new RenderedToken(referenceBadge(notes.refs.get(from))));
      return;
    }
    if (name === "Tag") {mark(from,to,"md-tag cm-hashtag");return;}
    if (name === "BlockId") {mark(from,to,"md-comment");return;}
    if (name === "HorizontalRule") {
      if (!reveal) hide(from,to,new RenderedToken('<span class="md-rule"></span>',from));
      else mark(from,to,"md-syntax");
      return;
    }
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    if (heading) {
      const h=heading[1];
      lineStyle(from,`md-heading md-h${h} HyperMD-header HyperMD-header-${h}`,{role:"heading","aria-level":h});
      mark(from,to,"cm-header cm-header-"+h);
    }
    if (name === "HeaderMark") {
      syntax(from,to + (text[to] === " " ? 1 : 0),touching(n.parent));
      return;
    }
    if (name === "Escape") { syntax(from,from+1,reveal);return; }
    if (["StrongEmphasis","Emphasis","Strikethrough","InlineCode","Highlight"].includes(name)) {
      const tags = {StrongEmphasis:"strong",Emphasis:"em",Strikethrough:"del",InlineCode:"code",Highlight:"mark"};
      const hl = name==="Highlight" && highlightStyle(text,n);
      const types={StrongEmphasis:"strong",Emphasis:"em",Strikethrough:"strikethrough",InlineCode:"inline-code"};
      mark(from,to,hl ? hl.cls+" cm-highlight" : "md-format cm-"+types[name],tags[name]);
      if (hl && hl.color>=0 && !reveal) hide(hl.at,hl.at+2);
      for (let c=n.firstChild;c;c=c.nextSibling) {
        if (c.name.endsWith("Mark")) syntax(c.from,c.to,reveal);
        else visit(c,reveal);
      }
      return;
    }
    if (name === "Blockquote") {
      const callout = calloutInfo(n,text);
      if (callout && !reveal) {
        const html=renderMarkup(id,text,[],tree,{only:n});
        hide(from,to,new RenderedToken(html,from));
        return;
      }
      blockLines(n,"md-quote HyperMD-quote"+(callout ? " callout-source" : ""));
      if (callout) {
        for (let c=n.firstChild;c;c=c.nextSibling) visit(c,false,skip);
        return;
      }
    }
    if (name === "ListItem") {
      const task=taskInfo(n,text);
      lineStyle(from,"md-list HyperMD-list-line"+(task?.checked ? " done" : ""));
      if (task) {
        if (touching(task)) mark(task.from,task.to,"md-syntax");
        else hide(task.from,task.to,new RenderedToken(taskBox(task)));
        for (let c=n.firstChild;c;c=c.nextSibling) visit(c,false,task.to);
        return;
      }
    }
    if (["Image","Embed","WikiLink","Link","InlineMath","DisplayMath"].includes(name)) {
      if (name==="Link" && !n.getChild("URL")) return;
      const html = inlineContent(id,text,n);
      const image = (name==="Image" || name==="Embed") && html?.includes('class="note-image"');
      if (image && state.field(imageEdit) !== from) {
        hide(from,to,new RenderedToken(html,from));
      } else if (html && !reveal) hide(from,to,new RenderedToken(html,from));
      else if (reveal || image) mark(from,to,"md-link-source");
      else if (name === "Link") {
        const [open,close] = n.getChildren("LinkMark");
        if (open && close) { hide(from,open.to); hide(close.from,to); }
      }
      return;
    }
    if (name === "ListMark" || name === "QuoteMark") {
      if (name === "ListMark" && /^[-*+]$/.test(text.slice(from,to)) && !reveal)
        hide(from,to,new RenderedToken('<span class="bullet">•</span>'));
      else syntax(from,to,name === "ListMark" || reveal ||
        (n.parent && calloutInfo(n.parent,text)) || (n.parent?.parent && calloutInfo(n.parent.parent,text)));
      return;
    }
    if (name === "FencedCode" || name === "CodeBlock") {
      const {lang,parts}=codeParts(n,text);
      if (lang==="mermaid" && !reveal) {
        const html=diagramHtml(parts,text);
        if (html) { hide(from,to,new RenderedToken(html,from)); return; }
      }
      blockLines(n,"md-code HyperMD-codeblock");
      if (name==="FencedCode") {
        const [begin,end]=n.getChildren("CodeMark");
        const until=doc.lineAt(begin.from).to;
        if (reveal) {
          mark(begin.from,until,"md-syntax");
          if(end) mark(end.from,end.to,"md-syntax");
        } else {
          hide(begin.from,until,new RenderedToken(`<span class="md-language">${esc(langName(lang))}</span>`,from));
          if(end) hide(end.from,end.to);
        }
      }
      for (const part of parts) {
        for(const token of tokenRanges(text.slice(part.from,part.to),lang,part.from)) mark(token.from,token.to,token.cls);
      }
      return;
    }
    for (let c=n.firstChild;c;c=c.nextSibling) visit(c,false,skip);
  }
  visit(tree.topNode);
  for (let i=1;i<=doc.lines;i++) {
    const line = doc.line(i), info = rows.get(i);
    const classes = info?.classes || [];
    if (!line.length) classes.push("md-blank");
    if (line.text.startsWith("사진 · MAN SE")) classes.push("credit");
    const attributes = {...info?.attrs,"data-k":"row-"+(firstLine[id]+i-1)};
    ranges.push(CM.Decoration.line({class:classes.join(" "),attributes}).range(line.from));
  }
  return CM.Decoration.set(ranges,true);
}

function tableStep(view,step) {
  const {doc,selection}=view.state;
  const pos=selection.main.head, text=doc.toString();
  const tree=markdownParser.parse(text);
  let table=tree.resolveInner(pos,-1);
  while(table && table.name!=="Table") table=table.parent;
  if (!table) return false;
  const grid=tableLayout(table,text);
  if (!grid) return false;
  const cells=grid.rows.flatMap(row=>row.cells);
  const index=cells.findIndex(c=>pos>=c.from && pos<=c.to);
  const next=cells[index+step];
  if (index<0 || !next) return false;
  view.dispatch({selection:{anchor:next.from},scrollIntoView:true});
  return true;
}
function editImage(view) {
  const state=view.state, pos=state.selection.main.from;
  const node=markdownParser.parse(state.doc.toString()).resolveInner(pos,1);
  let n=node;
  while(n && n.name!=="Image" && n.name!=="Embed") n=n.parent;
  if (!n || state.field(imageEdit)===n.from || state.selection.main.to!==n.to) return false;
  view.dispatch({selection:{anchor:n.from+1},userEvent:"select.image"});
  return true;
}
function formatSelection(view, delimiter) {
  const {from,to,empty} = view.state.selection.main;
  const text = view.state.doc.toString(), size = delimiter.length;
  if (empty) {
    const closing = text.slice(to,to+size)===delimiter;
    view.dispatch({changes:closing ? [] : {from,insert:delimiter+delimiter},
      selection:{anchor:from+size},userEvent:"input.format"});
    return true;
  }
  const wrapped = from >= size && text.slice(from-size,from) === delimiter && text.slice(to,to+size) === delimiter;
  const start = from + (wrapped ? -size : size);
  const changes = wrapped ? [{from:from-size,to:from},{from:to,to:to+size}]
    : [{from,insert:delimiter},{from:to,insert:delimiter}];
  view.dispatch({changes,selection:{anchor:start,head:start+to-from},userEvent:"input.format"});
  return true;
}

function livePoint(view, id, offset) {
  if (offset == null) return;
  const line = view.state.doc.lineAt(offset);
  const p = {row:firstLine[id]+line.number-1,col:characters(line.text.slice(0,offset-line.from))+1};
  return runAt(id,p) ? p : undefined;
}
function liveRange(view,id,point) {
  const at = sourceOffset(id,point);
  if (at == null || at > view.state.doc.length || !runAt(id,point)) return;
  const {node,offset} = view.domAtPos(at);
  const r = document.createRange();
  r.setStart(node,offset);
  r.collapse(true);
  return r;
}
function bindEditor(w, host) {
  const page = w.page, {id} = page;
  const text = rawText(id);
  const field = CM.StateField.define({
    create:state=>liveFormatting(id,state,false),
    update:(value,tr)=>tr.docChanged || tr.selection ? liveFormatting(id,tr.state) : value,
    provide:f=>CM.EditorView.decorations.from(f),
  });
  const initial = page.point && sourceOffset(id,page.point);
  const first = readMarkup(id).runs.find(run=>run.text.trim());
  const start = initial ?? (first ? sourceOffset(id,first) : 0);
  const [anchor,head] = page.selection || [start,start];
  const clamp = n => Math.max(0,Math.min(n,text.length));
  let completion;
  const view = new CM.EditorView({
    parent:host, doc:text, selection:{anchor:clamp(anchor),head:clamp(head)},
    extensions:[
      CM.EditorView.lineWrapping, imageEdit, field, CM.history(),
      CM.EditorView.contentAttributes.of({
        "aria-label":docs[id].name+" 본문 편집", "aria-multiline":"true",
        "aria-autocomplete":"list", "aria-controls":"matches-"+w.num, spellcheck:"false",
      }),
      CM.keymap.of([
        {key:"Mod-b",run:v=>formatSelection(v,"**")},
        {key:"Mod-i",run:v=>formatSelection(v,"*")},
        {key:"Tab",run:v=>tableStep(v,1),shift:v=>tableStep(v,-1)},
        {key:"Enter",run:editImage},
        {key:"Shift-Enter",run:v=>{v.dispatch(v.state.replaceSelection("  \n"));return true;}},
        ...CM.historyKeymap, ...CM.standardKeymap,
      ]),
      CM.EditorView.updateListener.of(update=>{
        if (!host.isConnected || w.page !== page) return;
        if (update.viewportChanged || update.docChanged) bodySearch.viewport(host.closest(".reader"));
        const v = update.view, selection = update.state.selection.main;
        if (update.docChanged) {
          const next = update.state.doc.toString();
          if (next !== rawText(id)) refresh(()=>{ drafts[id]=next; },id,update.changes);
        }
        if (update.selectionSet || update.docChanged) {
          if (v.hasFocus) {
            page.point = selection.empty ? livePoint(v,id,selection.head) : null;
            page.selection = [selection.anchor,selection.head];
          }
          requestAnimationFrame(()=>{
            if (!host.isConnected || w.page !== page) return;
            paint();
            if (v.hasFocus && !composing) completion?.update();
          });
        }
      }),
    ],
  });
  editors.set(host,view);
  host.addEventListener("click",ev=>{
    if (ev.target.closest("button,summary,input")) return;
    const el=ev.target.closest("[data-live-at]");
    if (!el) return;
    const at=+el.dataset.liveAt;
    let n=readMarkup(id).tree.resolveInner(at,1);
    while (n.parent && n.from===at && !["Image","Embed","Blockquote"].includes(n.name)) n=n.parent;
    const image=ev.target.matches(".note-image");
    view.dispatch({selection:{anchor:at,head:image ? n.to : at}});
    view.focus();
  });
  completion = installCompletion(view,$(".matches",host.parentElement));
}
function replaceLiveText(view,from,to,insert) {
  const text = insert.replace(/\r\n?/g,"\n");
  view.dispatch({changes:{from,to,insert:text},selection:{anchor:from+text.length},
    userEvent:"input.paste",scrollIntoView:true});
  view.focus();
}
