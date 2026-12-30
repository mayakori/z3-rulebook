import { $, e, ic, cap, shortcuts } from "./common.js";
import { art } from "./project.js";

const width = 154,
  height = 58,
  gap = 8;
const overlap = (a, b, x = width + gap, y = height + gap) =>
  Math.abs(a.x - b.x) < x && Math.abs(a.y - b.y) < y;
export function vacant(pos, others) {
  return !others.some((other) => overlap(other, pos));
}
export function locate(near, others, compact = false) {
  if (vacant(near, others)) return near;
  if (compact) {
    for (const [dx, dy] of [
      [0, -158],
      [0, 158],
      [-208, 0],
      [208, 0],
    ]) {
      const pos = { x: near.x + dx, y: near.y + dy };
      if (vacant(pos, others)) return pos;
    }
  }
  for (let ring = 1; ; ring++) {
    // Spread each new direct neighbour around its origin, without moving old cards.
    const steps = ring * 6;
    for (let j = 0; j < steps; j++) {
      const a = Math.PI + (j * 2 * Math.PI) / steps;
      const pos = {
        x: near.x + Math.round(322 * ring * Math.cos(a)),
        y: near.y + Math.round(186 * ring * Math.sin(a)),
      };
      if (vacant(pos, others)) return pos;
    }
  }
}

function verticalPorts(from, to, cards) {
  const spaceX = Math.abs(to.x - from.x) - (cards * width) / 2;
  const spaceY = Math.abs(to.y - from.y) - (cards * height) / 2;
  return spaceY >= spaceX;
}

function wireLabel(points, boxes, size, pair) {
  const start = points.reduce(
    (o, p) => ({ x: o.x + p.x / points.length, y: o.y + p.y / points.length }),
    { x: 0, y: 0 },
  );
  const vertical = verticalPorts(points[0], points[1], 2);
  // Keep a pair's curve monotone between facing card edges. A displaced
  // midpoint may move across this axis, never back behind an endpoint.
  const slides = pair ? [0] : [0, -76, 76];
  for (let index = 0; ; index++) {
    const offset = Math.ceil(index / 2) * (index % 2 ? 1 : -1);
    for (const slide of slides) {
      const p = {
        x: start.x + (vertical ? 154 * offset : slide),
        y: start.y + (vertical ? slide : 40 * offset),
      };
      const blocked = boxes.some((b) =>
        overlap(p, b, (size + (b.labelWidth ?? width)) / 2 + 6, b.labelWidth ? 31 : 48),
      );
      if (!blocked) return p;
    }
  }
}
// A pair uses one cubic through its label. A multi-node claim has one
// branch per visible card, ending at the shared label instead of a card.
function curve(from, to, label) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const vertical = verticalPorts(from, to, label ? 2 : 1);
  const ox = vertical ? cap(dx * 0.17, -37, 37) : Math.sign(dx) * width / 2;
  const oy = vertical ? Math.sign(dy) * height / 2 : cap(dy * 0.14, -16, 16);
  const a = { x: from.x + ox, y: from.y + oy };
  const b = label ? { x: to.x - ox, y: to.y - oy } : to;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;

  // At t=1/2 the controls have total weight 3/4. Move both together
  // when the label has to make room for a card or an earlier label.
  const shiftX = label ? (label.x - mx) * 4 / 3 : 0;
  const shiftY = label ? (label.y - my) * 4 / 3 : 0;
  const control = (p) =>
    `${(vertical ? p.x : mx) + shiftX} ${(vertical ? my : p.y) + shiftY}`;
  return `M ${a.x} ${a.y} C ${control(a)}, ${control(b)}, ${b.x} ${b.y}`;
}

export function createBoard({ select, highlight, clearSelection, changed = () => {}, listDragging = () => false }) {
  const board = $("#rg-board"),
    world = $("#rg-world"),
    vertices = $("#rg-vertices");
  const positions = new Map(),
    marks = new Map();
  let state,
    docs,
    edges = [],
    issues,
    drag = null,
    camera = { x: 0, y: 0, z: 1 },
    fitted = true;
  const limits = () => ({
    w: board.clientWidth || 720,
    h: board.clientHeight || 500,
  });
  function cameraView() {
    const { w, h } = limits();
    world.style.transform =
      "translate(" +
      (w / 2 + camera.x) +
      "px," +
      ((h - 34) / 2 + camera.y) +
      "px) scale(" +
      camera.z +
      ")";
    board.style.backgroundSize = 16 * camera.z + "px " + 16 * camera.z + "px";
    board.style.backgroundPosition = camera.x + "px " + camera.y + "px";
    $(".rg-ratio").textContent = Math.round(camera.z * 100) + "%";
  }
  function fit() {
    fitted = true;
    const points = [...positions.values(), ...marks.values()];
    if (!points.length) {
      camera = { x: 0, y: 0, z: 1 };
      cameraView();
      return;
    }
    const { w, h } = limits();
    const xs = points.map((c) => c.x),
      ys = points.map((c) => c.y);
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys);
    const z = Math.max(
      0.04,
      Math.min(1, (w - 36) / (r - l + width), (h - 68) / (b - t + height)),
    );
    camera = { x: (-z * (l + r)) / 2, y: (-z * (t + b)) / 2, z };
    cameraView();
  }
  function zoom(next, x = 0, y = 0) {
    fitted = false;
    const z = cap(next, 0.04, 3);
    camera = {
      x: x + ((camera.x - x) * z) / camera.z,
      y: y + ((camera.y - y) * z) / camera.z,
      z,
    };
    cameraView();
  }
  function reveal(id) {
    const p = positions.get(id) || marks.get(id);
    if (!p) return;
    const { w, h } = limits();
    if (
      Math.abs(p.x * camera.z + camera.x) > (w - width * camera.z) / 2 - 6 ||
      Math.abs(p.y * camera.z + camera.y) > (h - 42 - height * camera.z) / 2 - 4
    ) {
      camera.x = -p.x * camera.z;
      camera.y = -p.y * camera.z;
      cameraView();
    }
  }
  function renderEdges() {
    edges = [];
    let svg = "",
      buttons = "";
    for (const edge of docs.values()) {
      if (edge.kind !== "relation") continue;
      const endpoints = edge.nodes.filter((id) => positions.has(id));
      if (endpoints.length < 2) continue;
      const pair = edge.nodes.length === 2;
      edges.push({ id: edge.id, endpoints, pair });
      const fault = issues.has(edge.id);
      const missing = endpoints.some((id) => !docs.has(id));
      const chosen = state.mark === edge.id;
      const hidden = edge.nodes.length - endpoints.length;
      const cls = fault ? "rg-err" : missing ? "ghost-edge" : "";
      const color = fault ? "hotline" : chosen ? "main" : "edge";
      svg +=
        '<g data-wire="' +
        e(edge.id) +
        '" fill="none" stroke="var(--' +
        color +
        ')" stroke-width="' +
        (fault || chosen ? 2.5 : 1.6) +
        '"' +
        (fault || missing ? ' stroke-dasharray="6 4"' : "") +
        ">" +
        "<path/>".repeat(pair ? 1 : endpoints.length) +
        "</g>";
      const title =
        edge.name + (hidden ? " · 가려진 노드 " + hidden + "개" : "");
      buttons +=
        '<button class="rg-mark ' +
        cls +
        '" data-mark="' +
        e(edge.id) +
        '" title="' +
        e(title) +
        '" aria-pressed="' +
        chosen +
        '">' +
        (fault ? ic("warn") : "") +
        "<span>" +
        e(edge.label || edge.name) +
        "</span>" +
        (hidden ? "<small>+" + hidden + "</small>" : "") +
        "</button>";
    }
    const groups = $("#rg-wires"), labels = $("#rg-marks");
    groups.innerHTML = svg;
    labels.innerHTML = buttons;
    // Measure in board coordinates once per render, never on pointer moves.
    edges.forEach((edge, i) => {
      edge.paths = groups.children[i].children;
      edge.label = labels.children[i];
      edge.size = edge.label.offsetWidth || 142;
    });
    wires();
  }
  function wires(pointsById = positions) {
    marks.clear();
    const boxes = [...pointsById.values()];
    for (const { id, endpoints, pair, paths, label, size } of edges) {
      const points = endpoints.map((key) => pointsById.get(key));
      const hub = wireLabel(points, boxes, size, pair);
      marks.set(id, hub);
      boxes.push({ ...hub, labelWidth: size });
      label.style.left = hub.x + "px";
      label.style.top = hub.y + "px";
      if (pair) {
        paths[0].setAttribute("d", curve(points[0], points[1], hub));
      } else {
        points.forEach((p, i) => paths[i].setAttribute("d", curve(p, hub)));
      }
    }
  }
  // A list gesture previews only the cards it touches. The snapshot writer
  // must still see the committed coordinates until the pointer is released.
  function listDrop(id) {
    const preview = new Map(positions);
    const displaced = new Map();
    let previous;
    function paint(active) {
      if (!displaced.size) return;
      const points = active ? preview : positions;
      for (const el of vertices.children) {
        const key = el.dataset.el;
        if (!displaced.has(key)) continue;
        const p = points.get(key);
        el.style.left = p.x + "px";
        el.style.top = p.y + "px";
        el.classList.toggle("rg-displaced", active);
      }
      wires(points);
    }
    function push(point) {
      const start = previous || point;
      const dx = point.x - start.x, dy = point.y - start.y;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 6));
      for (let i = 1; i <= steps; i++) {
        const at = { x: start.x + dx * i / steps, y: start.y + dy * i / steps };
        for (const [key, p] of preview) {
          if (key === id || !overlap(at, p)) continue;
          const rest = [...preview].filter(([k]) => k !== id && k !== key).map(([, pos]) => pos);
          const choices = [
            { x: p.x, y: at.y - height - gap }, { x: p.x, y: at.y + height + gap },
            { x: at.x - width - gap, y: p.y }, { x: at.x + width + gap, y: p.y },
          ];
          const cost = (q) => Math.hypot(q.x - p.x, q.y - p.y);
          const next = choices.sort((a, b) => cost(a) - cost(b)).find((q) => vacant(q, rest))
            ?? locate(p, [...rest, at], true);
          preview.set(key, next);
          displaced.set(key, next);
        }
      }
      previous = point;
    }
    function update(ev) {
      const r = board.getBoundingClientRect();
      if (!r.width || !r.height || ev.clientX < r.left || ev.clientX > r.right ||
          ev.clientY < r.top || ev.clientY > r.bottom) {
        cancel();
        return null;
      }
      const { w, h } = limits();
      const point = {
        x: ((ev.clientX - r.left) * w / r.width - w / 2 - camera.x) / camera.z,
        y: ((ev.clientY - r.top) * h / r.height - (h - 34) / 2 - camera.y) / camera.z,
      };
      $("#work").classList.toggle("is-pushing", ev.ctrlKey);
      if (ev.ctrlKey) {
        push(point);
        paint(true);
      } else {
        previous = null;
        for (const el of vertices.querySelectorAll(".rg-displaced")) el.classList.remove("rg-displaced");
      }
      return { id, point, displaced: new Map(displaced) };
    }
    function cancel() {
      $("#work").classList.remove("is-pushing");
      paint(false);
      for (const key of displaced.keys()) preview.set(key, positions.get(key));
      displaced.clear();
      previous = null;
    }
    return { update, cancel };
  }
  function render(s, idx, problemIds, reset = false, saved, remembered, drop) {
    if (drag) cancel();
    state = s;
    docs = idx.byId;
    issues = problemIds;
    if (reset) {
      positions.clear();
      fitted = true;
      if (saved) {
        for (const [id, pos] of saved.positions) {
          if (s.placed.has(id) && Number.isFinite(pos.x) && Number.isFinite(pos.y))
            positions.set(id, pos);
        }
        const { x, y, z } = saved.camera;
        if (!saved.fitted && [x, y, z].every(Number.isFinite) && z >= 0.04 && z <= 3) {
          camera = { x, y, z };
          fitted = false;
        }
      }
    }
    if (drop) {
      fitted = false;
      for (const [key, pos] of drop.displaced) positions.set(key, pos);
      positions.set(drop.id, drop.point);
    }
    for (const id of positions.keys())
      if (!s.placed.has(id)) positions.delete(id);
    for (const [id, p] of remembered || []) {
      if (s.placed.has(id) && !positions.has(id) && vacant(p, [...positions.values()]))
        positions.set(id, p);
    }
    let added = false;
    const keys = [...s.placed];
    for (const key of keys) {
      if (positions.has(key)) continue;
      const near = positions.get(s.selected) || { x: 0, y: 0 };
      positions.set(
        key,
        locate(near, [...positions.values()], limits().w < 560),
      );
      added = true;
    }
    vertices.innerHTML = keys
      .map((id) => {
        const n = docs.get(id) || s.missing.get(id);
        if (!n) return "";
        const point = positions.get(id),
          selected = s.selected === id;
        const label = docs.has(id) ? n.value : "삭제됨";
        const title = n.name + " · " + n.file + (label ? " · " + label : "");
        return (
          '<div data-el="' +
          e(id) +
          '" class="rg-vertex ' +
          (selected ? "rg-active " : "") +
          (!docs.has(id) ? "deleted" : "") +
          '" style="left:' +
          point.x +
          "px;top:" +
          point.y +
          'px"><button class="rg-node" title="' +
          e(title) +
          '" aria-pressed="' +
          selected +
          '">' +
          art(n) +
          '<span class="rg-nodecopy"><span class="rg-node-name">' +
          e(n.name) +
          '</span><span class="rg-node-data">' +
          e(label) +
          "</span></span></button></div>"
        );
      })
      .join("");
    $("#empty-graph").hidden = !!keys.length;
    $("#empty-graph").textContent = idx.nodes.length
      ? "왼쪽 노드 리스트에서 항목을 선택하세요."
      : "이 폴더에 표시할 노드가 없습니다.";
    renderEdges();
    if (!drop && (added || fitted)) fit();
    else cameraView();
    if (!drop && !saved) reveal(s.mark || s.selected);
  }
  function focusBoard() {
    board.focus({ preventScroll: true });
  }
  function move(ev) {
    if (!drag || drag.id !== ev.pointerId) return;
    const dx = ev.clientX - drag.x,
      dy = ev.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    fitted = false;
    if (drag.pan) {
      camera.x = drag.from.x + dx;
      camera.y = drag.from.y + dy;
      cameraView();
    } else {
      const dest = {
        x: drag.from.x + dx / camera.z,
        y: drag.from.y + dy / camera.z,
      };
      if (!vacant(dest, drag.rest)) return;
      positions.set(drag.key, dest);
      drag.el.style.left = dest.x + "px";
      drag.el.style.top = dest.y + "px";
      wires();
    }
  }
  function cancel() {
    if (!drag) return;
    const pointerId = drag.id;
    if (drag.pan) {
      camera = { ...drag.from };
      cameraView();
    } else {
      positions.set(drag.key, drag.from);
      drag.el.style.left = drag.from.x + "px";
      drag.el.style.top = drag.from.y + "px";
      wires();
    }
    drag = null;
    world.classList.remove("rg-panning");
    if (board.hasPointerCapture(pointerId)) board.releasePointerCapture(pointerId);
  }
  board.addEventListener("pointerdown", (ev) => {
    if (drag || listDragging() || !ev.isPrimary || ev.target.closest(".rg-zoom"))
      return;
    if (ev.button !== 0 && ev.button !== 2) return;
    const el = ev.target.closest("[data-el]");
    if (ev.button === 0 && !el) {
      if (ev.target === board || ev.target === world) clearSelection();
      return;
    }
    const pan = ev.button === 2,
      key = el?.dataset.el;
    ev.preventDefault();
    focusBoard();
    board.setPointerCapture(ev.pointerId);
    drag = {
      pan,
      id: ev.pointerId,
      key,
      el,
      x: ev.clientX,
      y: ev.clientY,
      from: pan ? { ...camera } : positions.get(key),
      rest: [...positions].filter(([k]) => k !== key).map(([, p]) => p),
    };
    if (pan) world.classList.add("rg-panning");
  });
  board.addEventListener("pointermove", move);
  board.addEventListener("pointerup", (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    move(ev);
    const { pan, key } = drag;
    drag = null;
    world.classList.remove("rg-panning");
    if (!pan) select(key);
    else changed();
  });
  board.addEventListener("lostpointercapture", cancel);
  board.addEventListener("pointercancel", cancel);
  board.addEventListener("contextmenu", (ev) => ev.preventDefault());
  window.addEventListener("blur", cancel);
  const cameras = new Map();
  for (const [tool, id, title, changeCamera] of [
    ["fit", "graph.fit", "화면에 맞추기", fit],
    ["reset", "graph.zoomReset", "노드 뷰 100%로 복원", () => zoom(1)],
    ["in", "graph.zoomIn", "노드 뷰 확대", () => zoom(camera.z * 1.15)],
    ["out", "graph.zoomOut", "노드 뷰 축소", () => zoom(camera.z / 1.15)],
  ]) {
    cameras.set(tool, id);
    shortcuts.commands.register({
      id, title, repeat: true,
      enabled: (ctx) => ctx.rulesView && !drag && !listDragging() && !ctx.menuOpen,
      run() {
        changeCamera();
        changed();
      },
    });
  }
  board.addEventListener("click", (ev) => {
    const tool = ev.target.closest("[data-camera]")?.dataset.camera;
    if (tool) void shortcuts.commands.run(cameras.get(tool));
    else if (ev.target.closest("[data-mark]"))
      highlight(ev.target.closest("[data-mark]").dataset.mark, ev.altKey);
    else if (ev.detail === 0 && ev.target.closest("[data-el]"))
      select(ev.target.closest("[data-el]").dataset.el);
    focusBoard();
  });
  board.addEventListener(
    "wheel",
    (ev) => {
      if (!ev.deltaY) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (drag || listDragging()) return;
      const r = board.getBoundingClientRect();
      zoom(
        camera.z * (ev.deltaY < 0 ? 1.1 : 1 / 1.1),
        ev.clientX - r.x - r.width / 2,
        ev.clientY - r.y - (r.height - 34) / 2,
      );
      changed();
    },
    { passive: false },
  );
  board.addEventListener("keydown", (ev) => {
    // Cancelling the live pointer gesture takes precedence over keybindings.
    if (drag && ev.key === "Escape" && !shortcuts.widgetBlocked(ev)) {
      cancel();
      ev.preventDefault();
    }
  });
  new ResizeObserver(() => {
    if (fitted) fit();
    else cameraView();
  }).observe(board);
  function snapshot() {
    return { positions: [...positions], camera: { ...camera }, fitted };
  }
  function moveNode(id, x, y) {
    if (!positions.has(id) || drag || ![x,y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e8))
      throw Error("TARGET_CHANGED");
    positions.set(id, {x,y});
    fitted = false;
  }
  return { render, focusBoard, fit, reveal, snapshot, moveNode, zoom, listDrop, dragging: () => !!drag };
}
