// Each reader takes a snapshot on creation. Change only the preference the
// user actually adjusted, never the other field from an older window.
const paneWidth = (() => {
  const stage=$("#stage");
  const prefix="rulegraph.mock.f16.width.v1.";
  const names=["factsWidth","docWidth"];
  const preferred={};
  let drag, persistent=true;
  function summary() {
    const label=n=>n==null ? "기본" : n+"px";
    $("#next-widths").textContent=`검증 패널 ${label(preferred.factsWidth)} · 문서 ${label(preferred.docWidth)}${persistent ? "" : " · 이번 실행만"}`;
    if (!persistent) $("#width-storage").textContent="검토용 목업 · 브라우저 저장 제한 · 이번 실행에서만 폭 기억";
  }
  function load() {
    if (!persistent) return;
    try {
      for (const name of names) {
        const value=Number(localStorage.getItem(prefix+name));
        if (Number.isSafeInteger(value) && value>0) preferred[name]=value;
        else delete preferred[name];
      }
    } catch { persistent=false; }
    summary();
  }
  function remember(name,value) {
    if (value==null) delete preferred[name];
    else preferred[name]=value;
    if (persistent) {
      try {
        if (value==null) localStorage.removeItem(prefix+name);
        else localStorage.setItem(prefix+name,String(value));
      } catch { persistent=false; }
    }
    summary();
  }
  function initial() {
    load();
    return {...preferred};
  }
  window.addEventListener("storage",ev=>{
    if (!ev.key || names.some(name=>prefix+name===ev.key)) load();
  });
  function measure(handle) {
    const paper=handle.parentElement;
    const style=getComputedStyle(paper);
    const min=parseFloat(style.getPropertyValue("--facts-min"));
    const max=paper.clientWidth-parseFloat(style.getPropertyValue("--reading-min"));
    const width=$(".facts",paper).offsetWidth;
    handle.setAttribute("aria-valuemin",min);
    handle.setAttribute("aria-valuemax",max);
    handle.setAttribute("aria-valuenow",width);
    const requested=windows.get(+handle.closest(".reader").dataset.win)?.factsWidth;
    const label=requested && requested!==width ? `${width}px 표시 · 선택한 폭 ${requested}px` : width+"px";
    handle.setAttribute("aria-valuetext",label);
    handle.title=label+" · 드래그 또는 ← →로 조절 · 더블클릭으로 기본 너비 복원";
    return {min,max,width};
  }
  function sync() {
    for(const handle of $$(".facts-divider",stage)) if (handle.offsetWidth) measure(handle);
    for(const frame of $$(".reader",stage)) documentSize(frame);
  }
  function documentSize(frame) {
    const slider=$(".width-control",frame), body=$(".markdown",frame);
    if (!slider) return;
    slider.hidden=!body;
    if (!body) return;
    const w=windows.get(+frame.dataset.win), style=getComputedStyle(body);
    const inset=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
    const limit=Math.max(1,Math.floor($(".reading",frame).clientWidth-inset));
    const min=Math.min(limit,Math.min(320,Math.max(140,limit-120)));
    const preferred=slider.preview ?? w.docWidth;
    if (preferred==null) body.style.removeProperty("max-width");
    else body.style.maxWidth=(Math.max(min,Math.min(preferred,limit))+inset)+"px";
    slider.update({min,max:limit,preferred,value:Math.round(body.getBoundingClientRect().width-inset)});
  }
  function holdPlace(frame) {
    const pane=$(".reading",frame);
    if (!pane.scrollTop) return ()=>{};
    const top=pane.getBoundingClientRect().top;
    const anchor=$$("[data-k]",pane).findLast(el=>el.getBoundingClientRect().top<=top+1);
    if (!anchor) return ()=>{};
    const y=anchor.getBoundingClientRect().top;
    return ()=>{pane.scrollTop+=anchor.getBoundingClientRect().top-y;};
  }
  stage.addEventListener("slider-value",ev=>{
    if (!ev.target.matches(".width-control")) return;
    const frame=ev.target.closest(".reader");
    const w=windows.get(+frame.dataset.win);
    const restore=holdPlace(frame);
    if (ev.detail.phase==="commit") {
      w.docWidth=ev.detail.value;
      remember("docWidth",w.docWidth);
    }
    documentSize(frame);
    restore();
    editors.get($(".md",frame))?.requestMeasure();
    paint();
  });
  function set(handle,width,restorePreferred=false) {
    const paper=handle.parentElement, frame=handle.closest(".reader");
    const w=windows.get(+frame.dataset.win);
    if (!w || (!handle.offsetWidth && !restorePreferred)) return;
    const restore=holdPlace(frame);
    const {min,max}=measure(handle);
    if (width==null) {
      delete w.factsWidth;
      paper.style.removeProperty("--facts-width");
    } else {
      w.factsWidth=restorePreferred ? width : Math.round(Math.max(min,Math.min(max,width)));
      paper.style.setProperty("--facts-width",w.factsWidth+"px");
    }
    if (handle.offsetWidth) measure(handle);
    documentSize(frame);
    restore();
    fitTabs();
    editors.get($(".md",frame))?.requestMeasure();
    paint();
  }
  stage.addEventListener("pointerdown",ev=>{
    const handle=ev.target.closest(".facts-divider");
    if (!handle || !ev.isPrimary || ev.button!==0 || drag) return;
    const frame=handle.closest(".reader"), w=windows.get(+frame.dataset.win);
    drag={handle,id:ev.pointerId,x:ev.clientX,width:measure(handle).width,prior:w.factsWidth,w,frame};
    ev.preventDefault();
    handle.focus({preventScroll:true});
    handle.classList.add("dragging");
    handle.setPointerCapture(ev.pointerId);
  });
  stage.addEventListener("pointermove",ev=>{
    if (drag?.id===ev.pointerId) set(drag.handle,drag.width+ev.clientX-drag.x);
  });
  function finish(cancel) {
    if (!drag) return;
    const {handle,id,prior,width,w,frame}=drag;
    drag=null;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    handle.classList.remove("dragging");
    if (!frame.isConnected || windows.get(w.num)!==w) return;
    if (w.factsWidth===prior) return;
    if (cancel || w.factsWidth===width) set(handle,prior,true);
    else remember("factsWidth",w.factsWidth);
  }
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) {
    window.addEventListener(type,ev=>{
      if (drag?.id===ev.pointerId) finish(type!=="pointerup");
    },true);
  }
  window.addEventListener("blur",()=>finish(true));
  stage.addEventListener("dblclick",ev=>{
    if (!ev.target.matches(".facts-divider")) return;
    set(ev.target,null);
    remember("factsWidth",null);
  });
  stage.addEventListener("keydown",ev=>{
    if (drag && ev.key==="Escape") { ev.preventDefault();finish(true);return; }
    if (!ev.target.matches(".facts-divider") || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const {min,max,width}=measure(ev.target);
    const next={ArrowLeft:width-10,ArrowRight:width+10,Home:min,End:max};
    if (!Object.hasOwn(next,ev.key)) return;
    ev.preventDefault();
    if (Math.max(min,Math.min(max,next[ev.key]))===width) return;
    set(ev.target,next[ev.key]);
    remember("factsWidth",measure(ev.target).width);
  });
  function reset(w) {
    finish(true);
    for (const name of names) remember(name,null);
    if (!w) return;
    delete w.docWidth;
    delete w.factsWidth;
    const handle=$(".facts-divider",frameOf(w.num));
    if (handle) set(handle,null,true);
  }
  return {sync,finish,documentSize,initial,reset};
})();
