import { $, $$ } from "./common.js";
import { highlightText } from "./palette-view.js";
import { markdownBlocks, markdownHit } from "./reader-markdown.js";

const name="rulegraph-reader-find";
const blockSelector="p,h1,h2,h3,h4,h5,h6,li,pre,td,th,summary,.cm-line";

function overlap(a,b){
  const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top);
  const right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom);
  if(left<right && top<bottom)return {left,top,right,bottom};
}

// Cache only live DOM references between redraws. A single initial can
// highlight every syllable, even within one long, wrapped text node.
function matchGroups(){
  const ranges=globalThis.CSS?.highlights?.get(name) || [];
  const groups=[[null,$$("mark.palette-hit")]],size=64;
  for(const [node,hits] of Map.groupBy(ranges,r=>r.startContainer===r.endContainer ? r.startContainer : null)){
    if(!node || hits.length<=size){
      groups.push([node?.parentElement,hits]);
      continue;
    }
    for(let i=0;i<hits.length;i+=size){
      const batch=hits.slice(i,i+size),span=document.createRange();
      span.setStart(node,Math.min(...batch.map(r=>r.startOffset)));
      span.setEnd(node,Math.max(...batch.map(r=>r.endOffset)));
      groups.push([span,batch]);
    }
  }
  return groups;
}

// The palette itself paints an opaque background behind the list. Mask both
// in one layer so hit testing, focus and the caption stay unchanged.
function readerMatchMask(){
  const host=$("#command-palette"),popup=$("#palette-popup"),list=$("#palette-results");
  const count=$("#palette-count"),label=document.createRange();
  $("svg > defs").insertAdjacentHTML("beforeend",`<mask id="reader-find-mask" maskContentUnits="objectBoundingBox"
    style="forced-color-adjust:none"><rect width="1" height="1" fill="white"/>
    <path fill="#333" stroke="#aaa" stroke-width="4" stroke-linejoin="round" paint-order="stroke"/></mask>`);
  const path=$("#reader-find-mask path");
  let frame,groups;
  function clear(){
    if(frame)cancelAnimationFrame(frame);
    frame=null;
    groups=null;
    count.style.removeProperty("text-align");
    host.style.removeProperty("mask-image");
  }
  function* candidates(menu){
    for(const [source,hits] of groups??=matchGroups()){
      const bounds=source?.getBoundingClientRect?.();
      if(!bounds?.height || bounds.bottom>menu.top && bounds.top<menu.bottom)yield* hits;
    }
  }
  function draw(){
    frame=null;
    const box=host.getBoundingClientRect(),menu=popup.getBoundingClientRect();
    if(popup.hidden || !box.width || !box.height)return clear();
    // Project both alignments from the same measurements to avoid flipping
    // the count back and forth as the highlights move behind it.
    label.selectNodeContents(count);
    const text=label.getBoundingClientRect?.(),bar=count.getBoundingClientRect();
    const width=text && text.width+parseFloat(getComputedStyle(count).paddingLeft)+2;
    let startCovered=false,endCovered=false;
    let d="";
    const clips=new Map();
    for(const hit of candidates(menu)){
      for(const line of hit.getClientRects?.() || []){
        let area=overlap(line,menu);
        // Client rects include scrolled-out lines and truncated tab labels.
        for(let el=(hit.startContainer || hit).parentElement;area && el;el=el.parentElement){
          if(!clips.has(el))clips.set(el,/auto|scroll|hidden|clip/.test(getComputedStyle(el).overflow)
            && el.getBoundingClientRect());
          if(clips.get(el))area=overlap(area,clips.get(el));
        }
        if(!area)continue;
        const {left,top,right,bottom}=area;
        if(text && top<text.bottom && bottom>text.top){
          startCovered ||= left<bar.left+width;
          endCovered ||= right>bar.right-width;
        }
        d+=`M${left-box.left} ${top-box.top}h${right-left}v${bottom-top}H${left-box.left}Z`;
      }
    }
    count.style.textAlign=startCovered && !endCovered ? "end" : "";
    if(!d)return host.style.removeProperty("mask-image");
    path.setAttribute("transform",`scale(${1/box.width} ${1/box.height})`);
    path.setAttribute("d",d);
    host.style.maskImage="url(#reader-find-mask)";
  }
  function schedule(event){
    if(!frame && !popup.hidden && event?.target!==list)frame=requestAnimationFrame(draw);
  }
  const observer=new ResizeObserver(schedule);
  for(const el of [host,$("#statement"),$("#body"),$(".reading"),$(".markdown-host")])observer.observe(el);
  window.addEventListener("scroll",schedule,true);
  window.addEventListener("app-zoom",schedule);
  window.addEventListener("pagehide",()=>{
    clear();
    observer.disconnect();
    window.removeEventListener("scroll",schedule,true);
    window.removeEventListener("app-zoom",schedule);
  },{once:true});
  return {refresh(){groups=null;schedule();},clear};
}

// A matched line can be much further down than its paragraph. A short
// document may need temporary room above its first line while the list is open.
function revealReaderMatch(element,location=element){
  const pane=element.closest(".reading,.facts,#statement");
  if(!pane)return;
  // The original is a fixed row. Only scroll a long statement internally.
  if(pane.id==="statement"){
    const nearest={block:"nearest",inline:"nearest",behavior:"instant",container:"nearest"};
    // A linked name has its own clipped label inside the scrolling row.
    element.closest(".doc-link")?.scrollIntoView?.(nearest);
    element.scrollIntoView?.(nearest);
    return;
  }
  for(let node=element;node && node!==pane;node=node.parentElement)
    if(node.tagName==="DETAILS")node.open=true;
  element.scrollIntoView?.({block:"center",inline:"nearest",behavior:"instant"});
  const line=()=>location.getClientRects?.()[0] || location.getBoundingClientRect?.();
  if(!line()?.height)return;
  for(const el of [element,pane]){
    const box=el.getBoundingClientRect(),point=line();
    if(point.left<box.left || point.right>box.right)el.scrollLeft+=point.left-box.left-box.width/2;
  }
  const point=line(),box=pane.getBoundingClientRect();
  const popup=$("#palette-popup");
  const menu=!popup.hidden && popup.getBoundingClientRect();
  const covered=menu && point.left<menu.right && point.right>menu.left;
  const top=covered ? Math.max(box.top,menu.bottom+4) : box.top;
  pane.scrollTop+=(point.top+point.bottom-top-box.bottom)/2;
  const gap=top-line().top;
  if(covered && gap>0 && pane.scrollTop===0){
    const saved=pane.style.paddingTop;
    pane.style.paddingTop=(parseFloat(getComputedStyle(pane).paddingTop) || 0)+Math.ceil(gap)+"px";
    pane.scrollTop=0;
    return ()=>{pane.style.paddingTop=saved;};
  }
}

// Title offsets count Unicode code points. A DOM range counts UTF-16 units.
function titleRanges(el,hit){
  const offsets=[0],ranges=[];
  for(const ch of hit.text)offsets.push(offsets.at(-1)+ch.length);
  const {indices}=hit;
  for(let i=0;i<indices.length;){
    const start=indices[i++];
    while(indices[i]===indices[i-1]+1)i++;
    const range=document.createRange();
    range.setStart(el.firstChild,offsets[start]);
    range.setEnd(el.firstChild,offsets[indices[i-1]+1]);
    ranges.push(range);
  }
  return ranges;
}

// A formatted comparison preserves source offsets on the visible parts.
// Keep the search index and match count tied to the original report.
function highlightComparison(el,hits,chosen){
  const parts=[...el.querySelectorAll("[data-from]")].map(part=>{
    const from=Number(part.dataset.from);
    return {part,from,to:from+Number(part.dataset.length)};
  });
  // A hit spanning an omitted operator belongs in the full report. Never
  // mark a partial match in the summary or count the report a second time.
  const visible=hits.filter(hit=>hit.indices.every(i=>parts.some(p=>i>=p.from && i<p.to)));
  let destination;
  for(const {part,from,to} of parts){
    let selected;
    const mapped=[];
    for(const hit of visible){
      const indices=hit.indices.filter(i=>i>=from && i<to).map(i=>i-from);
      if(!indices.length)continue;
      const local={text:part.textContent,indices};
      mapped.push(local);
      if(hit===chosen && hit.indices[0]>=from)selected=local;
    }
    if(mapped.length)destination=highlightText(part,mapped,selected) || destination;
  }
  if(hits.includes(chosen) && !visible.includes(chosen)){
    const raw=$$(".proof-details .incident > p").find(p=>p.textContent===chosen.text);
    if(raw)return highlightText(raw,[chosen],chosen);
  }
  return destination;
}

// Only the original, the node's own definition and actual comparisons are
// indexed. Other documents named in the evidence are not search targets.
function paintFacts(rows,chosen){
  const hits=rows.filter(row=>!row.section?.title).flatMap(row=>row.hits).filter(hit=>hit.block==null);
  let destination;
  for(const [field,selector] of [["name","#document-title"],["text","#statement .original,.facts > .line > .value + p"],
      ["formula",".facts .verdict .comparison"]]){
    for(const el of $$(selector)){
      const original=el.dataset.evidence;
      const local=hits.filter(hit=>hit.field===field && hit.text===(original || el.textContent));
      const paint=original ? highlightComparison : highlightText;
      if(local.length)destination=paint(el,local,chosen) || destination;
    }
  }
  if(!destination && hits.includes(chosen)){
    const box=document.createElement("div");
    box.id="palette-evidence";
    box.textContent=chosen.text;
    $(".facts").prepend(box);
    destination=highlightText(box,[chosen],chosen);
  }
  return destination;
}

export function installReaderSearch({parts,selected,visible,navigation,position}){
  const cache=new WeakMap();
  let session,redraw,restoreInset,bodyMatch,proof,mask;
  // Keep the index tied to the same source snapshot as the Markdown mapping.
  // Drafts replace only their own section, including in an inactive tab.
  function sections(){
    const result=new Map();
    for(const [index,part] of parts().entries()){
      if(part.error || part.conflict)continue;
      const source=visible(part);
      let section=cache.get(part);
      if(!section || section.part.body!==source.body){
        const {id,name,file,kind,intro,nodes,text,contentVersion}=part;
        section={doc:{id,name,file,kind,intro,nodes,text,contentVersion},part:source,
          title:index!==0,blocks:markdownBlocks(source)};
        cache.set(part,section);
      }
      result.set(part.id,section);
    }
    return result;
  }
  function begin(previous){
    // Tab can pause a search in Codex. Keep the original selection until
    // the palette closes, even if the reader was remounted in the meantime.
    session??=navigation.search(previous);
  }
  function clear(){
    redraw=null;
    mask?.clear();
    bodyMatch=false;
    if(proof?.confirmed && session && proof.element.isConnected){
      // Pointerdown dismisses the palette before a link receives its click.
      // Preserve the confirmed proof, including any scroll after Enter,
      // without moving the reader's original body selection or position.
      const {expanded,facts,factsLeft}=position.capture();
      Object.assign(session.origin(),{expanded,facts,factsLeft});
    }else if(proof && !proof.wasOpen)proof.element.open=false;
    proof=null;
    globalThis.CSS?.highlights?.delete(name);
    $(".markdown-host")?.removeAttribute("data-match-line");
    restoreInset?.();
    restoreInset=null;
  }
  function reset(){
    if(session?.show())position.reset(session.origin());
  }
  function cancel(){
    const page=session?.origin();
    const target=session?.focus();
    session=null;
    return {target,restoreSelection:()=>position.restoreSelection(page)};
  }
  function paint(results,chosen,scroll){
    const rows=results.filter(row=>row.doc && !row.disabled);
    const current=rows.find(row=>row.hits.includes(chosen));
    if(!current)return false;
    if(session){
      const tab=chosen.block!=null || current.section?.title ? current.id : undefined;
      if(!session.show(tab))return false;
      if(scroll)position.cancel();
    }
    const fact=paintFacts(rows,chosen);
    const id=selected().id;
    const body=[],titles=[];
    let focus;
    for(const row of rows){
      const {section}=row;
      if(!section)continue;
      for(const hit of row.hits){
        if(hit.field==="name" && section.title){
          const label=$$(".doc-tab").find(el=>el.dataset.id===row.id)?.querySelector("span");
          if(label)titles.push(...titleRanges(label,hit));
        }else if(hit.block!=null && row.id===id){
          const match=markdownHit(section.blocks[hit.block],hit);
          body.push(match);
          if(hit===chosen)focus=match;
        }
      }
    }
    const host=$(".markdown-host");
    if(focus){
      bodyMatch=true;
      host.dataset.matchLine=String(focus.line);
      if(scroll)position.showMatch(focus.from);
    }
    // Repaint without editing mapped Markdown nodes or CodeMirror state.
    let follow=scroll;
    redraw=()=>{
      if(selected().id!==id || host!==$(".markdown-host"))return;
      const paint=globalThis.CSS?.highlights && new Highlight();
      for(const range of titles)paint?.add(range);
      const rangeFor=body.length && position.ranges();
      let location;
      for(const match of body){
        for(const segment of match.segments){
          const range=rangeFor(segment);
          if(!range)continue;
          const el=range.startContainer.parentElement;
          if(paint)paint.add(range);
          else el?.classList.add("palette-found");
          if(focus===match)location??=range;
        }
      }
      if(paint?.size)CSS.highlights.set(name,paint);
      else globalThis.CSS?.highlights?.delete(name);
      if(follow && location){
        follow=false;
        const el=location.startContainer.parentElement;
        restoreInset=revealReaderMatch(el.closest(blockSelector) || el,location);
      }
      (mask??=readerMatchMask()).refresh();
    };
    redraw();
    if(scroll && fact){
      const element=fact.closest(".proof-details");
      if(session && element)proof={element,wasOpen:element.open};
      restoreInset=revealReaderMatch(fact);
    }
    return true;
  }
  const previewing=()=>!!session && session.origin().id!==selected().id;
  function commit(){
    session?.commit(bodyMatch);
    if(proof)proof.confirmed=true;
  }
  return {sections,begin,reset,cancel,previewing,commit,clear,paint,refresh:()=>redraw?.()};
}
