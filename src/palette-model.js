// The title bar is shared. A reader supplies just its current document.
// Each matched offset is relative to the original, unmodified string.
const initials = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const clusters = {
  ㄳ:"ㄱㅅ", ㄵ:"ㄴㅈ", ㄶ:"ㄴㅎ", ㄺ:"ㄹㄱ", ㄻ:"ㄹㅁ", ㄼ:"ㄹㅂ",
  ㄽ:"ㄹㅅ", ㄾ:"ㄹㅌ", ㄿ:"ㄹㅍ", ㅀ:"ㄹㅎ", ㅄ:"ㅂㅅ",
};
// Normalize only a query made of consonants. Keep the field and history
// exactly as typed, and preserve tense initials such as ㄲ and ㅆ.
function initialKey(text) {
  if (!/^[ㄱ-ㅎᄀ-ᄒ]+$/u.test(text)) return "";
  return text.replace(/[ㄱ-ㅎᄀ-ᄒ]/gu, c => clusters[c] || initials[c.charCodeAt(0)-0x1100] || c);
}
export const singleInitial = text => initialKey(normalize(text)).length===1;
const syllable = c => /[가-힣]/.test(c)
  ? initials[Math.floor((c.charCodeAt(0)-44032)/588)] : c;
export const normalize = text => text.toLowerCase().replace(/\s+/gu, "");
const collator = new Intl.Collator("ko");

function match(text, field, needle, initial) {
  if (!text) return [];
  const title = field === "name" || field === "heading";
  if (initial && !title) return [];
  const chars = [...text];
  const offsets = [];
  let folded = "";
  for (const [i, c] of chars.entries()) {
    const part = normalize(initial ? syllable(c) : c);
    folded += part;
    for (let j=0; j<part.length; j++) offsets.push(i);
  }
  const rows = [];
  function add(rank, indices) {
    rows.push({rank, field, text, indices: [...new Set(indices.map(i=>offsets[i]))]});
  }
  function continuous(q, partial) {
    for (let i=folded.indexOf(q); i>=0; i=folded.indexOf(q,i+q.length)) {
      add(partial ? (title ? 4 : 5) : !title ? 3 : folded===q ? 0 : i===0 ? 1 : 2,
        Array.from({length:q.length},(_,k)=>i+k));
    }
  }
  continuous(needle,false);
  if (!rows.length && /^[가-힣]{3,}$/.test(needle)) continuous(needle.slice(0,-1),true);
  if (!rows.length && !initial && needle.length>1) {
    // Ordered subsequence, confined to a single field. Never interpret a number.
    const found=[];
    for (let i=0; i<folded.length && found.length<needle.length; i++)
      if (folded[i]===needle[found.length]) found.push(i);
    if (found.length===needle.length) {
      // Keep the earliest end, then tighten the span backwards. In
      // "100 kW × 1.3 = 130 kW", 13kW belongs to the final number.
      for (let i=found.length-2; i>=0; i--)
        found[i]=folded.lastIndexOf(needle[i],found[i+1]-1);
      add(6 + found.at(-1)-found[0]-found.length+1 + found[0]/folded.length, found);
    }
  }
  return rows;
}

export function findTargets({docs, report, mode, hidden=new Set(), placed=new Set(), composing=false, sections}, text) {
  const raw = normalize(text);
  const key = initialKey(raw);
  const initial = key.length >= 2 || (composing && key.length===1);
  const needle = initial ? key : raw;
  if (!needle && !["add","remove"].includes(mode)) return [];
  const byId = new Map(docs.filter(d=>!d.conflict).map(d=>[d.id,d]));
  const equations = new Map();
  for (const issue of report?.issues || []) {
    if (!issue.evidence || !/[=<>≤≥×]/.test(issue.evidence)) continue;
    for (const id of issue.targets) {
      if (!equations.has(id)) equations.set(id, new Set());
      equations.get(id).add(issue.evidence);
    }
  }
  const rows=[];
  for (const d of byId.values()) {
    const node = d.kind==="node";
    const section = mode==="find" ? sections?.get(d.id) : null;
    const note = section && d.kind==="note";
    if (!node && !note && !["relation","definition"].includes(d.kind)) continue;
    const ids = node ? [d.id] : note ? [] : d.nodes;
    if (mode!=="find" && (hidden.has(d.id) || !ids.length ||
        ids.some(id=>hidden.has(id) || byId.get(id)?.kind!=="node"))) continue;
    if (mode==="remove" && (!node || !placed.has(d.id))) continue;
    const hits = !needle ? [] : [
      ...match(d.name,"name",needle,initial),
      ...match(node ? (mode==="find" ? d.intro?.definition : "") : d.text,"text",needle,initial),
      ...[...(equations.get(d.id)||[])].flatMap(t=>match(t,"formula",needle,initial)),
      ...(section?.blocks.flatMap((block,i) =>
        match(block.text,block.heading ? "heading" : "body",needle,initial)
          .map(hit=>({...hit,block:i}))) || []),
    ].sort((a,b)=>a.rank-b.rank);
    if (needle && !hits.length) continue;
    const kind=node ? "노드" : note ? "세부 문서" : d.kind==="relation" ? "관계 명제" : "정의 명제";
    rows.push({id:d.id,doc:d,ids,kind,hits,section,rank:hits[0]?.rank ?? (node ? 0 : 1),
      context:node || note ? d.file : ids.map(id=>byId.get(id)?.name || id).join(" · ")});
  }
  const counts = new Map();
  for (const r of rows) {
    r.key=JSON.stringify([r.kind,r.doc.name,r.context]);
    counts.set(r.key,1+(counts.get(r.key) || 0));
  }
  for (const r of rows) if(counts.get(r.key)>1) r.context=r.doc.file;
  return rows.sort((a,b)=>a.rank-b.rank || collator.compare(a.doc.name,b.doc.name) ||
    (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
}

export const emptySearch = () => ({version:1,paused:false,items:[],commands:[]});

export function recordSearch(history, text, command, at=Date.now()) {
  if (history.paused) return history;
  let { items, commands } = history;
  if (command) commands=[{id:command,at},...commands.filter(c=>c.id!==command)].slice(0,16);
  text = text.trim();
  if (text && text.length<=1024) {
    const key=normalize(text);
    items=[{text,at},...items.filter(r=>normalize(r.text)!==key)].slice(0,100);
  }
  return {...history,items,commands};
}

export function commandRows(history, available, text) {
  const key=normalize(text);
  const options=available.filter(r=>normalize(r.group+r.name).includes(key));
  const used=history.commands.map(c=>{
    const item=options.find(r=>r.command===c.id);
    return item && {...item,at:c.at};
  }).filter(Boolean);
  const other=options.filter(r=>!used.some(u=>r.command===u.command));
  if (key) return [...used,...other];
  const rows=[...history.items.map(r=>({...r,previous:true})),...used].sort((a,b)=>b.at-a.at);
  if (rows.length) {
    rows[0].section="최근에 사용한 항목";
    if (other.length) other[0]={...other[0],section:"기타 명령",divider:true};
  }
  return [...rows,...other];
}
