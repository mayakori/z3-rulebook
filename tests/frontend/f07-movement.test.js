import { expect, test } from "vitest";

async function scene(points, selected = "t", width = 600, height = 360) {
  const { createMovement } = await import("../../src/graph-movement.js");
  const positions = new Map(points.map(([x,y], i) => ["tof"[i], { x, y }]));
  const sizes = new Map([...positions.keys()].map((id) => [id, { width:144, height:84 }]));
  const advance = createMovement(positions, sizes, new Set(selected), { left:0, top:0, right:width, bottom:height });
  return (dx, dy) => {
    advance(dx,dy);
    return Array.from(positions.values(), (p) => [p.x,p.y]);
  };
}
const line = [[110,180],[300,180],[467,180]];
const corner = [[146,100],[300,186],[456,186]];

test("F07 pushing follows contact, restores free neighbours and never tunnels", async () => {
  const move = await scene(line);
  expect(move(108,0)).toEqual([[218,180],[368,180],[518,180]]);
  expect(move(-8,0)).toEqual([[210,180],[360,180],[510,180]]);
  expect(move(0,-108)).toEqual([[210,72],[300,180],[467,180]]);
  expect(move(166,0)).toEqual([[376,72],[300,180],[467,180]]);
  const fast = await scene(line);
  expect(fast(900,0)).toEqual([[228,180],[378,180],[528,180]]);
  expect(fast(0,-64)).toEqual([[228,116],[378,180],[528,180]]);
  expect(fast(-10,0)).toEqual([[218,116],[368,180],[518,180]]);
});

test("F07 the four pixel preference is inclusive and locks until separation", async () => {
  const move = await scene(corner);
  expect(move(12,0)).toEqual([[158,100],[308,186],[458,186]]);
  expect(move(60,0)).toEqual([[218,100],[368,186],[518,186]]);
  const shorter = await scene(corner);
  expect(shorter(13,0)).toEqual([[159,100],[300,190],[456,186]]);
});

test("F07 group movement limits only blocked axes and preserves six pixels", async () => {
  const touching = await scene([[378,100],[528,186]], "to");
  expect(touching(13,-5)).toEqual([[378,95],[528,181]]);
  const vertical = await scene([[200,228],[346,318]], "to");
  expect(vertical(-5,13)).toEqual([[195,228],[341,318]]);
  const first = await scene([[130,130],[468,270]],"to");
  expect(first(160,-60)).toEqual([[290,70],[528,210]]);
  const second = await scene([[122,88],[486,262]],"to");
  expect(second(136,-118)).toEqual([[258,42],[528,144]]);
  const full = await scene([[72,42],[252,42],[402,42]],"t",474,84);
  expect(full(84,0)).toEqual([[102,42],[252,42],[402,42]]);
  const both = await scene(line,"to");
  expect(both(300,0)).toEqual([[228,180],[378,180],[528,180]]);
});
