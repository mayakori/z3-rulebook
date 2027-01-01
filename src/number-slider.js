// A light-DOM control: the caller supplies a labelled range and reset button.
// Widths, windows and storage belong to the caller, not the slider.
customElements.define("rg-number-slider", class extends HTMLElement {
  connectedCallback() {
    if (this.bound) return;
    const input=this.querySelector('input[type="range"]');
    const button=this.querySelector("button");
    if (!input || !button) return;
    this.bound=true;
    this.input=input;
    this.button=button;
    this.unit=this.getAttribute("unit") || "";
    // An interaction tick is relative to the displayed value. Native range
    // step would round restored values to a grid anchored at the current min.
    const requested=Number(this.getAttribute("tick"));
    const tick=Number.isFinite(requested) && requested>0 ? requested : 0;
    const step=Number(this.getAttribute("wheel-step"));
    const wheelStep=Number.isFinite(step) && step>0 ? step : tick || Number(input.step) || 1;
    const nudge=delta=>{
      if (this.gesture) return;
      const before=input.valueAsNumber;
      input.value=before+delta;
      if (input.valueAsNumber!==before) this.emit("commit",input.valueAsNumber);
    };
    this.renderValue();
    input.addEventListener("pointerdown",e=>{
      if (e.isPrimary && e.button===0 && !input.disabled) this.begin(e.pointerId);
    });
    input.addEventListener("input",()=>{
      if (this.gesture?.cancelled) {
        input.value=this.gesture.start;
        return;
      }
      if (tick && this.gesture) {
        const {start}=this.gesture;
        const raw=input.valueAsNumber;
        if (raw!==Number(input.min) && raw!==Number(input.max))
          input.value=start+Math.round((raw-start)/tick)*tick;
        if (input.valueAsNumber===this.preview) return;
      }
      this.emit(this.gesture ? "preview" : "commit",input.valueAsNumber);
    });
    input.addEventListener("keydown",e=>{
      if (e.key==="Escape" && this.gesture) {
        e.preventDefault();
        this.cancel();
        return;
      }
      if (!tick || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || input.disabled) return;
      const direction={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1};
      if (!Object.hasOwn(direction,e.key)) return;
      e.preventDefault();
      nudge(direction[e.key]*tick);
    });
    this.addEventListener("wheel",e=>{
      if (e.defaultPrevented || !e.deltaY || e.ctrlKey || e.metaKey || e.altKey || input.disabled) return;
      e.preventDefault();
      nudge(-Math.sign(e.deltaY)*wheelStep);
    },{passive:false});
    button.addEventListener("click",()=>{
      input.value=input.defaultValue;
      this.emit("commit",null);
    });
  }
  update({min,max,value,preferred}) {
    const input=this.input;
    input.min=min;
    input.max=max;
    input.disabled=min===max;
    input.value=value;
    this.renderValue(preferred);
  }
  renderValue(preferred) {
    const input=this.input;
    const text=input.value+this.unit;
    const label=preferred!=null && preferred!==input.valueAsNumber
      ? `${text} 표시 · 선택한 값 ${preferred}${this.unit}` : text;
    input.setAttribute("aria-valuetext",label);
    input.title=label+" · 휠 ↑ 늘리기 · 휠 ↓ 줄이기";
    this.button.textContent=text;
  }
  emit(phase,value) {
    this.preview=phase==="preview" ? value : null;
    this.renderValue();
    this.dispatchEvent(new CustomEvent("slider-value",{bubbles:true,detail:{phase,value}}));
  }
  begin(id) {
    this.gesture?.events.abort();
    const events=new AbortController();
    const start=this.input.valueAsNumber;
    this.gesture={start,events};
    const end=e=>{
      if (e.pointerId!==id) return;
      const value=this.input.valueAsNumber;
      const commit=e.type==="pointerup" && value!==start && !this.gesture.cancelled;
      if (!commit) this.input.value=start;
      events.abort();
      this.gesture=null;
      this.emit(commit ? "commit" : "cancel",commit ? value : start);
    };
    const options={capture:true,signal:events.signal};
    for (const event of ["pointerup","pointercancel","lostpointercapture"])
      window.addEventListener(event,end,options);
    // An element losing focus to the thumb is not a window deactivation.
    window.addEventListener("blur",()=>{this.cancel();events.abort();this.gesture=null;},{signal:events.signal});
  }
  cancel() {
    if (!this.gesture) return;
    this.gesture.cancelled=true;
    this.input.value=this.gesture.start;
    this.emit("cancel",this.gesture.start);
  }
  disconnectedCallback() {
    this.gesture?.events.abort();
    this.gesture=null;
    this.preview=null;
  }
});
