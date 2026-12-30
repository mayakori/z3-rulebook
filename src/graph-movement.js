// All distances here are graph units. Screen-space click thresholds belong to
// the pointer handler. The surface grows on placement, never during a drag.
const gap = 6;
const limit = 1e8; // F03 absolute coordinate limit, including sheet bounds.
const directions = [
  { axis: "x", sign: 1 }, { axis: "y", sign: 1 },
  { axis: "x", sign: -1 }, { axis: "y", sign: -1 },
];
const primary = (dx, dy) => Math.abs(dx) >= Math.abs(dy)
  ? directions[dx >= 0 ? 0 : 2] : directions[dy >= 0 ? 1 : 3];

export function placementBounds(positions, sizes, viewport, saved) {
  // Legacy sheets had no explicit limits. Start with at least one viewport
  // of extra space on each side so even a zoomed-out drag may travel offscreen.
  const w = Math.max(1024, 1.5 * viewport.w), h = Math.max(768, 1.5 * viewport.h);
  const bounds = saved ? { ...saved } : { left: -w, right: w, top: -h, bottom: h };
  for (const [id, p] of positions) {
    const { width, height } = sizes.get(id);
    // Leave room to move a freshly added card beyond the viewport.
    if (p.x - width / 2 < bounds.left) bounds.left = Math.max(-limit, p.x - width);
    if (p.x + width / 2 > bounds.right) bounds.right = Math.min(limit, p.x + width);
    if (p.y - height / 2 < bounds.top) bounds.top = Math.max(-limit, p.y - height);
    if (p.y + height / 2 > bounds.bottom) bounds.bottom = Math.min(limit, p.y + height);
  }
  return bounds;
}

// A centred label needs its own width (or height) and a gap on BOTH
// sides. Apply that constraint only to its two endpoints. Manually
// positioned labels have their own boxes instead.
export function linkSpacing(edges, labelSizes, manual) {
  const links = new Map();
  for (const { id, pair, endpoints: [a,b] } of edges) {
    if (!pair || manual.has(id)) continue;
    const label = labelSizes.get(id);
    if (!links.has(a)) links.set(a, new Map());
    if (!links.has(b)) links.set(b, new Map());
    const size = links.get(a).get(b) ?? {width:0, height:0};
    size.width = Math.max(size.width, label.width + gap * 2);
    size.height = Math.max(size.height, label.height + gap * 2);
    links.get(a).set(b, size);
    links.get(b).set(a, size);
  }
  return links;
}

// Initial placement and saved sheets can already have a narrow gap. Try
// the unanchored endpoint first. If the chain reaches the sheet edge, the
// other side can supply the remaining space. Never commit a partial repair.
export function openLabelGaps(positions, sizes, bounds, links, anchor) {
  const done = new Set();
  // Process the anchor first, then follow card order, never file scan order.
  const order = new Set([anchor, ...positions.keys()]);
  for (const from of order) {
    const neighbours = links.get(from);
    if (!neighbours) continue;
    done.add(from);
    for (const [to, pad] of neighbours) {
      if (done.has(to)) continue;
      const a = positions.get(from), b = positions.get(to);
      const width = (sizes.get(from).width + sizes.get(to).width) / 2 + pad.width;
      const height = (sizes.get(from).height + sizes.get(to).height) / 2 + pad.height;
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) >= width || Math.abs(dy) >= height) continue;
      const axis = Math.abs(dx) / width >= Math.abs(dy) / height ? "x" : "y";
      const extent = axis === "x" ? width : height;
      const sign = Math.sign(b[axis] - a[axis]) || 1;
      const candidate = new Map(positions);
      const sides = [[to, sign], [from, -sign]];
      if (anchor === to) sides.reverse();
      for (const [id, dir] of sides) {
        const separation = (candidate.get(to)[axis] - candidate.get(from)[axis]) * sign;
        const distance = dir * (extent - separation);
        const move = createMovement(candidate, sizes, new Set([id]), bounds, links);
        move(axis === "x" ? distance : 0, axis === "y" ? distance : 0);
        if ((candidate.get(to)[axis] - candidate.get(from)[axis]) * sign >= extent - 1e-8) {
          for (const [key, p] of candidate) positions.set(key, p);
          break;
        }
      }
    }
  }
}

export function createMovement(positions, sizes, moving, bounds, links) {
  const original = new Map(positions);
  const ids = [...positions.keys()];
  const direct = ids.filter((id) => moving.has(id));
  const limits = new Map(ids.map((id) => {
    const { width, height } = sizes.get(id);
    const p = original.get(id);
    return [id, {
      x: [Math.min(p.x, bounds.left + width / 2), Math.max(p.x, bounds.right - width / 2)],
      y: [Math.min(p.y, bounds.top + height / 2), Math.max(p.y, bounds.bottom - height / 2)],
    }];
  }));
  const clamp = (id, axis, n) => {
    const [min, max] = limits.get(id)[axis];
    return Math.max(min, Math.min(max, n));
  };
  let contacts = new Map();

  function clearance(a, b) {
    const pad = links?.get(a)?.get(b);
    if (!pad) return;
    // On a full sheet an existing detour may be unavoidable. Only enforce
    // a wider clearance after it has actually been established.
    const p = original.get(a), q = original.get(b);
    const s = sizes.get(a), t = sizes.get(b);
    if (Math.abs(p.x - q.x) >= (s.width + t.width)/2 + pad.width - 1e-8 ||
        Math.abs(p.y - q.y) >= (s.height + t.height)/2 + pad.height - 1e-8) return pad;
  }

  function distances(a, b, points) {
    const from = points.get(a), to = points.get(b);
    const s = sizes.get(a), t = sizes.get(b);
    const dx = to.x - from.x, dy = to.y - from.y;
    const pad = clearance(a, b);
    const x = (s.width + t.width) / 2 + (pad?.width ?? gap);
    const y = (s.height + t.height) / 2 + (pad?.height ?? gap);
    if (x - Math.abs(dx) <= 1e-8 || y - Math.abs(dy) <= 1e-8) return null;
    return [x - dx, y - dy, x + dx, y + dy];
  }

  // Equal shortest directions are compared before checking the boundary. A
  // blocked chain cannot reroute around the edge of the placement surface.
  function cost(id, direction, distance, points) {
    const { axis, sign } = direction;
    const probe = new Map(points), queue = [id];
    let travel = 0;
    const push = (key, amount) => {
      const p = probe.get(key);
      probe.set(key, { ...p, [axis]: p[axis] + amount * sign });
      travel += amount;
    };
    push(id, distance);
    for (const cur of queue) {
      for (const next of ids) {
        if (moving.has(next) || queue.includes(next)) continue;
        const overlap = distances(cur, next, probe);
        if (!overlap) continue;
        push(next, overlap[directions.indexOf(direction)]);
        queue.push(next);
      }
    }
    return { count: queue.length, travel };
  }
  function choose(id, overlap, preferred, points) {
    const shortest = Math.min(...overlap);
    if (overlap[directions.indexOf(preferred)] <= shortest + 4) return preferred;
    const ties = directions.filter((_, i) => overlap[i] === shortest);
    if (ties.length === 1) return ties[0];
    return ties.map((dir) => ({ dir, ...cost(id, dir, shortest, points) }))
      .sort((a,b) => a.count - b.count || a.travel - b.travel)[0].dir;
  }

  // Directly dragged cards cannot push one another sideways. When the front
  // card stops, constrain the trailing one at the face it would cross first.
  function contactAxis(a, b, overlap) {
    const from = positions.get(a), to = positions.get(b);
    const s = sizes.get(a), t = sizes.get(b);
    let last = -1, hit;
    for (const [axis, size] of [["x", "width"], ["y", "height"]]) {
      const diff = to[axis] - from[axis];
      const room = Math.abs(diff) - (s[size] + t[size]) / 2 - (clearance(a, b)?.[size] ?? gap);
      if (room < -1e-8) continue;
      const dir = directions.find((d) => d.axis === axis && d.sign === Math.sign(diff));
      const entry = Math.max(0, room) / (Math.max(0, room) + overlap[directions.indexOf(dir)]);
      if (entry > last) {
        last = entry;
        hit = dir;
      }
    }
    return hit;
  }

  function resolve(targets, direction) {
    // Replay from the press for passive cards so a vacated position becomes
    // available again. Active cards advance from the last accepted step.
    const points = new Map(original);
    const nextContacts = new Map();
    const queue = direct.map((id) => ({ id, root: id, direction }));
    for (const [id, p] of targets) points.set(id, p);
    for (let i = 0; i < queue.length; i++) {
      const { id, root, direction: preferred } = queue[i];
      for (const other of ids) {
        if (other === id) continue;
        const overlap = distances(id, other, points);
        if (!overlap) continue;
        const key = JSON.stringify([id, other]);
        const peer = moving.has(id) && moving.has(other) && contactAxis(id, other, overlap);
        const dir = peer || nextContacts.get(key) || contacts.get(key) ||
          choose(other, overlap, preferred, points);
        const { axis, sign } = dir;
        const distance = overlap[directions.indexOf(dir)];
        if (moving.has(other) || queue.length > ids.length * 3) {
          return { blocked: root, other, axis, sign, excess: distance };
        }
        const p = points.get(other);
        const value = p[axis] + sign * distance;
        const excess = Math.abs(value - clamp(other, axis, value));
        if (excess > 1e-8) return { blocked: root, other, axis, sign, excess };
        points.set(other, { ...p, [axis]: value });
        nextContacts.set(key, dir);
        queue.push({ id: other, root, direction: dir });
      }
    }
    return { points, nextContacts };
  }

  function step(dx, dy) {
    const targets = new Map();
    for (const id of direct) {
      const p = positions.get(id);
      targets.set(id, { x: clamp(id, "x", p.x + dx), y: clamp(id, "y", p.y + dy) });
    }
    // A blocked chain feeds its unsatisfied distance back to its driver.
    // Allow the remaining cards and the other axis to keep advancing.
    for (let attempt = 0; attempt < 4 * direct.length + 4; attempt++) {
      const result = resolve(targets, primary(dx, dy));
      if (result.points) {
        contacts = result.nextContacts;
        for (const [id, p] of result.points) positions.set(id, p);
        return;
      }
      const { blocked, other, axis, sign, excess } = result;
      function reduce(id, coord, towards) {
        const p = targets.get(id);
        if (!p) return false;
        const delta = p[coord] - positions.get(id)[coord];
        if (Math.abs(delta) <= 1e-8 || (towards && delta * towards < 0)) return false;
        p[coord] -= Math.sign(delta) * Math.min(excess, Math.abs(delta));
        return true;
      }
      const cross = axis === "x" ? "y" : "x";
      if (!reduce(blocked, axis, sign) && !reduce(other, axis, -sign) &&
          !reduce(blocked, cross) && !reduce(other, cross)) return;
    }
  }

  return (dx, dy) => {
    if (!dx && !dy) return;
    // Subdivide large jumps to catch contacts in the path, including a
    // pointerup outside the window without intervening pointermove events.
    const length = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.ceil(length / 24);
    for (let i = 0; i < steps; i++) {
      const fraction = Math.min(24, length - 24 * i) / length;
      step(dx * fraction, dy * fraction);
    }
    for (const [id, p] of positions) {
      const snap = (n) => Math.abs(n - Math.round(n)) < 1e-8 ? Math.round(n) : n;
      positions.set(id, { x: snap(p.x), y: snap(p.y) });
    }
  };
}
