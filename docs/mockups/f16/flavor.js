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
  return `<input type="checkbox" class="task-box task-list-item-checkbox" data-check="${info.at}" aria-label="완료 전환" ${info.checked ? "checked" : ""}>`;
}

function tableLayout(node,text) {
  const divider = node.getChild("TableDelimiter");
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
    const template=document.createElement("template");
    template.innerHTML=pele.render(body).svg;
    // Only the diagram is displayed. Navigation is limited to the document buttons.
    template.content.querySelectorAll("script,foreignObject,image,iframe").forEach(el=>el.remove());
    for (const a of template.content.querySelectorAll("a")) a.replaceWith(...a.childNodes);
    const html=`<div class="diagram">${template.innerHTML}</div>`;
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
  if (lang && code.length < 16000) add(F16Code.tokens(code,lang));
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
    const html=`<span class="equation${block ? " display" : ""}">${F16Math.equation(tex,block)}</span>`;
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

function headingRow(id,fragment) {
  if (!fragment) return;
  const target = fragment.split("#").at(-1).trim();
  const rows = rawText(id).split("\n").flatMap((line,i)=>{
    const match = target.startsWith("^") ? line.trimEnd().endsWith(" "+target) :
      /^#{1,6}\s/.test(line) && line.replace(/^#+\s+|\s+#+$/g,"").trim() === target;
    return match ? [firstLine[id]+i] : [];
  });
  return rows.length === 1 ? rows[0] : undefined;
}

function referenceTarget(id,raw) {
  const [path,...rest] = raw.split("#"), fragment = rest.join("#");
  const found = path ? wikiMatches(path) : [id];
  const key = found.length === 1 && found[0];
  const row = key && headingRow(key,fragment);
  return {key,row,valid:key && (!fragment || row),ambiguous:found.length > 1};
}
function inlineDocument(id,target,alias,from) {
  const {key,row,valid,ambiguous}=referenceTarget(id,target);
  if (!valid) {
    const reason = ambiguous ? "동명 문서 · 폴더 경로를 포함해 주세요." : "문서나 구절을 찾을 수 없습니다.";
    return `<span class="unresolved" data-link-at="${from}" title="${esc(target)} · ${reason}">${ic("warn")}<span>${esc(alias || target)}</span></span>`;
  }
  const title = alias || (row ? target.replace(/^#/,"") : docs[key].name);
  return docLink(key,title,from,row);
}
function renderEmbedded(id,raw,from,depth) {
  const [target,size] = raw.replaceAll("\\|","|").split("|");
  const picture = fixtureImage(target, size, "증기터빈의 회전축과 날개");
  if (picture) return picture;
  const {key,row,valid}=referenceTarget(id,target);
  if (!valid || problem(key)) return '<span class="warn">[삽입한 자료를 찾지 못했습니다]</span>';
  const link = docLink(key,docs[key].name,from,row);
  if (key === id || depth) return link;
  let body = rawText(key);
  if (row) {
    const lines = body.split("\n").slice(row-firstLine[key]);
    if (target.includes("#^")) body = lines[0];
    else {
      const level = lines[0].match(/^#+/)[0].length;
      const end = lines.findIndex((line,i)=>i && /^#+\s/.test(line) && line.match(/^#+/)[0].length <= level);
      body = lines.slice(0,end<0 ? undefined : end).join("\n");
    }
  }
  const wrapper = document.createElement("div");
  wrapper.innerHTML = renderMarkup(key,body,[],markdownParser.parse(body),{depth:1});
  // Embedded text has its own coordinates. Never pin it to a line of the parent.
  wrapper.querySelectorAll("[data-row],[data-k],input").forEach(el=>{
    for (const attr of ["data-row","data-col","data-k"]) el.removeAttribute(attr);
    if (el.matches("input")) el.disabled=true;
  });
  return `<div class="note-embed markdown-embed">${link}${wrapper.innerHTML}</div>`;
}
function fixtureImage(path,size,alt) {
  let raw;
  try {raw=decodeURIComponent(path);} catch {return;}
  if (!["증기터빈.jpg","자료/증기터빈.jpg","../자료/증기터빈.jpg"].includes(raw)) return;
  const match = /^(\d{1,4})(?:x(\d{1,4}))?$/.exec(size || "");
  const width=match ? Math.max(1,Number(match[1])) : 438;
  const ratio=match?.[2] ? width+"/"+Math.max(1,Number(match[2])) : "438/600";
  return `<img class="note-image" src="../examples/발전 설비 예시/자료/증기터빈.jpg" alt="${esc(alt)}" style="width:min(${width}px,100%);aspect-ratio:${ratio}">`;
}

// A fixed reading sample for switching colors without redrawing the document.
const paletteExample = [
  "## 출력 상한을 정한 이유",
  "발전 부지가 부족할 때도 **석유 공급망에 투자할 이유**가 남아야 한다. 같은 수의 설비를 가동할 때 [[증기터빈]]의 출력은 [[석유 발전기]]보다 ==대당 최대 5 kW== 높을 수 있다.",
  "### 경계 사례",
  "석유 발전기가 **120 kW**를 낸다면 증기터빈은 ==125 kW==까지 허용된다.",
  "> [!warning]+ 30% 강화 시 상한 초과\n> [[강화 효과|출력 강화]]를 적용하면 100 kW가 **130 kW**로 늘어나 상한을 5 kW 넘는다.",
  "### 강화율별 비교",
  "| 강화율 | 증기터빈 출력 | 상한과의 차이 |\n| :-- | --: | --: |\n| 0% | 100 kW | −25 kW |\n| 25% | 125 kW | 0 kW |\n| 30% | 130 kW | **+5 kW** |",
  "#### 계산 근거",
  "`120 + 5 = 125 kW`가 한 대의 상한이다. [[강화율별 시뮬레이션|비교표]]에서 대수가 같을 때의 출력을 확인한다.",
  "### 직접 지정한 색",
  "==🔴초과== · ==🟠경계== · ==🟡기본 출력== · ==🟢강화율== · ==🔵비교 대상== · ==🟣설계 의도==",
].join("\n\n");

// Syntax fixture only. Nothing here is added to the actual example folder.
const syntaxExample = [
  "## 출력 상한을 정한 이유",
  "기본 출력은 **100 kW**, 강화한 뒤에는 ==130 kW==다.\n상한은 ~~120 kW~~ **125 kW**다. [^cap]",
  "색 지정 예시　==🔴초과== · ==🟠상한== · ==🟡기본 출력== · ==🟢강화율== · ==🔵비교 대상== · ==🟣설계 의도==",
  "> [!warning]+ 상한을 5 kW 초과했다\n> 같은 대수에서 [[강화 효과|30% 강화]]를 적용한 결과다.",
  "### 확인할 항목",
  "- [x] 설비별 대수 확인\n- [ ] 강화 후 출력 검토",
  "%%검토 메모 · 열람할 때는 이 줄이 보이지 않는다.%%",
  "### 경계 사례",
  "| 조건 | 강화율 | 출력 |\n| :-- | :--: | --: |\n| 기본 | 0% | 100 kW |\n| [[강화 효과\\|강화]] | 30% | **130 kW** |",
  "비교식은 $100 \\times 1.3 > 120 + 5$ 이다.",
  "~~~python\nlimit = 120 + 5\nexcess = 130 - limit  # 5 kW\n~~~",
  "~~~mermaid\nflowchart LR\n  A[기본 100 kW] --> B[강화 130 kW] --> C[상한 5 kW 초과]\n~~~",
  "---",
  "> [!note]- 설비 사진\n> ![[증기터빈.jpg|180]]",
  "근거는 [[#경계 사례]]에서 다시 확인한다. #발전설비",
  "[^cap]: 석유 발전기 한 대의 출력에 5 kW를 더한다.",
].join("\n\n");
