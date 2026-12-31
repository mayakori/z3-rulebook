import {esc, markdownParser, footnoteIndex, codeParts, diagramHtml, tokenRanges,
  tableLayout, referenceBadge, calloutInfo, taskInfo, taskBox, highlightStyle} from "./syntax.js";
import {inlineContent, mountAssets} from "./links.js";

const glyphs = {warn:"!",check:"✓",star:"☆",plan:"❞",page:"ⓘ",right:"›"};
const ic = name => '<span aria-hidden="true" class="callout-icon">'+glyphs[name]+'</span>';

export function renderMarkup(part, text, tree, {only,depth=0} = {}) {
  const firstLine = part.bodyStart || 1;
  if (!text.trim()) return '<p class="muted">작성된 세부 설명이 없습니다.</p>';
  const starts = [0];
  for (const match of text.matchAll(/\n/g)) starts.push(match.index + 1);
  function locate(offset) {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  const notes = footnoteIndex(tree,text);
  function literal(from, to, lineBreaks = true) {
    let result = "";
    for (let i = locate(from); from < to; i++) {
      const end = Math.min(to, (starts[i+1] ?? text.length + 1) - 1);
      const chunk = text.slice(from, end);
      if (chunk) {
        const col = Array.from(text.slice(starts[i],from)).length + 1;
        const row = i + firstLine;
        result += `<span data-row="${row}" data-col="${col}" data-md-from="${from}">${esc(chunk)}</span>`;
      }
      if (end < to) result += lineBreaks ? "<br>" : "\n";
      from = end + 1;
    }
    return result;
  }
  function codeBlock(n) {
    const {parts,lang} = codeParts(n,text);
    if (lang==="mermaid") {
      const diagram=diagramHtml(parts,text);
      if (diagram) return diagram;
    }
    const lines = parts.map(part=>{
      let pos=part.from, html="";
      const tokens = tokenRanges(text.slice(part.from,part.to),lang,part.from);
      for (const token of tokens) {
        if (token.from < pos) continue;
        html += literal(pos,token.from,false)+`<span class="${token.cls}">${literal(token.from,token.to,false)}</span>`;
        pos = token.to;
      }
      return html+literal(pos,part.to,false);
    });
    return `<pre data-k="row-${firstLine+locate(n.from)}"><code>${lines.join("")}</code></pre>`;
  }
  function table(n) {
    const layout = tableLayout(n,text);
    if (!layout) return literal(n.from,n.to);
    const rows = layout.rows.map(({row,cells,header})=>{
      const tag=header ? "th" : "td";
      const html = cells.map(c=>`<${tag} style="text-align:${c.align}">${c.cell ? children(c.cell) : ""}</${tag}>`).join("");
      return `<tr data-k="row-${firstLine+locate(row.from)}">${html}</tr>`;
    });
    return `<table><thead>${rows[0]}</thead><tbody>${rows.slice(1).join("")}</tbody></table>`;
  }
  function callout(n,info) {
    const tag = info.fold ? "details" : "section";
    const titleTag = info.fold ? "summary" : "div";
    const icon = {warning:"warn",danger:"warn",success:"check",tip:"star",quote:"plan"}[info.family] || "page";
    const title = n.firstChild.nextSibling;
    const start = info.headerEnd-info.title.length;
    let titleHtml = esc(info.title);
    if (title?.name === "Paragraph" && text.slice(start,info.headerEnd) === info.title)
      titleHtml = children(title,start,info.headerEnd);
    const content = children(n,info.headerEnd+1);
    return `<${tag} class="callout callout-${info.family}" data-callout="${info.key}" ${info.fold === "+" ? "open" : ""} data-k="row-${firstLine+locate(n.from)}">
      <${titleTag} class="callout-title">${ic(icon)}<span class="callout-title-inner">${titleHtml}</span>${info.fold ? ic("right") : ""}</${titleTag}>
      ${content ? `<div class="callout-text callout-content">${content}</div>` : ""}</${tag}>`;
  }
  function children(n,start=n.from,end=n.to) {
    const skip = ["Document","Blockquote","ListItem","OrderedList","BulletList","BlockComment"].includes(n.name);
    let result="",pos=start;
    for(let c=n.firstChild;c;c=c.nextSibling) {
      if(c.to<=start || c.from>=end) continue;
      if(!skip && pos<c.from) result+=literal(pos,c.from);
      result+=render(c,Math.max(c.from,start));
      pos=c.to;
      if (["HeaderMark","QuoteMark"].includes(c.name) && text[pos]===" ") pos++;
    }
    return !skip && pos<end ? result+literal(pos,end) : result;
  }
  const tags = { Paragraph:"p",Blockquote:"blockquote",BulletList:"ul",OrderedList:"ol",ListItem:"li",
    InlineCode:"code",StrongEmphasis:"strong",Emphasis:"em",Strikethrough:"del",Highlight:"mark",Tag:"span" };
  function render(n,start=n.from) {
    const {name,from,to} = n;
    const row=firstLine+locate(start);
    if (name==="Comment" || name==="NoteDefinition" || name==="BlockId") return "";
    if (name==="BlockComment") return children(n);
    if (name==="NoteRef" || name==="InlineNote") return referenceBadge(notes.refs.get(from));
    if (name==="Table") return table(n);
    if (name==="HorizontalRule") return `<hr data-k="row-${row}">`;
    if (name==="HardBreak") return "<br>";
    if (name==="FencedCode" || name==="CodeBlock") return codeBlock(n);
    if (name==="Link" && !n.getChild("URL")) return literal(from,to);
    if (name==="Blockquote") {
      const info=calloutInfo(n,text);
      if (info) return callout(n,info);
    }
    const task=taskInfo(n,text);
    if (task) return `<li class="task-item task-list-item${task.checked ? " done is-checked" : ""}">${taskBox(task)}${children(n,task.to+1)}</li>`;
    const embedded = inlineContent(part,text,n,depth);
    if (embedded) return embedded;
    if (/Mark$/.test(name) || ["TableDelimiter","CodeInfo","LinkTitle","LinkReference","LinkLabel"].includes(name)) return "";
    if (name==="URL" && n.parent?.name==="Link") return "";
    if (name==="Escape") return literal(from+1,to);
    if (name==="Entity" && text.slice(from,to)==="&nbsp;") return "&nbsp;";
    const heading=/^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    const tag=heading ? "h"+heading[1] : tags[name];
    let style="";
    if (name==="Highlight") {
      const hl=highlightStyle(text,n);
      style=hl.cls;
      if (hl.color>=0) start=hl.at+2;
    }
    if (name==="Tag") style="md-tag tag";
    const html=children(n,start);
    if (!tag) return html;
    if (name==="Paragraph" && !html.trim()) return "";
    const block=/^(p|h[1-6]|blockquote)$/.test(tag);
    const key=block ? ` data-k="row-${row}"` : "";
    const cls=style ? ` class="${style}"` : "";
    const ordered = name==="OrderedList" ? ` start="${parseInt(text.slice(from),10)||1}"` : "";
    return `<${tag}${key}${cls}${ordered}>${html}</${tag}>`;
  }
  if (only) return render(only);
  const html=render(tree.topNode);
  if (!notes.numbers.size) return html;
  const items=Array.from(notes.numbers,([key,index])=>{
    const value=notes.definitions.get(key);
    const content = typeof value === "string" ? esc(value) : value ? children(value) : "각주 없음";
    return `<li value="${index}">${content}</li>`;
  });
  return html+`<ol class="footnotes">${items.join("")}</ol>`;
}

// Markdown and CodeMirror offsets are UTF-16 code units. Stored file positions
// count Unicode code points, starting at one and including the front matter.
const positions = new WeakMap();
function offsets(part) {
  const previous = positions.get(part);
  if (previous?.body === part.body) return previous;
  const starts = [0], body=part.body;
  for (const m of body.matchAll(/\n/g)) starts.push(m.index+1);
  const result = {body,starts};
  positions.set(part,result);
  return result;
}

export function sourcePoint(part, at) {
  if (!Number.isInteger(at) || at<0 || at>part.body.length) return null;
  const {starts} = offsets(part);
  let low=0, high=starts.length;
  while (high-low>1) {
    const mid = (high+low)>>1;
    if (starts[mid]<=at) low=mid;
    else high=mid;
  }
  return {line:low+(part.bodyStart || 1),column:1+Array.from(part.body.slice(starts[low],at)).length};
}

export function sourceOffset(part, point) {
  if (!Number.isInteger(point?.column) || point.column<1) return null;
  const {starts} = offsets(part);
  const row = point.line-(part.bodyStart || 1), start=starts[row];
  if (start==null) return null;
  const line = Array.from(part.body.slice(start,(starts[row+1] ?? part.body.length+1)-1));
  return point.column > line.length+1 ? null : start+line.slice(0,point.column-1).join("").length;
}

function anchorRegion(part, anchor) {
  const target = anchor?.split("#").at(-1)?.trim();
  if (!target) return;
  const text = part.body, matches=[], headings=[];
  const tree = markdownParser.parse(text);
  tree.iterate({enter(node) {
    const {name,from,to} = node;
    if (name==="BlockId" && text.slice(from,to)===target) {
      const start = text.lastIndexOf("\n",from)+1;
      matches.push({start,at:start,end:to});
      return;
    }
    const heading=/^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    if (!heading) return;
    const mark = node.node.getChild("HeaderMark");
    const at = mark?.from===from ? mark.to+(/^\s*/.exec(text.slice(mark.to,to))[0].length) : from;
    const title = text.slice(at,to).split("\n")[0].replace(/\s+#+$/,"").trim();
    const region={start:from,at,level:+heading[1]};
    headings.push(region);
    if (title===target) matches.push(region);
  }});
  if (matches.length!==1) return;
  const region=matches[0];
  region.end ??= headings.find(h=>h.start>region.start && h.level<=region.level)?.start ?? text.length;
  return region;
}

export function resolveAnchor(part, anchor) {
  return anchorRegion(part,anchor)?.at;
}

export function mediaLoader(part, measure) {
  return mountAssets(part,(doc,anchor)=>{
    const region = anchor && anchorRegion(doc,anchor);
    if (anchor && !region) throw Error();
    const text=region ? doc.body.slice(region.start,region.end) : doc.body;
    return renderMarkup(doc,text,markdownParser.parse(text),{depth:1});
  },measure);
}

// Join visible spans inside a paragraph, heading or cell. The matcher sees the
// displayed text, while positions map each code point back to Markdown.
function indexMarkup(part, parsed) {
  const template = document.createElement("template");
  template.innerHTML = parsed.html;
  const runs=[], blocks=[];
  let block, container;
  for (const el of template.content.querySelectorAll("[data-md-from]")) {
    if (el.closest(".note-embed")) continue;
    const from=+el.dataset.mdFrom, text=el.textContent;
    const point = sourcePoint(part,from);
    if (!point || !text) continue;
    // Generated display names remain searchable, but must not become
    // literal bookmark text or advance past the actual source token.
    const token = el.hasAttribute("data-md-to") ? {from,to:+el.dataset.mdTo} : null;
    if (!token) runs.push({from,text,...point});
    const parent=el.closest("p,h1,h2,h3,h4,h5,h6,li,pre,td,th,blockquote,.callout-title,.callout-content");
    if (!block || parent!==container) {
      container=parent;
      block={line:point.line,text:"",positions:[],heading:/^H[1-6]$/.test(parent?.tagName)};
      blocks.push(block);
    }
    block.text+=text;
    let offset=0, column=point.column;
    for (const char of text) {
      const end=offset+char.length;
      block.positions.push(token
        ? {...token,...point,displayFrom:offset,displayTo:end}
        : {from:from+offset,to:from+end,line:point.line,column:column++});
      offset=end;
    }
  }
  return {runs,blocks};
}

const parsedParts = new WeakMap();
export function parseMarkdown(part) {
  const previous = parsedParts.get(part);
  const text = part.body;
  if (previous && previous.text===text && previous.bodyStart===part.bodyStart &&
      previous.documents===part.documents && previous.file===part.file) return previous;
  const tree = markdownParser.parse(text);
  const html = renderMarkup(part,text,tree);
  let index;
  const parsed = {text,tree,html,bodyStart:part.bodyStart,file:part.file,documents:part.documents,
    get runs() { return (index ??= indexMarkup(part,parsed)).runs; },
    get blocks() { return (index ??= indexMarkup(part,parsed)).blocks; }};
  parsedParts.set(part,parsed);
  return parsed;
}

export function markdownBlocks(part) {
  return part.body && !part.conflict && !part.error ? parseMarkdown(part).blocks : [];
}

export function markdownHit(block, hit) {
  const segments=[];
  for (const i of hit.indices) {
    const {from,to,displayFrom,displayTo}=block.positions[i], previous=segments.at(-1);
    // Generated labels share one source token. Keep only the actual matched
    // glyphs selected, even if the match skips part of the displayed label.
    if (displayFrom!=null) {
      if (previous?.from===from && previous.displayTo===displayFrom) previous.displayTo=displayTo;
      else segments.push({from,to,displayFrom,displayTo});
    } else if (previous?.to===from && previous.displayTo==null) previous.to=to;
    else segments.push({from,to});
  }
  const {from,line,column}=block.positions[hit.indices[0]];
  return {...hit,segments,from,to:segments.at(-1).to,line,column};
}

export function renderMarkdown(part,host) {
  const parsed=parseMarkdown(part);
  host.classList.remove("markdown-source-view","live");
  host.classList.add("markdown-host","markdown-preview-view","markdown-rendered");
  host.innerHTML=parsed.html;
  mediaLoader(part)(host);
  return parsed;
}

export function readOffset(node, offset) {
  const el = node?.nodeType===Node.TEXT_NODE ? node.parentElement : node;
  const span = el?.closest?.("[data-md-from]");
  if (!span || span.closest(".note-embed")) return null;
  const within = node.nodeType===Node.TEXT_NODE ? offset : offset ? span.textContent.length : 0;
  if (span.hasAttribute("data-md-to"))
    return within===span.textContent.length ? +span.dataset.mdTo : +span.dataset.mdFrom;
  return +span.dataset.mdFrom+within;
}

// A redraw owns this snapshot. Switching tabs or scrolling CodeMirror can
// replace text nodes without changing the host, so never cache it on the host.
export function readRanges(host) {
  const spans=[];
  for (const el of host.querySelectorAll("[data-md-from]")) {
    const node = el.firstChild, at=+el.dataset.mdFrom;
    if (node?.nodeType!==Node.TEXT_NODE || el.closest(".note-embed")) continue;
    const token=el.hasAttribute("data-md-to");
    const limit=token ? +el.dataset.mdTo : at+node.length;
    spans.push({node,at,limit,token});
  }
  // Footnotes can appear after text that follows them in the source.
  spans.sort((a,b)=>a.at-b.at);
  function spanAt(pos,end=false) {
    let low=0, high=spans.length;
    while (low<high) {
      const mid=(low+high)>>1;
      if (spans[mid].at<=pos) low=mid+1;
      else high=mid;
    }
    const span=spans[low-1];
    if (!span || pos>span.limit) return null;
    // At a shared boundary start in the next span and end in the previous one.
    if (end && span.at===pos && spans[low-2]?.limit===pos) return spans[low-2];
    return span;
  }
  const offset=(span,pos)=>span.token ? (pos===span.limit ? span.node.length : 0) : pos-span.at;
  return (from,to=from,segment)=>{
    if (from==null || to==null || to<from) return null;
    const start=spanAt(from);
    if (!start) return null;
    const end=to<=start.limit ? start : spanAt(to,true);
    if (!end) return null;
    // A literal between two CodeMirror widgets belongs to the editor.
    if (segment && from<to && (start.limit===from || end.at===to)) return null;
    const range=document.createRange();
    if (segment?.displayFrom!=null) {
      if (!start.token || start.at!==from || start.limit!==to || segment.displayTo>start.node.length) return null;
      range.setStart(start.node,segment.displayFrom);
      range.setEnd(start.node,segment.displayTo);
    } else {
      range.setStart(start.node,offset(start,from));
      range.setEnd(end.node,offset(end,to));
    }
    return range;
  };
}

export function readRange(host, from, to, segment) {
  return readRanges(host)(from,to,segment);
}
