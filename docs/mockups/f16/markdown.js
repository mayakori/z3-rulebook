// Lezer supplies UTF-16 offsets. Convert only literal text to one-based Markdown
// positions, counted in Unicode code points, including the file header.
const originals = {}, firstLine = {};
let drafts = {};
// Let the Markdown parser recognize links in inline text only. Code, escapes
// and already-open Markdown links keep their ordinary parsing rules.
const markdownParser = Markdown.parser.configure(markdownExtensions).configure({
  defineNodes: ["WikiLink"],
  parseInline: [{
    name:"WikiLink", before:"Link",
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos+1) !== 91 || cx.hasOpenLink) return -1;
      for (let i = pos+2; i < cx.end; i++) {
        const code = cx.char(i);
        if (code === 10 || code === 91) return -1;
        if (code === 93) {
          if (cx.char(i+1) !== 93 || i === pos+2) return -1;
          return cx.addElement(cx.elt("WikiLink",pos,i+2));
        }
      }
      return -1;
    }
  }]
});

const availableIds = () => Object.keys(docs).filter(key =>
  !Object.hasOwn(trialNotes,key) || scene.value === "many");
function wikiMatches(target) {
  const ref = target.replace(/\.md$/i,"");
  return availableIds().filter(key => {
    if (target.startsWith("id:")) return key === target.slice(3);
    const path = file(key).replace(/\.md$/i,"");
    return ref === path || (!ref.includes("/") && (ref === docs[key].name || ref === path.split("/").at(-1)));
  });
}
function wikiLink(id,raw,offset) {
  const [target, ...parts] = raw.replaceAll("\\|","|").split("|");
  return inlineDocument(id,target.trim(),parts.join("|").trim(),offset);
}
for (const [id, d] of Object.entries(docs)) {
  const rows = Object.keys(d.blocks).map(Number);
  firstLine[id] = rows[0];
  originals[id] = Array.from({length: rows.at(-1) - rows[0] + 1},
    (_,i) => d.blocks[i + rows[0]] || "").join("\n");
}
function sample(id) {
  const raw = originals[id];
  if (id === "c" && source === "insert") return "> 추가된 검토 메모\n>\n> 부지와 운송 비용을 함께 검토한다.\n\n\n" + raw;
  if (id === "c" && source === "lost") return raw.replace(docs.c.blocks[19] + "\n\n", "");
  return raw;
}
const rawText = id => drafts[id] ?? sample(id);
const characters = s => Array.from(s).length;
const lost = p => !!p?.missing;
const positionText = (id, p) => {
  const run = runAt(id,p);
  const snippet = run && Array.from(run.text).slice(p.col-run.col,p.col-run.col+16).join("");
  return `${p.row}행 ${p.col}열 · ${snippet || "줄 끝"}`;
};

// Keep the rendered fragment and the positions of its visible text together.
// A second window on the same version uses the same parse.
const parsed = new Map();
function readMarkup(id) {
  const text = rawText(id);
  const previous = parsed.get(id);
  if (previous?.text !== text || previous.source !== source || previous.scene !== scene.value) {
    const runs = [];
    const tree = markdownParser.parse(text);
    const html = renderMarkup(id, text, runs, tree);
    parsed.set(id, {text, html, runs, tree, source, scene:scene.value});
  }
  return parsed.get(id);
}
function runAt(id, p) {
  return readMarkup(id).runs.find(run => run.row === p.row &&
    run.col <= p.col && p.col <= run.col + characters(run.text));
}
// Keep a point only if the line is unique or the literal suffix survives
// an insertion. Ambiguous matches stay in the list for explicit reassignment.
function relocate(point, oldLines, newLines, first) {
  if (!point) return;
  const at = point.row - first;
  const old = point.previous ?? oldLines[at];
  if (!old) return;
  const matches = newLines.flatMap((line,i) => line === old ? [i] : []);
  if (matches.length === 1) {
    point.row = first + matches[0];
    delete point.missing;
    delete point.previous;
    return;
  }
  if (!matches.length && oldLines.length === newLines.length && !point.missing) {
    const next = newLines[at] || "";
    const prefix = Array.from(old).slice(0,point.col-1).join("");
    const suffix = old.slice(prefix.length);
    if (next.startsWith(prefix) && next.endsWith(suffix) && next.length >= old.length) {
      point.col += characters(next) - characters(old);
      return;
    }
  }
  point.missing = true;
  point.previous = old;
}

// Only compare with known fixture paths. Never open a URL or read arbitrary files.
function linkedDocument(id, target) {
  let rel;
  try { rel = decodeURIComponent(target); } catch { return; }
  rel = rel.replace(/^<|>$/g,"");
  if (rel.startsWith("/") || /[:\\?#]/.test(rel)) return;
  if (!/\.md$/i.test(rel)) rel += ".md";
  const absolute = availableIds().filter(key=>file(key)===rel);
  if (absolute.length === 1) return absolute[0];
  const path = file(id).split("/").slice(0,-1);
  for (const part of rel.split("/")) {
    if (part === "..") {
      if (!path.length) return;
      path.pop();
    } else if (part !== ".") path.push(part);
  }
  const matches = availableIds().filter(key => file(key) === path.join("/"));
  return matches.length === 1 ? matches[0] : undefined;
}
// Both modes resolve exactly the same internal links and local image.
function inlineContent(id, text, n, depth = 0) {
  const {name,from,to} = n;
  if (name === "WikiLink") return wikiLink(id,text.slice(from+2,to-2),from);
  if (name === "Embed") return renderEmbedded(id,text.slice(from+3,to-2),from,depth);
  if (name === "InlineMath" || name === "DisplayMath") return mathHtml(text.slice(from,to));
  if (name === "Link") {
    const url = n.getChild("URL");
    if (!url) return null;
    const [target,...path] = text.slice(url.from,url.to).split("#");
    const key = target ? linkedDocument(id,target) : id;
    if (key) {
      const marks = n.getChildren("LinkMark");
      const title = text.slice(marks[0].to,marks[1].from);
      let fragment;
      try { fragment = decodeURIComponent(path.join("#")); } catch {return null;}
      return inlineDocument(id,"id:"+key+(fragment ? "#"+fragment : ""),title || docs[key].name,from);
    }
  }
  if (name === "Image") {
    const url = n.getChild("URL");
    const [alt,size] = text.slice(from+2,n.getChildren("LinkMark")[1]?.from).split("|");
    const image = url && fixtureImage(text.slice(url.from,url.to),size,alt);
    return image || '<span class="warn">[이미지 열기 불가]</span>';
  }
  return null;
}
function renderMarkup(id, text, runs, tree, {only,depth=0} = {}) {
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
        const col = characters(text.slice(starts[i], from)) + 1;
        const row = i + firstLine[id];
        runs.push({row,col,text:chunk});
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
    return `<pre data-k="row-${firstLine[id]+locate(n.from)}"><code>${lines.join("")}</code></pre>`;
  }
  function table(n) {
    const layout = tableLayout(n,text);
    if (!layout) return literal(n.from,n.to);
    const rows = layout.rows.map(({row,cells,header})=>{
      const tag=header ? "th" : "td";
      const html = cells.map(c=>`<${tag} style="text-align:${c.align}">${c.cell ? children(c.cell) : ""}</${tag}>`).join("");
      return `<tr data-k="row-${firstLine[id]+locate(row.from)}">${html}</tr>`;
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
    return `<${tag} class="callout callout-${info.family}" data-callout="${info.key}" ${info.fold === "+" ? "open" : ""} data-k="row-${firstLine[id]+locate(n.from)}">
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
    const row=firstLine[id]+locate(start);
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
    const embedded = inlineContent(id,text,n,depth);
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
    if (name==="Paragraph" && text.startsWith("사진 · MAN SE",from)) style="credit";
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
