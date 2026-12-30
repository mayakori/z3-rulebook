// Persist only in the active window. A narrow viewport may temporarily clamp
// the panes without overwriting the preferred sizes used at wider widths.
const preference = "rulegraph.panes.v1";
const canvasMinWidth = 240;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function readSizes() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(preference));
    const sizes = {};
    if (stored?.libraryHidden === true) sizes.libraryHidden = true;
    for (const name of ["left", "right", "bottom", "compactLeft"]) {
      if (Number.isFinite(stored?.[name]) && stored[name] > 0)
        sizes[name] = stored[name];
    }
    return sizes;
  } catch {
    return {};
  }
}

export function installPanes(work, widgetBlocked) {
  const frame = work.parentElement;
  const library = work.querySelector("#library");
  const inspector = work.querySelector("#rg-inspect");
  const first = work.querySelector("#library-divider");
  const last = work.querySelector("#inspector-divider");
  const toggle = frame.querySelector("#library-toggle");
  const sizes = readSizes();
  let drag = null;
  let panels = new Map();

  function save() {
    try {
      sessionStorage.setItem(preference, JSON.stringify(sizes));
    } catch {
      // Resizing also works in a window without storage.
    }
  }

  function showLibrary() {
    const hidden = !!sizes.libraryHidden;
    library.hidden = first.hidden = hidden;
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.title = hidden ? "노드 리스트 펼치기" : "노드 리스트 접기";
    toggle.setAttribute("aria-label", toggle.title);
  }

  function toggleLibrary() {
    if (drag) return;
    const active = document.activeElement;
    if (!library.hidden && (library.contains(active) || active === first))
      work.querySelector("#rg-board").focus({ preventScroll: true });
    sizes.libraryHidden = !library.hidden;
    showLibrary();
    save();
    if (!library.hidden) return layout();
    // Only the canvas should grow. Reapplying preferred sizes here would
    // also expand an inspector that was clamped by the available space.
    panels.delete(first);
    const right = panels.get(last);
    if (right?.axis === "clientX") range(right, work.clientWidth - canvasMinWidth);
  }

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
    panels = new Map([[last, right]]);
    if (!library.hidden) panels.set(first, left);
    last.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
    last.setAttribute(
      "aria-label",
      stacked ? "설명 패널 높이" : "설명 패널 너비",
    );
    last.title =
      "드래그로 " + (stacked ? "높이" : "너비") + " 조절 · 더블클릭으로 초기화";
    const leftSize = sizes[left.name] ?? library.offsetWidth;
    const rightSize =
      sizes[right.name] ??
      (stacked ? inspector.offsetHeight : inspector.offsetWidth);
    // Zero is a visibility state, never a new preferred divider position.
    if (!library.hidden) {
      range(left, space - (stacked ? 0 : right.min));
      apply(left, leftSize);
    }
    range(
      right,
      stacked
        ? height - Math.min(125, Math.floor(height * 0.45))
        : space - (left.size ?? 0),
    );
    apply(right, rightSize);
    if (!stacked && !library.hidden) range(left, space - right.size);
  }

  function resize(panel, value) {
    apply(panel, value);
    if (!library.hidden && panels.get(last).axis === "clientX") {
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
      save();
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
      save();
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
      save();
    });
  }
  window.addEventListener("blur", () => finish(true));
  showLibrary();
  new ResizeObserver(layout).observe(work);
  return { layout, toggleLibrary, dragging: () => !!drag };
}
