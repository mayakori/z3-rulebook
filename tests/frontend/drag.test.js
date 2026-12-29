import { beforeEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { createBoard, locate, vacant } = await import("../../src/board.js");
const select = vi.fn();
const graph = createBoard({ select });
const board = find("#rg-board");
const captures = new Set();
board.setPointerCapture = vi.fn((id) => captures.add(id));
board.hasPointerCapture = (id) => captures.has(id);
board.releasePointerCapture = (id) => captures.delete(id);

beforeEach(() => {
  select.mockClear();
  captures.clear();
  board.setPointerCapture.mockClear();
  const nodes = ["t", "o"].map((id) => ({ id, name: id, kind: "node" }));
  graph.render(
    { placed: new Set(["t", "o"]), selected: "t", mark: null },
    { nodes, byId: new Map(nodes.map((n) => [n.id, n])) },
    new Set(),
    true,
    {
      positions: [
        ["t", { x: 0, y: 0 }],
        ["o", { x: 300, y: 180 }],
      ],
      camera: { x: 0, y: 0, z: 1 },
      fitted: false,
    },
  );
});

function point(type, x, y) {
  const ev = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(ev, { pointerId: { value: 7 }, isPrimary: { value: true } });
  (type === "pointerdown" ? find("[data-el=o]") : board).dispatchEvent(ev);
  if (type === "pointerup") captures.clear(); // browser's implicit release
}

function drag(task, x, y, cancel = false) {
  point("pointerdown", 300, 180);
  point("pointermove", x, y);
  if (cancel) {
    expect(board.hasPointerCapture(7)).toBe(true);
    board.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    task.meta.capturedAfterEsc = board.hasPointerCapture(7);
    expect(board.hasPointerCapture(7)).toBe(false);
  }
  point("pointerup", x, y);
  expect(board.setPointerCapture).toHaveBeenCalledWith(7);
  expect(select.mock.calls).toEqual(cancel ? [] : [["o"]]);
  expect(ipc).not.toHaveBeenCalled();
  const positions = new Map(graph.snapshot().positions);
  task.meta.x = positions.get("o").x;
  task.meta.y = positions.get("o").y;
  task.meta.selections = select.mock.calls.length;
  task.meta.commands = ipc.mock.calls.length;
  expect(positions.get("t")).toEqual({ x: 0, y: 0 });
  return positions.get("o");
}

test("4px moves select without displacement", ({ task }) => {
  expect(drag(task, 304, 180)).toEqual({ x: 300, y: 180 });
});
test("exactly 5px commits the drag", ({ task }) => {
  expect(drag(task, 305, 180)).toEqual({ x: 305, y: 180 });
});
test("a 3 by 4 diagonal reaches the Euclidean threshold", ({ task }) => {
  expect(drag(task, 303, 184)).toEqual({ x: 303, y: 184 });
});
test("escape cancels movement and a late pointerup cannot commit it", ({ task }) => {
  expect(drag(task, 311, 180, true)).toEqual({ x: 300, y: 180 });
  expect(find(".rg-active").dataset.el).toBe("t");
});

test("generated placements are reproducible and collision free", ({ task }) => {
  const seed = 28028;
  task.meta.seed = seed;
  const generate = () => {
    let state = seed;
    const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0);
    const points = [];
    for (let i = 0; i < 64; i++) {
      const origin = { x: (random() % 480) - 240, y: (random() % 300) - 150 };
      const next = locate(origin, points, i % 2 === 0);
      expect(vacant(next, points), "seed=" + seed + " step=" + i).toBe(true);
      for (const p of points) {
        expect(Math.abs(next.x - p.x) >= 162 || Math.abs(next.y - p.y) >= 66).toBe(true);
      }
      points.push(next);
    }
    return points;
  };
  const first = generate();
  task.meta.placements = first.length;
  expect(generate()).toEqual(first);
});
