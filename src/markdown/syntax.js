import Markdown from "./vendor/lezer.min.js";
import F16Math from "./vendor/math.min.js";
import F16Code from "./vendor/prism.min.js";
import pele from "./vendor/pele.min.js";

export const esc = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;")
  .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");

// Treat even generated SVG as untrusted. A detached template cannot fetch
// resources. Retain static geometry and text, with no navigation or style rules.
function staticSvg(markup) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  const root = template.content.querySelector("svg");
  if (!root) throw Error("표시할 그림이 없습니다.");
  const tags = new Set(["svg","g","path","rect","line","polyline","polygon","circle","ellipse",
    "text","tspan","title","desc","defs","clipPath","linearGradient","radialGradient","stop"]);
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (!tags.has(el.localName) || el.namespaceURI !== "http://www.w3.org/2000/svg") {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      if (/^(?:on|href|src|id$|name$|tabindex|data-)|:/i.test(attr.name) ||
          /url\s*\(|image-set|src\s*\(|\\|\/\*/i.test(attr.value)) el.removeAttribute(attr.name);
    }
    // Diagram-supplied styles may describe paint, never app layout.
    if (el.hasAttribute("style")) for (const key of Array.from(el.style)) {
      if (!/^(?:--_[a-z]+|font(?:-family|-weight|-size)?|stroke(?:-width|-dasharray)?|color|fill|opacity|vertical-align|rx|ry)$/.test(key))
        el.style.removeProperty(key);
    }
  }
  return root.outerHTML;
}

// Shared syntax for the read view and CodeMirror. Keep source offsets unchanged.
// Block rules consume only complete lines; inline rules run outside fenced code.
const highlightDelimiter = {resolve:"Highlight",mark:"HighlightMark"};
const highlightColors = ["🔴","🟠","🟡","🟢","🔵","🟣"];
const blockStart = line => !line.pos && line.text.startsWith("%%") && line.text.indexOf("%%",2) < 0;
const markdownExtensions = {
  defineNodes:["Highlight","HighlightMark","Comment","InlineMath","Embed","NoteRef","InlineNote","Tag","BlockId",
    {name:"BlockComment",block:true},{name:"DisplayMath",block:true},{name:"NoteDefinition",block:true}],
  parseInline:[
    {name:"Highlight",before:"Emphasis",parse(cx,next,pos) {
      if (next !== 61 || cx.char(pos+1) !== 61) return -1;
      const left = cx.slice(pos-1,pos), right = cx.slice(pos+2,pos+3);
      return cx.addDelimiter(highlightDelimiter,pos,pos+2,/\S/.test(right),/\S/.test(left));
    }},
    {name:"InlineSpecial",before:"Link",parse(cx,next,pos) {
      if (![33,35,36,37,91,94].includes(next) || cx.hasOpenLink) return -1;
      const rest = cx.slice(pos,cx.end);
      const token = (kind,m) => m ? cx.addElement(cx.elt(kind,pos,pos+m[0].length)) : -1;
      switch (next) {
        case 33: return token("Embed",/^!\[\[[^\[\]\n]+\]\]/.exec(rest));
        case 37: return token("Comment",/^%%[^\n]*?%%/.exec(rest));
        case 36: return token("InlineMath",/^(\$\$?)(?![\s$])(?:\\.|[^$\n])+?\1(?!\d)/.exec(rest));
        case 91: return token("NoteRef",/^\[\^[^\]\n]+\]/.exec(rest));
        case 94:
          if (rest.startsWith("^[")) return token("InlineNote",/^\^\[[^\]\n]+\]/.exec(rest));
          if (!pos || /\s/.test(cx.slice(pos-1,pos))) return token("BlockId",/^\^[\w-]+(?=\s*$)/.exec(rest));
          break;
        case 35:
          if (pos && /[\p{L}\d]/u.test(cx.slice(pos-1,pos))) break;
          return token("Tag",/^#(?!\d+(?:\s|$))[\p{L}\d_/-]+/u.exec(rest));
      }
      return -1;
    }},
  ],
  parseBlock:[
    {name:"BlockComment",before:"LinkReference",endLeaf:(_,line)=>blockStart(line),
      parse(cx,line) {
        if (!blockStart(line)) return false;
        const from = cx.lineStart;
        let end = from+line.text.length, after = [];
        while (cx.nextLine()) {
          const start = cx.lineStart, close = line.text.indexOf("%%");
          end = start+line.text.length;
          if (close < 0) continue;
          const tail = line.text.slice(close+2);
          if (tail.trim()) {
            const at = start+close+2;
            after = [cx.elt("Paragraph",at,end,cx.parser.parseInline(tail,at))];
          }
          cx.nextLine();
          break;
        }
        cx.addElement(cx.elt("BlockComment",from,end,after));
        return true;
      }},
    {name:"DisplayMath",before:"LinkReference",parse(cx,line) {
      if (!/^\$\$\s*$/.test(line.text)) return false;
      const from = cx.lineStart;
      while(cx.nextLine()) if (/^\$\$\s*$/.test(line.text)) {cx.nextLine();break;}
      cx.addElement(cx.elt("DisplayMath",from,cx.prevLineEnd()));
      return true;
    }},
    {name:"NoteDefinition",before:"LinkReference",parse(cx,line) {
      const m = /^\[\^([^\]\n]+)\]:\s*/.exec(line.text);
      if (!m) return false;
      const from = cx.lineStart, at = from+m[0].length;
      let body = line.text.slice(m[0].length);
      while (/^ {2,}\S/.test(cx.peekLine() || "") && cx.nextLine()) body += "\n"+line.text;
      cx.nextLine();
      cx.addElement(cx.elt("NoteDefinition",from,cx.prevLineEnd(),[
        cx.elt("Paragraph",at,at+body.length,cx.parser.parseInline(body,at)),
      ]));
      return true;
    }},
  ],
};

function highlightStyle(text, node) {
  const at = node.from+2;
  const color = highlightColors.indexOf(text.slice(at,at+2));
  const content = text.slice(at+(color<0 ? 0 : 2),node.to-2);
  const quantity = /^[+−-]?\d{1,6}(?:\.\d{1,3})? [a-zA-Z°%]{1,5}$/.test(content);
  const cls = "highlight"+(color < 0 ? "" : " color-"+color)+(quantity ? " quantity" : "");
  return {cls,at,color};
}
function taskInfo(item,text) {
  if (item.name !== "ListItem") return;
  const bullet = item.getChild("ListMark");
  if (!bullet) return;
  const match = /^(\s+)\[([^\[\]\n])\](?=\s|$)/u.exec(text.slice(bullet.to,item.to));
  if (!match) return;
  const at = bullet.to+match[1].length+1;
  return {from:bullet.from,at,to:at+match[2].length+1,checked:match[2] !== " "};
}
function taskBox(info) {
  return `<input type="checkbox" class="task-box task-list-item-checkbox" data-task="${info.at}" aria-label="완료 전환" ${info.checked ? "checked" : ""}>`;
}

function tableLayout(node,text) {
  const divider = node.getChild("TableDelimiter");
  if (!divider) return null;
  const align = text.slice(divider.from,divider.to).trim().replace(/^\||\|$/g,"").split("|").map(raw=>{
    const s = raw.trim();
    if (!/^:?-{2,}:?$/.test(s)) return null;
    return s.endsWith(":") ? (s.startsWith(":") ? "center" : "right") : "left";
  });
  if (align.includes(null)) return null;
  const rows = [node.getChild("TableHeader"), ...node.getChildren("TableRow")].map(row=>{
    const bars = row.getChildren("TableDelimiter").map(n=>n.from);
    if (bars[0] !== row.from) bars.unshift(row.from-1);
    if (bars.at(-1) !== row.to-1) bars.push(row.to);
    const contents = row.getChildren("TableCell");
    const cells = bars.slice(1).map((end,i)=>{
      const start = bars[i]+1;
      const cell = contents.find(c=>c.from>=start && c.to<=end);
      return {from:cell?.from ?? start,to:cell?.to ?? end,cell,align:align[i]||"left"};
    });
    return {row,cells,header:row.name === "TableHeader"};
  });
  return {divider,align,rows};
}
function calloutInfo(n,text) {
  const match = /^>\s*\[!([a-zA-Z0-9_-]+)\]([+-]?)[ \t]*([^\n]*)/.exec(text.slice(n.from,n.to));
  if (!match) return;
  const key = match[1].toLowerCase();
  const families = {
    note:["note"],info:["info","todo"],tip:["tip","hint","important","summary","abstract","tldr"],
    success:["success","check","done"],warning:["warning","caution","attention","question","help","faq"],
    danger:["danger","error","failure","fail","missing","bug"],example:["example"],quote:["quote","cite"]
  };
  const family = Object.keys(families).find(k=>families[k].includes(key)) || "note";
  return {family,key,fold:match[2],title:match[3] || key[0].toUpperCase()+key.slice(1),
    headerEnd:n.from+match[0].length};
}
const langName = name => ({js:"JavaScript",javascript:"JavaScript",ts:"TypeScript",py:"Python",python:"Python",
  md:"Markdown",json:"JSON",rust:"Rust",css:"CSS",html:"HTML",sql:"SQL"})[name] || name;
function codeParts(n,text) {
  const info = n.getChild("CodeInfo"), lang = info ? text.slice(info.from,info.to).trim().split(/\s/)[0].toLowerCase() : "";
  const parts = n.getChildren("CodeText");
  return {lang,parts};
}
const diagrams = new Map();
function diagramHtml(parts,text) {
  const body=parts.map(n=>text.slice(n.from,n.to)).join("");
  if (!body.trim() || body.length>10000) return "";
  if (diagrams.has(body)) return diagrams.get(body);
  try {
    const html=`<span class="diagram">${staticSvg(pele.render(body).svg)}</span>`;
    if (diagrams.size>12) diagrams.clear();
    diagrams.set(body,html);
    return html;
  } catch { return ""; } // While the source is incomplete, keep the code readable.
}
function tokenRanges(code,lang,at) {
  const spans = [];
  function add(part) {
    if (typeof part === "string") { at+=part.length;return; }
    if (Array.isArray(part)) {part.forEach(add);return;}
    const start = at;
    add(part.content);
    if (at>start && /^[a-z-]+$/.test(part.type)) spans.push({from:start,to:at,cls:"token "+part.type});
  }
  if (lang && code.length < 16000) {
    try { add(F16Code.tokens(code,lang)); } catch { return []; }
  }
  return spans;
}
const formulas = new Map();
function mathHtml(raw) {
  const block = raw.startsWith("$$"), size = block ? 2 : 1;
  if (!raw.endsWith("$".repeat(size)) || raw.length <= 2*size) return esc(raw);
  if (formulas.has(raw)) return formulas.get(raw);
  const tex = raw.slice(size,-size).trim();
  // Self-contained SVG, no HTML package, macros that open URLs, or remote fonts.
  if (tex.length>1400 || /\\(?:require|href|html|style|cssId|class|includegraphics|url|def|newcommand)\b/.test(tex))
    return esc(raw);
  try {
    const html=`<span class="equation${block ? " display" : ""}">${staticSvg(F16Math.equation(tex,block))}</span>`;
    if (formulas.size>48) formulas.clear();
    formulas.set(raw,html);
    return html;
  } catch { return esc(raw); }
}

function footnoteIndex(tree,text,live=false) {
  const refs = new Map(), numbers = new Map(), definitions = new Map();
  tree.iterate({enter(n) {
    const raw = () => text.slice(n.from,n.to);
    if (n.name === "NoteDefinition") definitions.set(raw().split("]")[0].slice(2),n.node.firstChild);
    if (n.name === "NoteRef" || (!live && n.name === "InlineNote")) {
      const key = n.name === "InlineNote" ? n.from : raw().slice(2,-1);
      if (!numbers.has(key)) numbers.set(key,numbers.size+1);
      if (typeof key === "number") definitions.set(key,raw().slice(2,-1));
      refs.set(n.from,numbers.get(key));
    }
  }});
  return {refs,numbers,definitions};
}
const referenceBadge = n => `<sup class="ref-number" aria-label="각주 ${n}">${n}</sup>`;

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

export { markdownParser, highlightStyle, taskInfo, taskBox, tableLayout, calloutInfo,
  langName, codeParts, diagramHtml, tokenRanges, mathHtml, footnoteIndex, referenceBadge };
