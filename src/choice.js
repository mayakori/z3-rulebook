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
      const current = choices.findIndex(o => o.selected);
      // At either end consume the wheel without scrolling the parent panel
      // or emitting an input/change for a value that did not change.
      const next = choices[current + step];
      if (!next) return;
      field.selectedIndex = next.index;
      field.dispatchEvent(new Event("input", {bubbles:true}));
      field.dispatchEvent(new Event("change", {bubbles:true}));
    }, { passive:false });
  }
}

// One control for the desktop inspector and the file:// preview. The host
// supplies the current sort and owns how its rows are reordered.
class RulegraphClaimSort extends RulegraphChoice {
  connectedCallback() {
    if (this.firstElementChild) return;
    const field = document.createElement("select");
    field.id = this.getAttribute("control-id") || "";
    field.setAttribute("aria-label", "관련 명제 정렬");
    field.title = "관련 명제 정렬 · 휠로 변경";
    for (const [value, label] of [
      ["status", "상태순"], ["name", "이름순"], ["modified", "최근 수정순"], ["created", "추가순"],
    ]) field.add(new Option(label, value));
    this.append(field);
  }
}

if (!customElements.get("rg-choice")) customElements.define("rg-choice", RulegraphChoice);
if (!customElements.get("rg-claim-sort")) customElements.define("rg-claim-sort", RulegraphClaimSort);
