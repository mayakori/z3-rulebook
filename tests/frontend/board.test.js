import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

mount("workspace.html", "main");
const { createBoard } = await import("../../src/board.js");
const board = createBoard({});

function renderPair(x, y, extra = [], bounds) {
  const positions = [
    ["a", { x: 0, y: 0 }],
    ["b", { x, y }],
    ...extra,
  ];
  const nodes = positions.map(([id]) => ({ id, kind: "node", name: id }));
  const claim = { id: "c", kind: "relation", nodes: ["a", "b"], name: "출력 상한" };
  const byId = new Map([...nodes, claim].map((doc) => [doc.id, doc]));
  board.render(
    { placed: new Set(nodes.map((n) => n.id)), selected: "a", mark: "c" },
    { byId, nodes },
    new Set(["c"]),
    true,
    { positions, bounds, fitted: true, camera: { x: 0, y: 0, z: 1 } },
  );
  const wire = find('[data-wire="c"]');
  expect(wire.children).toHaveLength(1);
  expect(wire.getAttribute("stroke-dasharray")).toBe("6 4");
  const d = wire.querySelector("path").getAttribute("d");
  expect(d.match(/[a-z]/gi)).toEqual(["M", "C"]);
  const coords = d.split(/[MC,\s]+/).filter(Boolean).map(Number);
  expect(coords).toHaveLength(8);
  const mark = find('[data-mark="c"]');
  expect(mark.getAttribute("aria-pressed")).toBe("true");
  // A single cubic passes through the label even if another card displaces it.
  for (const [i, prop] of ["left", "top"].entries()) {
    const mid =
      (coords[i] + 3 * coords[i + 2] + 3 * coords[i + 4] + coords[i + 6]) / 8;
    expect(mid).toBeCloseTo(parseFloat(mark.style[prop]));
  }
  return coords;
}

test("one curve exits the facing card edges for diagonal and aligned pairs", () => {
  const [x, y, cx, cy, dx, dy, endX, endY] = renderPair(161, -161);
  expect([y, endY]).toEqual([-29, -132]);
  expect(x).toBeGreaterThan(0);
  expect(x).toBeLessThan(77);
  expect([cx, cy, dx, dy]).toEqual([x, -80.5, endX, -80.5]);
  expect(renderPair(-322, 0)).toEqual([-77, 0, -161, 0, -161, 0, -245, 0]);
  expect(renderPair(0, 158)).toEqual([0, 29, 0, 79, 0, 79, 0, 129]);
});

test("a card at the midpoint moves the label without breaking the curve", () => {
  renderPair(644, 0, [["middle", { x: 322, y: 0 }]]);
  expect(Math.abs(parseFloat(find('[data-mark="c"]').style.top))).toBeGreaterThan(40);
});

test("a short label stays on the chord when the gap between cards fits it", () => {
  // jsdom has no layout. The 66px label fits in a 91px gap at any zoom.
  let labelWidth = 66;
  const size = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function () {
    return this.classList.contains("rg-mark") ? labelWidth : 0;
  });
  try {
    const [, , cx, , dx] = renderPair(245, -45);
    expect([cx, dx]).toEqual([122.5, 122.5]);
    expect(find('[data-mark="c"]').style.top).toBe("-22.5px");
    labelWidth = 142;
    // With room, the wider label separates the endpoints. A full sheet
    // must retain the original detour instead of moving a card out of bounds.
    const [, , pushedCx, , pushedDx] = renderPair(245, -45);
    expect([pushedCx, pushedDx]).toEqual([154, 154]);
    expect(find('[data-mark="c"]').style.top).toBe("-22.5px");
    const [, , wideCx, , wideDx] = renderPair(245, -45, [],
      {left:-77, right:322, top:-100, bottom:100});
    expect([wideCx, wideDx]).toEqual([122.5, 122.5]);
    expect(find('[data-mark="c"]').style.top).not.toBe("-22.5px");
  } finally {
    size.mockRestore();
  }
});
