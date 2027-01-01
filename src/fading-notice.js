// Each surface reuses its own live region. Dropping an obsolete animation
// must not let its finish event close the replacement message.
export function fadingNotice(element) {
  let timer, animation;
  function cancel() {
    clearTimeout(timer);
    animation?.cancel();
    animation = null;
  }
  function hide() {
    cancel();
    element.hidden = true;
  }
  function fade() {
    if (element.hidden || animation) return;
    clearTimeout(timer);
    if (!element.animate) return hide();
    element.classList.add("fading");
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const current = element.animate([{opacity: 1}, {opacity: 0}], {
      duration: reduced ? 250 : 750, easing: "ease-in-out", fill: "forwards",
    });
    animation = current;
    current.onfinish = () => {
      if (animation === current) hide();
    };
  }
  function show(duration) {
    cancel();
    element.classList.remove("fading");
    element.hidden = false;
    timer = setTimeout(fade, duration);
  }
  return {show, fade, hide};
}
