// Main, reader and link completion use the same field matcher and ranking.
// Each matched index counts code points in the original, unmodified string.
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
export function compareTargets(a,b) {
  return a.rank-b.rank || collator.compare(a.doc.name,b.doc.name) ||
    (a.id<b.id ? -1 : a.id>b.id ? 1 : 0);
}
const dubeolsik = {
  r:"ㄱ", R:"ㄲ", s:"ㄴ", e:"ㄷ", E:"ㄸ", f:"ㄹ", a:"ㅁ", q:"ㅂ", Q:"ㅃ",
  t:"ㅅ", T:"ㅆ", d:"ㅇ", w:"ㅈ", W:"ㅉ", c:"ㅊ", z:"ㅋ", x:"ㅌ", v:"ㅍ", g:"ㅎ",
};

// Translate consonant keys only for matching. Retain the literal query
// for English names, units, the input field, and search history.
function keyboardInitials(text) {
  if (!/[a-z]/i.test(text)) return [];
  const compact=text.replace(/\s+/gu,"");
  const keys=new Set();
  for (const spelling of [compact, compact.toLowerCase()]) {
    const converted=initialKey(spelling.replace(/[a-z]/gi, c=>dubeolsik[c] || dubeolsik[c.toLowerCase()] || c));
    if (converted.length>=2) keys.add(converted);
  }
  return [...keys];
}

const isTitle=field=>field==="name" || field==="heading";
function fieldMatches(text, field, needle, initial, all) {
  if (!text || !needle) return [];
  const title = isTitle(field);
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
    for (let i=folded.indexOf(q); i>=0; i=folded.indexOf(q,i+(all ? 1 : q.length))) {
      add(partial ? (title ? 4 : 5) : !title ? 3 : folded===q ? 0 : i===0 ? 1 : 2,
        Array.from({length:q.length},(_,k)=>i+k));
    }
  }
  continuous(needle,false);
  if (!rows.length && /^[가-힣]{3,}$/.test(needle)) continuous(needle.slice(0,-1),true);
  if (!rows.length && !initial && needle.length>1) {
    // Ordered subsequence, confined to a single field. Never interpret a number.
    let start=0;
    do {
      const found=[];
      for (let i=start; i<folded.length && found.length<needle.length; i++)
        if (folded[i]===needle[found.length]) found.push(i);
      if (found.length!==needle.length) break;
      // Keep the earliest end, then tighten the span backwards. In
      // "100 kW × 1.3 = 130 kW", 13kW belongs to the final number.
      for (let i=found.length-2; i>=0; i--)
        found[i]=folded.lastIndexOf(needle[i],found[i+1]-1);
      add(6 + found.at(-1)-found[0]-found.length+1 + found[0]/folded.length, found);
      start=found[0]+1;
    } while (all && start<folded.length);
  }
  return rows;
}

// Compile once per input. Only the original spelling retains Shift for
// Dubeolsik. The cache key keeps equivalent edits (such as a space) stable.
export function searchQuery(text, {composing=false, all=false, bodyInitials=false}={}) {
  const raw = normalize(text);
  const key = initialKey(raw);
  const initial = key.length >= 2 || (composing && key.length===1);
  const needle = initial ? key : raw;
  const alternates=keyboardInitials(text);
  function match(value,field) {
    const initialsAllowed=isTitle(field) || (bodyInitials && field==="body");
    if (initial && !initialsAllowed) return [];
    const hits=fieldMatches(value,field,needle,initial,all);
    if (initialsAllowed) {
      for (const [i,alt] of alternates.entries()) {
        for (const hit of fieldMatches(value,field,alt,true,all)) {
          // Literal matches (ranks 0–3) precede alternate keyboard spellings.
          hits.push({...hit,rank:3.1+(hit.rank+i*3)/10});
        }
      }
    }
    return hits;
  }
  function rank(docs, candidate) {
    const rows=[];
    for (const doc of docs) {
      const row=candidate(doc,match);
      if (!row || (needle && !row.hits.length)) continue;
      row.hits.sort((a,b)=>a.rank-b.rank);
      rows.push({...row,doc,id:doc.id,rank:row.hits[0]?.rank ?? row.rank ?? 0});
    }
    return rows.sort(compareTargets);
  }
  return {normalized:raw,key:JSON.stringify([needle,initial,alternates]),hasAlternates:alternates.length>0,match,rank};
}

export function findTargets({docs, report, mode, hidden=new Set(), placed=new Set(), composing=false, sections, nodes=[]}, text) {
  const reader=mode==="find" && !!sections;
  const query=searchQuery(text,{composing,all:reader,bodyInitials:reader});
  if (!query.normalized && !["add","remove"].includes(mode)) return [];
  const byId = new Map(docs.filter(d=>!d.conflict).map(d=>[d.id,d]));
  // The reader supplies participating nodes for labels, not as extra targets.
  const names = new Map(nodes.filter(d=>!d.conflict).map(d=>[d.id,d.name]));
  const equations = new Map();
  for (const issue of report?.issues || []) {
    if (!issue.evidence || !/[=<>≤≥×]/.test(issue.evidence)) continue;
    for (const id of issue.targets) {
      if (!equations.has(id)) equations.set(id, new Set());
      equations.get(id).add(issue.evidence);
    }
  }
  const rows=query.rank(byId.values(),(d,search)=>{
    const node = d.kind==="node";
    const section = mode==="find" ? sections?.get(d.id) : null;
    const note = section && d.kind==="note";
    if (!node && !note && !["relation","definition"].includes(d.kind)) return;
    const ids = node ? [d.id] : note ? [] : d.nodes;
    if (mode!=="find" && (hidden.has(d.id) || !ids.length ||
        ids.some(id=>hidden.has(id) || byId.get(id)?.kind!=="node"))) return;
    if (mode==="remove" && (!node || !placed.has(d.id))) return;
    const hits = [
      ...search(d.name,"name"),
      ...(section?.primaryTitle && section.primaryTitle!==d.name
        ? search(section.primaryTitle,"name").map(hit=>({...hit,tabTitle:true})) : []),
      ...search(node ? (mode==="find" ? d.intro?.definition : "") : d.text,"text"),
      ...[...(equations.get(d.id)||[])].flatMap(t=>search(t,"formula")),
      ...(section?.blocks.flatMap((block,i) =>
        search(block.text,block.heading ? "heading" : "body")
          .map(hit=>({...hit,block:i,line:block.positions?.[hit.indices[0]]?.line ?? block.line}))) || []),
    ];
    const kind=node ? "노드" : note ? "세부 문서" : d.kind==="relation" ? "관계 명제" : "정의 명제";
    return {ids,kind,hits,section,rank:node ? 0 : 1,
      context:node || note ? d.file : ids.map(id=>names.get(id) || byId.get(id)?.name || "연결 노드 미확인").join(" · ")};
  });
  const counts = new Map();
  for (const r of rows) {
    r.key=JSON.stringify([r.kind,r.doc.name,r.context]);
    counts.set(r.key,1+(counts.get(r.key) || 0));
  }
  for (const r of rows) if(counts.get(r.key)>1) r.context=r.doc.file;
  // In a reader each location is selectable. In the main window keep one
  // result per object so a placement can still be confirmed only once.
  if (!reader) return rows;
  const locations=rows.flatMap(row=>row.hits.map((hit,occurrence)=>({
    ...row, hits:[hit], occurrence, occurrences:row.hits.length,
  })));
  // A single tab can contain both the literal English spelling and Korean
  // initials. Its alternate hits must follow literal hits in every other tab.
  if (query.hasAlternates) locations.sort((a,b)=>a.hits[0].rank-b.hits[0].rank);
  return locations;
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
