// Keep the native select's keyboard, focus and accessible option semantics.
// A wheel gesture over the field changes the choice without taking focus.
class RulegraphChoice extends HTMLElement {
  constructor() {
    super();
    let last = 0, direction = 0;
    this.addEventListener("wheel", event => {
      const field = this.querySelector("select");
      if (!field || field.disabled || event.defaultPrevented || !event.deltaY ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.target.closest("option") || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      event.stopPropagation();
      const step = Math.sign(event.deltaY);
      // Coalesce the small pixel events in a touchpad swipe. Discrete wheel
      // notches and a reversal still take effect immediately.
      const tail = !event.deltaMode && Math.abs(event.deltaY) < 40 &&
        step === direction && event.timeStamp - last < 100;
      last = event.timeStamp;
      direction = step;
      if (tail) return;
      const choices = [...field.options].filter(o => !o.disabled && !o.hidden);
      if (!choices.length) return;
      const current = choices.findIndex(o => o.selected);
      const next = choices[(current + step + choices.length) % choices.length];
      if (next.selected) return;
      field.selectedIndex = next.index;
      field.dispatchEvent(new Event("input", {bubbles:true}));
      field.dispatchEvent(new Event("change", {bubbles:true}));
    }, { passive:false });
  }
}

if (!customElements.get("rg-choice")) customElements.define("rg-choice", RulegraphChoice);
