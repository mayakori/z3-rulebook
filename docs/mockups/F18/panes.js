// Adapted from src/panes.js (562ff76) for the local mockup. Sizes live in memory only.
function installMockPanes(work, widgetBlocked) {
  const frame = work.parentElement;
  const library = work.querySelector("#library");
  const inspector = work.querySelector("#rg-inspect");
  const first = work.querySelector("#library-divider");
  const last = work.querySelector("#inspector-divider");
  const sizes = {};
  const canvasMinWidth = 240;
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
  let drag = null;
  let panels = new Map();

  function apply(panel, value) {
    panel.size = clamp(Math.round(value), panel.min, panel.max);
    frame.style.setProperty(panel.property, panel.size + "px");
    panel.handle.setAttribute("aria-valuenow", panel.size);
    panel.handle.setAttribute("aria-valuetext", panel.size + "px");
  }

  function range(panel, max) {
    panel.max = Math.max(panel.min, max);
    panel.handle.setAttribute("aria-valuemin", panel.min);
    panel.handle.setAttribute("aria-valuemax", panel.max);
  }

  function layout() {
    if (!work.clientWidth || drag) return;
    // Read the same defaults and breakpoint that style the header and panes.
    for (const name of ["--left", "--right", "--bottom"])
      frame.style.removeProperty(name);
    const style = getComputedStyle(work);
    const stacked = style.getPropertyValue("--stacked").trim() === "1";
    const height = work.clientHeight - (parseFloat(style.paddingBottom) || 0);
    const space = work.clientWidth - (stacked ? 180 : canvasMinWidth);
    const left = {
      handle: first,
      name: stacked ? "compactLeft" : "left",
      property: "--left",
      min: stacked ? 100 : 120,
      sign: 1,
      axis: "clientX",
    };
    const right = {
      handle: last,
      name: stacked ? "bottom" : "right",
      property: stacked ? "--bottom" : "--right",
      min: stacked ? Math.min(96, Math.floor(height * 0.4)) : 210,
      sign: -1,
      axis: stacked ? "clientY" : "clientX",
    };
    panels = new Map([
      [first, left],
      [last, right],
    ]);
    last.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
    last.setAttribute(
      "aria-label",
      stacked ? "하단 패널 높이" : "오른쪽 패널 너비",
    );
    last.title =
      "드래그로 " + (stacked ? "높이" : "너비") + " 조절 · 더블클릭으로 초기화";
    const leftSize = sizes[left.name] ?? library.offsetWidth;
    const rightSize =
      sizes[right.name] ??
      (stacked ? inspector.offsetHeight : inspector.offsetWidth);
    range(left, space - (stacked ? 0 : right.min));
    apply(left, leftSize);
    range(
      right,
      stacked
        ? height - Math.min(125, Math.floor(height * 0.45))
        : space - left.size,
    );
    apply(right, rightSize);
    if (!stacked) range(left, space - right.size);
  }

  function resize(panel, value) {
    apply(panel, value);
    if (panels.get(last).axis === "clientX") {
      const other = panels.get(panel.handle === first ? last : first);
      range(other, work.clientWidth - canvasMinWidth - panel.size);
    }
  }

  function finish(cancel) {
    if (!drag) return;
    const { panel, pointerId, start } = drag;
    drag = null;
    panel.handle.classList.remove("dragging");
    if (panel.handle.hasPointerCapture(pointerId))
      panel.handle.releasePointerCapture(pointerId);
    if (!cancel && panel.size !== start) {
      sizes[panel.name] = panel.size;
    }
    layout();
  }

  for (const handle of [first, last]) {
    handle.addEventListener("pointerdown", (ev) => {
      if (drag || !ev.isPrimary || ev.button !== 0) return;
      const panel = panels.get(handle);
      if (!panel) return;
      ev.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(ev.pointerId);
      drag = {
        panel,
        pointerId: ev.pointerId,
        origin: ev[panel.axis],
        start: panel.size,
      };
      handle.classList.add("dragging");
    });
    handle.addEventListener("pointermove", (ev) => {
      if (!drag || drag.pointerId !== ev.pointerId) return;
      const { panel, start, origin } = drag;
      resize(panel, start + panel.sign * (ev[panel.axis] - origin));
    });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
      handle.addEventListener(event, (ev) => {
        if (drag?.pointerId === ev.pointerId) finish(event !== "pointerup");
      });
    }
    handle.addEventListener("dblclick", () => {
      const panel = panels.get(handle);
      if (!panel) return;
      delete sizes[panel.name];
      layout();
    });
    handle.addEventListener("keydown", (ev) => {
      if (ev.defaultPrevented || ev.isComposing || widgetBlocked?.(ev)) return;
      if (ev.key === "Escape" && drag) {
        ev.preventDefault();
        finish(true);
        return;
      }
      const panel = panels.get(handle);
      if (!panel || drag || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const keys =
        panel.axis === "clientX"
          ? ["ArrowLeft", "ArrowRight"]
          : ["ArrowUp", "ArrowDown"];
      const direction = keys.indexOf(ev.key);
      let value;
      if (ev.key === "Home") value = panel.min;
      else if (ev.key === "End") value = panel.max;
      else if (direction !== -1)
        value = panel.size + panel.sign * (direction === 0 ? -8 : 8);
      else return;
      ev.preventDefault();
      resize(panel, value);
      sizes[panel.name] = panel.size;
    });
  }
  window.addEventListener("blur", () => finish(true));
  new ResizeObserver(layout).observe(work);
  layout();
  return () => {
    for (const key of Object.keys(sizes)) delete sizes[key];
    layout();
  };
}
