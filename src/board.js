import { $, e, ic, cap, shortcuts } from "./common.js";
import { art } from "./project.js";
import { combine, modeOf, selectedItems, selectionSnapshot } from "./selection.js";
import { createMovement, placementBounds } from "./graph-movement.js";
import { nearestWires } from "./graph-menu.js";

const width = 154,
  height = 58,
  gap = 8,
  grid = 16;
const gridPoint = (n) => Math.round(n / grid) * grid;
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
        overlap(p, b, (size.width + (b.width ?? width)) / 2 + 6,
          (size.height + (b.height ?? height)) / 2 + 6),
      );
      if (!blocked) return p;
    }
  }
}
// A previous version could save coincident labels. Keep the first location
// and find the nearest clear row for a later label without rewriting the file.
function restoredLabel(point, size, placed) {
  const rows = [];
  for (const box of placed) {
    if (Math.abs(point.x - box.x) >= (size.width + box.width) / 2 + 6) continue;
    const gap = (size.height + box.height) / 2 + 6;
    rows.push([box.y - gap, box.y + gap]);
  }
  if (!rows.some(([top, bottom]) => point.y > top && point.y < bottom)) return point;
  const y = rows.flat().sort((a, b) => Math.abs(a - point.y) - Math.abs(b - point.y))
    .find((n) => Math.abs(n) <= 1e8 && !rows.some(([top, bottom]) => n > top && n < bottom));
  return { x: point.x, y };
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

export function createBoard({
  select, highlight, clearSelection, selectArea, openMenu, moved, hoverWires,
  changed = () => {}, settled, listDragging = () => false, enterSheet, cameraChanged,
}) {
  const board = $("#rg-board"),
    world = $("#rg-world"),
    vertices = $("#rg-vertices");
  const positions = new Map(), sizes = new Map(), cards = new Map(),
    marks = new Map(), labelSizes = new Map();
  let labels = new Map(), state,
    docs,
    bounds,
    edges = [],
    issues,
    drag = null,
    camera = { x: 0, y: 0, z: 1 },
    fitted = true;
  const limits = () => ({
    w: board.clientWidth || 720,
    h: board.clientHeight || 500,
  });
  function worldOrigin() {
    const { w, h } = limits();
    return { x: w / 2 + camera.x, y: (h - 34) / 2 + camera.y };
  }
  function cameraView() {
    const { x, y } = worldOrigin();
    world.style.transform = `translate(${x}px,${y}px) scale(${camera.z})`;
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
      if (projection && edge.id!==projection.relation &&
          edge.nodes.some(id=>positions.has(id) && !projection.source.placed.has(id))) continue;
      const endpoints = edge.nodes.filter((id) => positions.has(id));
      if (endpoints.length < 2) continue;
      const pair = edge.nodes.length === 2;
      edges.push({ id: edge.id, endpoints, pair });
      const fault = issues.has(edge.id);
      const missing = endpoints.some((id) => !docs.has(id));
      const chosen = selectedItems(state).claims.has(edge.id);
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
    const groups = $("#rg-wires"), buttonsByEdge = $("#rg-marks");
    groups.innerHTML = svg;
    buttonsByEdge.innerHTML = buttons;
    labelObserver.disconnect();
    labelSizes.clear();
    edges.forEach((edge, i) => {
      edge.paths = groups.children[i].children;
      edge.label = buttonsByEdge.children[i];
      labelObserver.observe(edge.label);
    });
    measureLabels();
    wires();
  }
  // Container queries, loaded fonts and the hidden-node counter can all
  // change the visual box. Keep layout reads out of pointermove.
  function measureLabels() {
    let changed = false;
    for (const { id, label } of edges) {
      const width = label.offsetWidth || 142, height = label.offsetHeight || 23;
      const old = labelSizes.get(id);
      if (old?.width === width && old.height === height) continue;
      labelSizes.set(id, { width, height });
      changed = true;
    }
    return changed;
  }
  // A manual label keeps its offset from the visible endpoints' centre.
  // Use actual card motion (including pushes and snap) from the start of
  // the gesture, never the previous frame or the pointer displacement.
  function translatedLabels(from, to) {
    if (!labels.size || from === to) return labels;
    const next = new Map(labels);
    for (const { id, endpoints } of edges) {
      const point = labels.get(id);
      if (!point) continue;
      let dx = 0, dy = 0;
      for (const key of endpoints) {
        const a = from.get(key), b = to.get(key);
        if (!a || !b) continue;
        dx += b.x - a.x;
        dy += b.y - a.y;
      }
      if (dx || dy) next.set(id, {
        x: cap(point.x + dx / endpoints.length, -1e8, 1e8),
        y: cap(point.y + dy / endpoints.length, -1e8, 1e8),
      });
    }
    return next;
  }
  function wires(pointsById = positions, manual = labels) {
    marks.clear();
    // Reserve every manual label before generating automatic midpoints,
    // independent of the order in which their documents were scanned.
    const boxes = [];
    for (const [id, p] of manual) {
      const size = labelSizes.get(id);
      if (!size) continue;
      const hub = restoredLabel(p, size, boxes);
      marks.set(id, hub);
      boxes.push({ ...hub, ...size });
    }
    for (const point of pointsById.values()) boxes.push(point);
    for (const { id, endpoints, pair } of edges) {
      if (marks.has(id)) continue;
      const size = labelSizes.get(id);
      const hub = wireLabel(endpoints.map((key) => pointsById.get(key)), boxes, size, pair);
      marks.set(id, hub);
      boxes.push({ ...hub, ...size });
    }
    drawWires(pointsById);
  }
  function drawWires(pointsById = positions) {
    for (const { id, endpoints, pair, paths, label } of edges) {
      const points = endpoints.map((key) => pointsById.get(key));
      const hub = marks.get(id);
      label.style.left = hub.x + "px";
      label.style.top = hub.y + "px";
      if (pair) {
        paths[0].setAttribute("d", curve(points[0], points[1], hub));
      } else {
        points.forEach((p, i) => paths[i].setAttribute("d", curve(p, hub)));
      }
    }
  }
  function paint({nodes, claims} = selectedItems(state)) {
    for (const [id, el] of cards) {
      el.classList.toggle("rg-active", nodes.has(id));
      el.querySelector("button").setAttribute("aria-pressed", nodes.has(id));
    }
    for (const { id, label, paths, endpoints } of edges) {
      const chosen = claims.has(id);
      const between = state.between && endpoints.filter((n) => nodes.has(n)).length >= 2;
      const group = paths[0].parentNode;
      group.setAttribute("stroke", issues.has(id) ? "var(--hotline)" :
        chosen || between ? "var(--main)" : "var(--edge)");
      group.setAttribute("stroke-width", chosen || between ? 3.2 : issues.has(id) ? 2.5 : 1.6);
      label.setAttribute("aria-pressed", chosen);
    }
  }
  // A list gesture previews only the cards it touches. The snapshot writer
  // must still see the committed coordinates until the pointer is released.
  function listDrop(id, ids = [id]) {
    const batch = new Set(ids);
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
      wires(points, translatedLabels(positions, points));
    }
    function push(point) {
      const start = previous || point;
      const dx = point.x - start.x, dy = point.y - start.y;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 6));
      for (let i = 1; i <= steps; i++) {
        const at = { x: start.x + dx * i / steps, y: start.y + dy * i / steps };
        for (const [key, p] of preview) {
          if (batch.has(key) || !overlap(at, p)) continue;
          const rest = [...preview].filter(([k]) => !batch.has(k) && k !== key).map(([, pos]) => pos);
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
      const others = [...preview].filter(([key]) => !batch.has(key)).map(([, p]) => p);
      const origin = ids.length === 1 ? point : locate(point, others, true);
      const targets = new Map([[id, origin]]);
      if (ids.length > 1) {
        const original = positions.get(id);
        const used = [...others, origin];
        // Translate existing cards together. New rows fill the closest
        // available positions around the grabbed row in library order.
        for (const key of ids) {
          if (key === id) continue;
          const p = positions.get(key);
          const near = original && p
            ? { x: origin.x + p.x - original.x, y: origin.y + p.y - original.y }
            : origin;
          const canTranslate = original && p &&
            !used.some(other => overlap(near, other, width + 6, height + 6));
          const target = canTranslate ? near : locate(near, used, true);
          targets.set(key, target);
          used.push(target);
        }
      }
      return { id, targets, displaced: new Map(displaced) };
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
      bounds = saved?.bounds;
      labels.clear();
      for (const [id, p] of saved?.labels || []) labels.set(id, p);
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
      const before = new Map(positions);
      for (const [key, pos] of drop.displaced) positions.set(key, pos);
      for (const [key, p] of drop.targets) positions.set(key, p);
      labels = translatedLabels(before, positions);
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
          selected = selectedItems(s).nodes.has(id);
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
    sizes.clear();
    cards.clear();
    for (const el of vertices.children) {
      const id = el.dataset.el;
      cards.set(id, el);
      sizes.set(id, { width: el.offsetWidth || width, height: el.offsetHeight || height });
    }
    bounds = placementBounds(positions, sizes, limits(), bounds);
    renderEdges();
    paint();
    if (!drop && (added || fitted)) fit();
    else cameraView();
    if (!drop && !saved) reveal(s.mark || s.selected);
  }
  function focusBoard() {
    board.focus({ preventScroll: true });
  }
  function updatePositions(points = positions, manual = labels) {
    for (const [id, el] of cards) {
      const p = points.get(id);
      el.style.left = p.x + "px";
      el.style.top = p.y + "px";
    }
    wires(points, manual);
  }

  function previewNodes(snap) {
    const centre = positions.get(drag.node);
    drag.preview = snap ? drag.advance.preview(
      gridPoint(centre.x) - centre.x, gridPoint(centre.y) - centre.y,
    ) : null;
    board.classList.toggle("rg-snapping", snap);
    board.dataset.dots = String(snap);
    if (snap) {
      const p = drag.preview.get(drag.node), origin = worldOrigin();
      // Align the centre of a dot tile with the graph origin.
      const pitch = grid * camera.z;
      board.style.backgroundSize = `${pitch}px ${pitch}px`;
      board.style.backgroundPosition = `${origin.x - pitch / 2}px ${origin.y - pitch / 2}px`;
      board.style.setProperty("--snap-x", origin.x + p.x * camera.z + "px");
      board.style.setProperty("--snap-y", origin.y + p.y * camera.z + "px");
    }
    const shown = drag.preview ?? positions;
    drag.labelPreview = translatedLabels(drag.origin, shown);
    updatePositions(shown, drag.labelPreview);
  }
  function controlKey(ev) {
    if (ev.key !== "Control" || ev.repeat || drag?.kind !== "node") return;
    drag.control = ev.type === "keydown" || ev.ctrlKey;
    if (drag.moved) previewNodes(drag.control);
  }
  window.addEventListener("keydown", controlKey);
  window.addEventListener("keyup", controlKey);

  function viewport() {
    const r = board.getBoundingClientRect();
    const { w, h } = limits();
    return { left: r.left, top: r.top, w: r.width || w, h: r.height || h };
  }
  function graphPoint(x, y, rect, view) {
    return {
      x: (x - rect.left - rect.w / 2 - view.x) / view.z,
      y: (y - rect.top - (rect.h - 34) / 2 - view.y) / view.z,
    };
  }
  function rectangle(x, y) {
    const { rect, start, before, initial, mode } = drag;
    const view = before.camera;
    const clipX = cap(x, rect.left, rect.left + rect.w);
    const clipY = cap(y, rect.top, rect.top + rect.h);
    // The endpoint is the unclipped client coordinate in the original view.
    // Offset the temporary camera once, even on repeated moves at the edge.
    camera = { ...view, x: view.x + clipX - x, y: view.y + clipY - y };
    cameraView();
    const end = graphPoint(x, y, rect, view);
    const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
    const hits = (p, w, h) =>
      Math.min(right, p.x + w/2) > Math.max(left, p.x - w/2) &&
      Math.min(bottom, p.y + h/2) > Math.max(top, p.y - h/2);
    const nodes = [], claims = [];
    for (const [id, p] of positions) {
      const size = sizes.get(id);
      if (hits(p, size.width, size.height)) nodes.push(id);
    }
    for (const [id, size] of labelSizes)
      if (hits(marks.get(id), size.width, size.height)) claims.push(id);
    drag.result = {
      nodes: combine(initial.nodes, nodes, mode),
      claims: combine(initial.claims, claims, mode),
      direct: initial.direct,
    };
    paint(drag.result);
    if (!drag.box) {
      drag.box = document.createElement("div");
      drag.box.className = "rg-marquee";
      board.append(drag.box);
    }
    const startX = cap(drag.x + clipX - x - rect.left, 0, rect.w);
    const startY = cap(drag.y + clipY - y - rect.top, 0, rect.h);
    const endX = clipX - rect.left, endY = clipY - rect.top;
    Object.assign(drag.box.style, {
      left: Math.min(startX, endX) + "px", top: Math.min(startY, endY) + "px",
      width: Math.abs(endX - startX) + "px", height: Math.abs(endY - startY) + "px",
    });
  }

  function move(ev) {
    if (!drag) {
      if (hoverWires) {
        const object = ev.target.closest("[data-el],[data-mark],.rg-zoom");
        if (object) hoverWires(object.dataset.mark ? [object.dataset.mark] : []);
        else hoverWires(nearestWires(edges,
          graphPoint(ev.clientX, ev.clientY, viewport(), camera), camera.z, true));
      }
      return;
    }
    if (drag.id !== ev.pointerId) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (projection && drag.kind === "area") {
      // Q07: switch back before hit testing the original rectangle.
      const gesture = drag;
      drag = null;
      projection.dismiss();
      drag = gesture;
    }
    drag.moved = true;
    const { before, kind } = drag;
    if (kind === "area") {
      rectangle(ev.clientX, ev.clientY);
      return;
    }
    fitted = false;
    if (kind === "pan") {
      world.classList.add("rg-panning");
      camera = { ...before.camera, x: before.camera.x + dx, y: before.camera.y + dy };
      cameraView();
    } else {
      drag.advance((dx - drag.dx) / camera.z, (dy - drag.dy) / camera.z);
      drag.dx = dx;
      drag.dy = dy;
      if (kind === "label") drawWires();
      else previewNodes(ev.ctrlKey || !!drag.control);
    }
  }
  function finish() {
    const current = drag;
    drag = null;
    current.box?.remove();
    board.classList.remove("rg-snapping");
    board.dataset.dots = "false";
    board.style.removeProperty("--snap-x");
    board.style.removeProperty("--snap-y");
    world.classList.remove("rg-panning");
    if (board.hasPointerCapture(current.id)) board.releasePointerCapture(current.id);
    // Complete the placement or rollback before letting a queued scan render.
    if (settled) queueMicrotask(settled);
    return current;
  }
  function cancel(ev) {
    if (!drag || (ev?.pointerId != null && ev.pointerId !== drag.id)) return;
    const { before } = finish();
    if (projection) return;
    camera = before.camera;
    fitted = before.fitted;
    positions.clear();
    for (const [id, p] of before.positions) positions.set(id, p);
    labels.clear();
    for (const [id, p] of before.labels) labels.set(id, p);
    updatePositions();
    paint();
    cameraView();
    if (resizePending) resize();
  }
  let released, firstClick;
  board.addEventListener("pointerdown", (ev) => {
    if (drag || listDragging() || !state || !ev.isPrimary || ev.target.closest(".rg-zoom")) return;
    if (ev.button !== 0 && ev.button !== 2) return;
    const node = ev.target.closest("[data-el]")?.dataset.el;
    const claim = ev.target.closest("[data-mark]")?.dataset.mark;
    const mode = modeOf(ev);
    const rect = viewport();
    const start = graphPoint(ev.clientX, ev.clientY, rect, projection?.saved.camera ?? camera);
    const kind = ev.button === 2 ? "pan" : mode !== "replace" ? "area" :
      node ? "node" : claim ? "label" : "area";
    const initial = selectedItems(state);
    const moving = initial.nodes.has(node) ? initial.nodes : new Set([node]);
    ev.preventDefault();
    hoverWires?.([]);
    const previous = document.activeElement;
    if (kind !== "pan") focusBoard();
    board.setPointerCapture(ev.pointerId);
    drag = {
      id: ev.pointerId, kind, mode, node, claim, previous, alt: ev.altKey,
      x: ev.clientX, y: ev.clientY, dx: 0, dy: 0, start, rect, initial,
      before: snapshot(),
      wires: kind === "pan" && !node && !claim ? nearestWires(edges, start, camera.z) : [],
    };
    if (kind === "node") {
      drag.origin = new Map(positions);
      drag.advance = createMovement(positions, sizes, moving, bounds);
    }
    if (kind === "label") {
      drag.initialMarks = new Map(marks);
      drag.advance = createMovement(marks, labelSizes, new Set([claim]), bounds);
    }
  });
  board.addEventListener("pointermove", move);
  board.addEventListener("pointerleave", () => hoverWires?.([]));
  board.addEventListener("pointerup", (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    move(ev);
    const gesture = finish();
    const { kind, node, claim, before, mode, initial } = gesture;
    if (projection && kind === "area") {
      projection.dismiss();
      if (node && !state.placed.has(node)) return;
    }
    released = !gesture.moved && kind === "node"
      ? { node, state, mark: state.mark, selection: selectionSnapshot(state) } : null;
    if (!gesture.moved) {
      if (kind === "pan") openMenu?.(gesture);
      else if (node) mode === "replace" ? select(node) : select(node, mode);
      else if (claim) highlight(claim, gesture.alt, mode);
      else clearSelection();
    } else if (kind === "area") {
      camera = before.camera;
      cameraView();
      selectArea?.(gesture.result);
    } else if (kind === "pan") {
      if (cameraChanged) cameraChanged(before.camera, {...camera}, false);
      else changed();
    } else {
      if (gesture.preview) {
        for (const [id, p] of gesture.preview) positions.set(id, p);
      }
      if (gesture.labelPreview) labels = gesture.labelPreview;
      if (kind === "label") {
        // Persist any repaired manual positions with this gesture. An
        // automatic label that returned to its midpoint stays automatic.
        for (const [id, p] of marks) {
          const start = labels.get(id) ?? gesture.initialMarks.get(id);
          if (p.x !== start.x || p.y !== start.y) labels.set(id, p);
        }
      }
      const single = node && !initial.nodes.has(node) ? node : null;
      if (moved) moved(before, single, kind === "label" ? "라벨 이동" :
        !single && initial.nodes.size > 1 ? "묶음 이동" : "이동");
      else if (single) select(single);
      else changed();
    }
    if (resizePending) resize();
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
        const before = {...camera};
        changeCamera();
        if (cameraChanged) cameraChanged(before, {...camera}, false);
        else changed();
      },
    });
  }
  board.addEventListener("dblclick", (ev) => {
    if (!enterSheet || drag || ev.button !== 0 || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    // Pointer capture routes a physical double click to the board itself.
    const hit = ev.target.closest("[data-el]") ??
      document.elementFromPoint?.(ev.clientX,ev.clientY)?.closest("[data-el]");
    if (hit && vertices.contains(hit)) {
      const id = hit.dataset.el;
      const previous = firstClick?.state === state && firstClick.node === id ? firstClick : null;
      firstClick = released = null;
      enterSheet(id, previous);
    }
  });
  board.addEventListener("click", (ev) => {
    if (ev.detail === 1) firstClick = released;
    const tool = ev.target.closest("[data-camera]")?.dataset.camera;
    if (tool) void shortcuts.commands.run(cameras.get(tool));
    else if (ev.detail !== 0) return; // Pointer activation already completed on release.
    else if (ev.target.closest("[data-mark]"))
      highlight(ev.target.closest("[data-mark]").dataset.mark, ev.altKey, modeOf(ev));
    else if (ev.target.closest("[data-el]"))
      select(ev.target.closest("[data-el]").dataset.el, modeOf(ev));
    else if (ev.target === board || ev.target === world) clearSelection();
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
      const before = {...camera};
      zoom(
        camera.z * (ev.deltaY < 0 ? 1.1 : 1 / 1.1),
        ev.clientX - r.x - r.width / 2,
        ev.clientY - r.y - (r.height - 34) / 2,
      );
      if (cameraChanged) cameraChanged(before, {...camera}, true);
      else changed();
    },
    { passive: false },
  );
  function escape(ev) {
    // Cancelling the live pointer gesture takes precedence over keybindings.
    if (drag && ev.key === "Escape" && !shortcuts.widgetBlocked(ev)) {
      cancel();
      ev.preventDefault();
    }
  }
  board.addEventListener("keydown", escape);
  document.addEventListener("keydown", escape);
  let resizePending = false;
  function resize() {
    resizePending = !!drag;
    if (resizePending) return;
    if (measureLabels()) wires();
    if (fitted) fit();
    else cameraView();
  }
  const labelObserver = new ResizeObserver(resize);
  new ResizeObserver(resize).observe(board);
  // The drawing may include a projected candidate. Neither personal storage,
  // CLI reads nor undo history may observe that drawing as committed data.
  let projection;
  function clearPreview() {
    if (!projection) return;
    const { source, index, saved } = projection;
    projection = null;
    render(source, index, issues, true, saved);
    camera = {...saved.camera};
    fitted = saved.fitted;
    cameraView();
  }
  function preview(source, index, ids, relation, dismiss, inset=0, readOnly=false) {
    const saved = snapshot();
    const view = {...camera};
    const points = new Map(saved.positions);
    const { w,h } = limits();
    const space = Math.min(Math.max(0,h-34-height), inset);
    const visible = readOnly ? ids.filter(id => source.placed.has(id)) : ids;
    const centre = {x:-view.x/view.z, y:(space/2-view.y)/view.z};
    if (!points.size && visible.length===2) {
      // The stacked workspace at 200% has little vertical room. Reserve
      // space for the connecting label before trying the general locator.
      const horizontal=w/(2*width+158) >= (h-space-34)/(2*height+88);
      for (const [i,id] of visible.entries()) {
        const sign=i===0 ? -1 : 1;
        points.set(id,{x:centre.x+(horizontal?sign*156:0),y:centre.y+(horizontal?0:sign*74)});
      }
    }
    for (const id of visible) {
      if (points.has(id)) continue;
      const adjacent = new Set((index.links.get(id)||[]).flatMap(r=>r.nodes));
      const near = [...adjacent].map(k=>points.get(k)).filter(Boolean);
      const mean = axis => near.reduce((sum,p)=>sum+p[axis],0)/near.length;
      const base = near.length ? {x:mean("x"), y:mean("y")} : centre;
      points.set(id, locate(base,[...points.values()],w<560));
    }
    projection = {source,index,saved,dismiss,relation};
    const s = {...source,placed:new Set([...source.placed,...visible])};
    render(s,index,issues,true,{...saved,positions:[...points],camera:view,fitted:false});
    const targets = visible.map(id=>points.get(id)).filter(Boolean);
    if (relation && marks.has(relation)) targets.push(marks.get(relation));
    if (targets.length) {
      const xs = targets.map(p=>p.x), ys=targets.map(p=>p.y);
      const l=Math.min(...xs), r=Math.max(...xs), t=Math.min(...ys), b=Math.max(...ys);
      const z=view.z;
      const fits = (l-width/2)*z+view.x >= -w/2 && (r+width/2)*z+view.x <= w/2 &&
        (t-height/2)*z+view.y >= space-(h-34)/2 && (b+height/2)*z+view.y <= (h-34)/2;
      if (!fits) {
        const scale = Math.max(.04, Math.min(1,(w-26)/(r-l+width),(h-space-44)/(b-t+height)));
        camera = {x:-scale*(l+r)/2, y:space/2-scale*(t+b)/2, z:scale};
        cameraView();
      }
    }
    if (!readOnly) for (const id of visible) {
      const card = cards.get(id);
      card?.classList.add("palette-preview");
      if (card && !source.placed.has(id)) card.dataset.temporary = "true";
    }
    if (relation) {
      const edge = edges.find(e=>e.id===relation);
      edge?.label.classList.add("palette-preview");
      edge?.paths[0]?.parentElement.classList.add("palette-preview");
    }
  }
  function previewMove(id, label) {
    const points = label ? marks : positions;
    if (!projection || !points.has(id)) return;
    const original = new Map(points);
    const selected = selectedItems(projection.source);
    const moving = !label && selected.nodes.has(id) ? selected.nodes : new Set([id]);
    const advance = createMovement(points,label ? labelSizes : sizes,moving,bounds);
    let lastX=0, lastY=0;
    return (dx,dy,snap,release)=>{
      advance((dx-lastX)/camera.z,(dy-lastY)/camera.z);
      lastX=dx;
      lastY=dy;
      if (label) {
        if (release) for (const [key,p] of marks) {
          const start=original.get(key);
          if (start && (p.x!==start.x || p.y!==start.y)) labels.set(key,p);
        }
        drawWires();
      } else {
        const centre=positions.get(id);
        const shown=snap ? advance.preview(gridPoint(centre.x)-centre.x,gridPoint(centre.y)-centre.y) : positions;
        if (release && snap) for (const [key,p] of shown) positions.set(key,p);
        const shifted = translatedLabels(original, shown);
        if (release) labels = shifted;
        updatePositions(shown, shifted);
      }
    };
  }
  function previewSnapshot() {
    return {positions:[...positions],labels:[...labels],bounds,camera:{...camera},fitted};
  }
  function snapshot() {
    // A folder write or reload may happen before pointerup. Persist only
    // committed state. The renderer can still show the temporary placement.
    return projection?.saved ?? drag?.before ?? previewSnapshot();
  }
  function moveNode(id, x, y) {
    if (!positions.has(id) || drag || ![x,y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e8))
      throw Error("TARGET_CHANGED");
    const before = new Map(positions);
    positions.set(id, {x,y});
    labels = translatedLabels(before, positions);
    fitted = false;
  }
  function restoreCamera(view) {
    camera = {...view};
    fitted = false;
    cameraView();
  }
  return { render, paint, focusBoard, fit, reveal, snapshot, moveNode, zoom, restoreCamera, listDrop, cancel, dragging: () => !!drag,
    preview, clearPreview, previewMove, previewSnapshot };
}
