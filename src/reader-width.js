import { $ } from "./common.js";
import { invoke } from "./project.js";
import "./number-slider.js";

// Preferences are sampled at creation. Responsive clamping, incoming scans
// and the other field of a write response never become user preferences.
export function installReaderWidths({preserve,notify,fitTabs}){
  const paper=$("#body"), handle=$("#reader-divider"), slider=$("#document-width");
  const pane=$(".reading"), column=$(".reader-column");
  let drag,project,preferred={};
  function remember(field,value){
    preferred[field]=value;
    const args={project,field,value};
    // Dispatch in this input event. Deferring behind a prior panel write can
    // strand a wheel change if WM_CLOSE follows immediately.
    void invoke("save_reader_width",args).catch(error=>{
      if(args.project===project)notify("폭 저장 실패 · "+String(error));
    });
  }
  function measure(){
    const width=$(".facts").offsetWidth;
    const min=220,max=Math.max(min,paper.clientWidth-340);
    const requested=preferred.panel;
    const label=requested && requested!==width ? `${width}px 표시 · 선택한 폭 ${requested}px`:width+"px";
    for(const [key,value] of Object.entries({min,max,now:width,text:label}))
      handle.setAttribute("aria-value"+key,value);
    handle.title=label+" · 드래그 또는 ← →로 조절 · 더블클릭으로 기본 너비 복원";
    return {width,min,max};
  }
  function sync(){
    measure();
    fitTabs();
    if(!pane.clientWidth)return;
    const style=getComputedStyle(pane);
    const max=Math.max(1,Math.floor(pane.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)));
    const min=Math.min(max,Math.min(320,Math.max(140,max-120)));
    const width=slider.preview ?? preferred.document;
    if(width==null) column.style.removeProperty("max-width");
    else column.style.maxWidth=Math.max(min,Math.min(width,max))+"px";
    slider.update({min,max,value:Math.round(column.getBoundingClientRect().width),preferred:width});
  }
  function panel(value){
    if(value==null)paper.style.removeProperty("--facts-width");
    else paper.style.setProperty("--facts-width",value+"px");
    sync();
  }
  function change(value){
    const {min,max}=measure();
    const next=Math.round(Math.max(min,Math.min(max,value)));
    preserve(()=>panel(next));
    return next;
  }
  slider.addEventListener("slider-value",({detail})=>{
    if(detail.phase==="commit")remember("document",detail.value);
    preserve(sync);
  });
  handle.onpointerdown=ev=>{
    if(ev.button!==0 || ev.isPrimary===false || drag)return;
    ev.preventDefault();
    drag={id:ev.pointerId,x:ev.clientX,width:measure().width};
    handle.focus({preventScroll:true});
    handle.classList.add("dragging");
    handle.setPointerCapture?.(ev.pointerId);
  };
  handle.onpointermove=ev=>{
    if(drag && ev.pointerId===drag.id)drag.next=change(drag.width+ev.clientX-drag.x);
  };
  function finish(cancel){
    if(!drag)return;
    const {id,width,next}=drag;
    drag=null;
    if(handle.hasPointerCapture?.(id))handle.releasePointerCapture(id);
    handle.classList.remove("dragging");
    if(!cancel && next!=null && next!==width && handle.offsetWidth)remember("panel",next);
    preserve(()=>panel(preferred.panel));
  }
  for(const event of ["pointerup","pointercancel","lostpointercapture"])
    window.addEventListener(event,ev=>{if(drag && drag.id===ev.pointerId)finish(event!=="pointerup");},true);
  window.addEventListener("blur",()=>finish(true));
  handle.ondblclick=()=>{
    remember("panel",null);
    preserve(()=>panel(null));
  };
  handle.onkeydown=ev=>{
    if(drag && ev.key==="Escape"){ev.preventDefault();finish(true);return;}
    if(drag || ev.ctrlKey || ev.metaKey || ev.altKey)return;
    const {width,min,max}=measure();
    const values={ArrowLeft:width-10,ArrowRight:width+10,Home:min,End:max};
    if(!Object.hasOwn(values,ev.key))return;
    ev.preventDefault();
    if(width!==Math.max(min,Math.min(max,values[ev.key])))remember("panel",change(values[ev.key]));
  };
  const observer=new ResizeObserver(sync);
  observer.observe(paper);
  observer.observe(pane);
  pane.addEventListener("reader-theme-change",sync);
  window.addEventListener("app-zoom",sync);
  window.addEventListener("pagehide",()=>observer.disconnect(),{once:true});
  return data=>{
    if(project===data.project)return sync();
    project=data.project;
    preferred={...data.readerWidths};
    panel(preferred.panel);
  };
}
