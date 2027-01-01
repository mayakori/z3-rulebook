import { $, $$ } from "./common.js";
import { waitForZoom } from "./app-zoom.js";
import { readerScrollHost } from "./reader-navigation.js";
import { pointAt, relocate } from "./favorite-model.js";
import { parseMarkdown, readOffset, readRange, readRanges, sourceOffset, sourcePoint } from "./reader-markdown.js";

// Each visit keeps a position in the source and the pixel inset of that
// position in its pane. Raw scroll offsets are the fallback for blank space.
export function readerPosition({part,view,active}){
  let restore;
  const pane=()=>$(".reading"),host=()=>$(".markdown-host");
  function range(from,to=from){
    const cm=view();
    if(!cm)return readRange(host(),from,to);
    if(!Number.isInteger(from) || !Number.isInteger(to) || from<0 || to<from || to>cm.state.doc.length)return null;
    const a=cm.domAtPos(from),b=cm.domAtPos(to);
    const r=document.createRange();
    r.setStart(a.node,a.offset);
    r.setEnd(b.node,b.offset);
    return r;
  }
  function ranges(){
    const cm=view(),mapped=readRanges(host());
    return segment=>{
      const {from,to}=segment;
      if(cm && (from<cm.viewport.from || to>cm.viewport.to))return null;
      // Link and callout widgets use the exact same source spans as the
      // reading view. CodeMirror alone can only locate the whole widget.
      return mapped(from,to,segment) || (cm ? range(from,to) : null);
    };
  }
  function showMatch(from){
    const cm=view();
    if(!cm || from>=cm.viewport.from && from<=cm.viewport.to)return;
    // Bring a virtualized line into the viewport without replacing the
    // editor selection. The viewport listener repaints the resulting ranges.
    cm.dispatch({effects:cm.constructor.scrollIntoView(from,{y:"center"})});
  }
  function selection(){
    if(view()){
      const {anchor,head}=view().state.selection.main;
      return {anchor,head};
    }
    const sel=document.getSelection();
    if(!sel || sel.isCollapsed || !host().contains(sel.anchorNode) || !host().contains(sel.focusNode))return;
    const anchor=readOffset(sel.anchorNode,sel.anchorOffset),head=readOffset(sel.focusNode,sel.focusOffset);
    if(anchor!=null && head!=null)return {anchor,head};
  }
  // WebView2 shares the document selection with the input's native caret.
  // A preview may replace the entire reader while the IME owns that caret.
  const queryFocused=()=>document.activeElement===$("#palette-query");
  function clearSelection(){
    if(!queryFocused())document.getSelection()?.removeAllRanges();
  }
  function restoreSelection(position){
    const saved=position?.selection;
    if(!saved || view() || saved.anchor===saved.head || queryFocused())return;
    if(!part() || position.version!==part().contentVersion || position.id!=null && position.id!==part().id)return;
    const a=range(saved.anchor),b=range(saved.head);
    if(a && b)document.getSelection().setBaseAndExtent(a.startContainer,a.startOffset,b.startContainer,b.startOffset);
  }
  function anchor(){
    if(!pane().scrollTop || !part()?.body)return;
    const top=pane().getBoundingClientRect().top;
    const {left,width}=host().getBoundingClientRect();
    if(!width)return;
    const x=left+Math.min(18,width/2), y=top+6;
    let from;
    if(view())from=view().posAtCoords({x,y},false);
    else {
      const pos=document.caretPositionFromPoint?.(x,y);
      const r=!pos && document.caretRangeFromPoint?.(x,y);
      const node=pos?.offsetNode || r?.startContainer;
      if(host().contains(node))from=readOffset(node,pos?.offset ?? r?.startOffset);
      if(from==null){
        const el=$$(".markdown-host [data-md-from]").find(el=>el.getBoundingClientRect().bottom>top);
        if(el)from=+el.dataset.mdFrom;
      }
    }
    if(from==null)return;
    const rect=range(from)?.getBoundingClientRect?.();
    if(!rect?.height)return;
    const doc=part();
    const point=sourcePoint(doc,from);
    const runs=parseMarkdown(doc).runs;
    const run=runs.find(r=>r.from<=from && from<=r.from+r.text.length);
    return {from,inset:rect.top-top,point:run?pointAt(run,point.column-run.column,runs):null};
  }
  function capture(){
    return {reading:pane().scrollTop,left:pane().scrollLeft,top:$("#body").scrollTop,windowTop:readerScrollHost()?.scrollTop,
      statement:$("#statement").scrollTop,statementLeft:$("#statement").scrollLeft,
      factsLeft:$(".facts").scrollLeft,bodyLeft:$("#body").scrollLeft,
      facts:$(".facts").scrollTop,expanded:$$(".facts details").map(d=>d.open),
      folds:$$(".markdown-host details").map(d=>d.open),anchor:anchor(),selection:selection(),
      active:active(),version:part()?.contentVersion};
  }
  function reset(position){
    restore=null;
    const scroll=pane();
    const data=part();
    const same=data?.contentVersion===position.version;
    const a=data && position.anchor;
    let target=a?.from;
    if(!same && a) {
      const next=a.point && data.body && relocate(a.point,parseMarkdown(data).runs);
      target=next?sourceOffset(data,next):null;
    }
    if(position.expanded)$$(".facts details").forEach((d,i)=>d.open=!!position.expanded[i]);
    if(same && position.folds)$$(".markdown-host details").forEach((d,i)=>d.open=position.folds[i] ?? d.open);
    $(".facts").scrollTop=position.facts || 0;
    $(".facts").scrollLeft=position.factsLeft || 0;
    $("#statement").scrollTop=position.statement || 0;
    $("#statement").scrollLeft=position.statementLeft || 0;
    scroll.scrollLeft=position.left || 0;
    $("#body").scrollLeft=position.bodyLeft || 0;
    $("#body").scrollTop=position.top || 0;
    const outer=readerScrollHost();
    if(outer)outer.scrollTop=position.windowTop || 0;
    restoreSelection(position);
    if(!position.reading && !a){scroll.scrollTop=0;return;}
    correct(()=>{
      scroll.scrollTop=position.reading || 0;
      const rect=range(target)?.getBoundingClientRect?.();
      if(rect?.height)scroll.scrollTop+=rect.top-scroll.getBoundingClientRect().top-a.inset;
    });
  }
  function correct(fn){
    const target=restore=fn;
    fn();
    Promise.all([document.fonts?.ready,waitForZoom()]).then(()=>requestAnimationFrame(()=>{
      if(restore===target)target();
    }));
  }
  function reveal(from){
    if(!Number.isInteger(from) || from<0 || !part()?.body || from>part().body.length ||
       view() && from>view().state.doc.length)return;
    const at=range(from);
    const element=at?.startContainer.parentElement;
    for(let node=element;node && node!==host();node=node.parentElement)
      if(node.tagName==="DETAILS")node.open=true;
    if(view())view().dispatch({selection:{anchor:from},scrollIntoView:true});
    correct(()=>{
      const rect=range(from)?.getBoundingClientRect?.();
      if(rect?.height)pane().scrollTop+=rect.top-pane().getBoundingClientRect().top-pane().clientHeight/2;
      else element?.scrollIntoView?.({block:"center"});
    });
  }
  function preserve(update){
    if(!part())return update();
    const point=anchor();
    update();
    if(!point)return;
    const box=range(point.from)?.getBoundingClientRect?.();
    if(box?.height)pane().scrollTop+=box.top-pane().getBoundingClientRect().top-point.inset;
  }
  const cancel=()=>{restore=null;};
  for(const event of ["pointerdown","wheel","touchstart","keydown","beforeinput"])
    window.addEventListener(event,cancel,true);
  $("#body").addEventListener("load",ev=>{
    if(ev.target.closest(".markdown-host") && !ev.target.matches(".cm-widgetBuffer"))restore?.();
  },true);
  return {capture,ranges,reset,selection,clearSelection,restoreSelection,preserve,reveal,showMatch,cancel};
}
