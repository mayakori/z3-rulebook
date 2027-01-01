import { $, $$ } from "./common.js";
import { highlightText } from "./palette-view.js";
import { markdownBlocks, markdownHit } from "./reader-markdown.js";

const name="rulegraph-reader-find";
const blockSelector="p,h1,h2,h3,h4,h5,h6,li,pre,td,th,summary,.cm-line";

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

export function installReaderSearch({current,parts,selected,visible,navigation,position,focusBody}){
  const cache=new WeakMap();
  let session,redraw,restoreInset,bodyMatch,destination,proof;
  // Keep the index tied to the same source snapshot as the Markdown mapping.
  // Drafts replace only their own section, including in an inactive tab.
  function sections(){
    const result=new Map();
    // The original and its evidence are searchable even without any notes.
    // Inline Markdown shares its owner's ID, so index that record only once.
    const {doc}=current();
    if(doc.kind!=="note")result.set(doc.id,{doc,blocks:[]});
    for(const part of parts()){
      if(part.error || part.conflict)continue;
      const source=visible(part);
      let section=cache.get(part);
      if(!section || section.part.body!==source.body){
        const {id,name,file,kind,intro,nodes,text,contentVersion}=part;
        section={doc:{id,name,file,kind,intro,nodes,text,contentVersion},part:source,
          title:kind==="note",blocks:markdownBlocks(source)};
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
    bodyMatch=destination=null;
    if(proof?.confirmed && session && proof.element.isConnected){
      // The following click may belong to a link inside the expanded proof.
      // Restore the original reading pane without closing or moving that proof.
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
    destination=fact?.closest("button,p,.comparison,#document-title,#palette-evidence");
    const id=selected()?.id;
    const body=[],titles=[];
    let focus;
    for(const row of rows){
      const {section}=row;
      if(!section)continue;
      for(const hit of row.hits){
        if(hit.field==="name" && section.title){
          const label=$$(".doc-tab").find(el=>el.dataset.id===row.id)?.querySelector("span");
          if(label)titles.push(...titleRanges(label,hit));
          if(hit===chosen)destination=label?.closest(".doc-tab");
        }else if(hit.block!=null && row.id===id){
          const match=markdownHit(section.blocks[hit.block],hit);
          body.push(match);
          if(hit===chosen)focus=match;
        }
      }
    }
    const host=$(".markdown-host");
    if(focus){
      bodyMatch=focus;
      host.dataset.matchLine=String(focus.line);
      if(scroll)position.showMatch(focus.from);
    }
    // Repaint without editing mapped Markdown nodes or CodeMirror state.
    let follow=scroll;
    redraw=()=>{
      if(selected()?.id!==id || host!==$(".markdown-host"))return;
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
    };
    redraw();
    if(scroll && fact){
      const element=fact.closest(".proof-details");
      if(session && element)proof={element,wasOpen:element.open};
      restoreInset=revealReaderMatch(fact);
    }
    return true;
  }
  const previewing=()=>!!session && session.origin().id!==selected()?.id;
  function commit(){
    session?.commit();
    if(proof)proof.confirmed=true;
    if(bodyMatch){
      // Keep the highlights but retire the preview snapshot. Unlike a
      // statement or proof, the body now owns the user's caret and scroll.
      session=null;
      focusBody(bodyMatch.to);
      // Selecting the source can replace a rendered link or folded callout.
      redraw?.();
      return document.activeElement;
    }
    if(destination){
      if(!destination.matches("button"))destination.tabIndex=-1;
      destination.focus({preventScroll:true});
    }
  }
  return {sections,begin,reset,cancel,previewing,commit,clear,paint,origin:()=>session?.origin(),refresh:()=>redraw?.()};
}
