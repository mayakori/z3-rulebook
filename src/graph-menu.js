import { root, shortcuts } from "./common.js";

// The SVG paths are cubic curves. Cache a polyline at subpixel tolerance per
// path and zoom, so line targeting remains constant in screen pixels.
const samples = new WeakMap();
function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1,
    ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}
function sample(path, z) {
  const d = path.getAttribute("d");
  const cached = samples.get(path);
  if (cached?.d === d && cached.z === z) return cached.points;
  const values = d.split(/[MC,\s]+/).filter(Boolean).map(Number);
  const point = (i) => ({ x: values[i], y: values[i + 1] });
  const mid = (a, b) => ({ x: (a.x + b.x)/2, y: (a.y + b.y)/2 });
  const points = [point(0)];
  function flatten(a, b, c, end, depth) {
    if (depth >= 14 || Math.max(segmentDistance(b,a,end), segmentDistance(c,a,end)) * z < 0.05) {
      points.push(end);
      return;
    }
    const ab = mid(a,b), bc = mid(b,c), cd = mid(c,end);
    const l = mid(ab,bc), r = mid(bc,cd), centre = mid(l,r);
    flatten(a,ab,l,centre,depth+1);
    flatten(centre,r,cd,end,depth+1);
  }
  flatten(point(0), point(2), point(4), point(6), 0);
  samples.set(path, { d, z, points });
  return points;
}

export function nearestWires(edges, p, z, hover = false) {
  const hits = [];
  let closest = Infinity;
  for (const { id, paths } of edges) {
    let distance = Infinity;
    for (const path of paths) {
      const points = sample(path, z);
      for (let i = 1; i < points.length; i++)
        distance = Math.min(distance, segmentDistance(p, points[i-1], points[i]) * z);
    }
    if (distance <= 4) {
      hits.push({ id, distance });
      closest = Math.min(closest, distance);
    }
  }
  return hits.filter((hit) => hover || hit.distance - closest < 0.1).map((hit) => hit.id);
}

export function graphMenu(focusBoard) {
  let panel, previous, previewNode, dismissClick = false;
  function close(restore = false) {
    if (!panel) return;
    panel.remove();
    panel = null;
    previewNode = null;
    if (restore) {
      if (previous?.isConnected && previous !== document.body) previous.focus({ preventScroll: true });
      else focusBoard();
    }
    previous = null;
  }
  function open(gesture, heading, actions) {
    close();
    previous = gesture.previous;
    previewNode = gesture.previewNode;
    panel = document.createElement("div");
    panel.className = "rg-graph-menu";
    panel.tabIndex = -1;
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", heading);
    const caption = document.createElement("strong");
    caption.textContent = heading;
    panel.append(caption);
    for (const [id, title, run, disabled, key] of actions) {
      const button = document.createElement("button");
      button.setAttribute("role", "menuitem");
      button.dataset.graphAction = id;
      button.textContent = title;
      button.disabled = !!disabled;
      if (key) {
        const hint=document.createElement("kbd");
        hint.textContent=key;
        button.append(hint);
      }
      button.onclick = () => {
        if (!panel?.contains(button)) return;
        close();
        focusBoard();
        run();
      };
      panel.append(button);
    }
    root.append(panel);
    const r = panel.getBoundingClientRect();
    panel.style.left = Math.max(0, Math.min(gesture.x, innerWidth - r.width - 4)) + "px";
    const top = root.querySelector(".titlebar")?.getBoundingClientRect().bottom ?? 0;
    panel.style.top = Math.max(top, Math.min(gesture.y, innerHeight - r.height - 4)) + "px";
    (panel.querySelector("button:enabled") || panel).focus({ preventScroll: true });
  }
  document.addEventListener("pointerdown", (ev) => {
    dismissClick = false;
    if (!panel || panel.contains(ev.target)) return;
    close(true);
    // Window controls and the drag region remain live while dismissing a
    // context menu. Ordinary toolbar actions still require a fresh click.
    if (ev.target.closest?.(".titlebar") &&
        !ev.target.closest("header :is(button, input, a, select, textarea)")) return;
    if (ev.button === 0) {
      ev.preventDefault();
      ev.stopPropagation();
      dismissClick = true;
    }
  }, true);
  document.addEventListener("click", (ev) => {
    if (dismissClick && ev.detail > 0) {
      ev.stopPropagation();
      ev.preventDefault();
    }
    dismissClick = false;
  }, true);
  document.addEventListener("keydown", (ev) => {
    if (!panel || shortcuts.widgetBlocked(ev)) return;
    if (ev.key === "Escape" || ev.key === "Tab") {
      ev.preventDefault();
      close(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) {
      ev.preventDefault();
      const buttons = [...panel.querySelectorAll("button:enabled")];
      if (!buttons.length) return;
      const next = buttons.indexOf(document.activeElement) + (ev.key === "ArrowDown" ? 1 : -1);
      buttons[ev.key === "Home" ? 0 : ev.key === "End" ? buttons.length - 1 :
        (next + buttons.length) % buttons.length].focus();
    }
  });
  window.addEventListener("blur", () => close());
  return {
    open, close, visible: () => !!panel,
    previewNode: () => panel?.contains(document.activeElement) ? previewNode : null,
  };
}
