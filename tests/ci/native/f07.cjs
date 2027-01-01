"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { single, example } = require("./windows.cjs");
const { fixture, selectFolder } = require("./native.cjs");

// All pointer and key events go to the runner's verified WebView only.
single("F07.MULTI", async (app, row, attempt) => {
  await example(app, "다중선택");
  const p = app.page;
  async function shot(file) {
    if (attempt !== 1) return;
    const cdp = await p.context().newCDPSession(p);
    try {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(global.runFolder, file), Buffer.from(data, "base64"));
    } finally {
      await cdp.detach();
    }
  }
  // Wait for the new layout to receive pointer events after a selection
  // change or undo. Check the actual press as well as the intended point.
  async function pressLabel(id, at, shift) {
    const selector = "[data-mark=" + id + "]";
    await p.locator(selector).hover();
    await p.mouse.move(...at);
    await p.waitForFunction(({ selector, at }) => {
      const el = document.elementFromPoint(...at)?.closest("[data-mark]");
      return el?.matches(selector) && el.matches(":hover");
    }, { selector, at });
    await p.evaluate(() => {
      window.f07Press = null;
      document.addEventListener("pointerdown", (ev) => {
        const owner = document.querySelector("#rg-board");
        window.f07Press = { id: ev.target.closest("[data-mark]")?.dataset.mark,
          shift: ev.shiftKey, captured: owner.hasPointerCapture(ev.pointerId) };
      }, { once: true });
    });
    await p.mouse.down();
    assert.deepEqual(await p.evaluate(() => window.f07Press), { id, shift, captured:true });
  }
  row.appZoom = await p.evaluate(async () => {
    const zoom = await import(new URL("app-zoom.js", location.href).href);
    await zoom.waitForZoom();
    return zoom.currentZoom();
  });
  assert.equal(row.appZoom, 200);
  const active = () => p.locator(".rg-active").evaluateAll((els) => els.map(e => e.dataset.el).sort());
  const centre = async (selector) => {
    const box = await p.locator(selector).boundingBox();
    assert.ok(box);
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  };
  const t = "[data-el=t]", o = "[data-el=o]";
  await p.locator(o).click({ modifiers: ["Shift"] });
  row.selected = await active();
  assert.deepEqual(row.selected, ["o","t"]);
  assert.match(await p.locator(".rg-identity h2").textContent(), /석유 발전기 - 선택 2개/);

  const from = await centre(t);
  const before = await centre(o);
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(from[0] + 12, from[1] + 8);
  await p.mouse.up();
  row.deltas = [];
  for (const [selector, origin] of [[o,before],[t,from]]) {
    const after = await centre(selector);
    row.deltas.push(after.map((n, i) => n - origin[i]));
    assert.ok(Math.abs(after[0]-origin[0]-12) <= 1 && Math.abs(after[1]-origin[1]-8) <= 1);
  }
  row.moved = await active();
  assert.deepEqual(row.moved, row.selected);
  await p.locator(o).click({ modifiers: ["Control"] });
  assert.deepEqual(await active(), ["t"]);
  // At 200% the compact arrangement can put another card between the
  // centre of the label and the target. Start inside the edge facing it.
  const target = await centre(o);
  const labelBox = await p.locator("[data-mark=c]").boundingBox();
  const mark = [
    target[0] < labelBox.x + labelBox.width / 2
      ? Math.ceil(labelBox.x + 0.5) : Math.floor(labelBox.x + labelBox.width - 0.5),
    Math.round(labelBox.y + labelBox.height / 2),
  ];
  // This gesture targets the label and oil card only. Verify its footprint
  // before dragging: a fractional overlap with the steam card selects it.
  const steam = await p.locator("[data-el=s]").boundingBox();
  assert.ok(steam);
  const intersects = box =>
    Math.min(Math.max(mark[0],target[0]),box.x+box.width) > Math.max(Math.min(mark[0],target[0]),box.x) &&
    Math.min(Math.max(mark[1],target[1]),box.y+box.height) > Math.max(Math.min(mark[1],target[1]),box.y);
  assert.ok(intersects(labelBox) && intersects(await p.locator(o).boundingBox()));
  assert.equal(intersects(steam), false, JSON.stringify({mark,target,steam}));
  assert.equal(await p.evaluate(([x,y]) => document.elementFromPoint(x,y)
    ?.closest("[data-mark]")?.dataset.mark, mark), "c");
  await p.keyboard.down("Shift");
  await pressLabel("c", mark, true);
  await p.keyboard.up("Shift");
  await p.mouse.move(...target);
  await p.locator(".rg-marquee").waitFor({state:"attached"});
  await shot("marquee.png");
  await p.mouse.up();
  row.mixed = await active();
  row.claim = await p.locator("[data-mark=c]").getAttribute("aria-pressed");
  assert.deepEqual(row.mixed, ["o","t"]);
  assert.equal(row.claim, "true");
  await p.locator(t).click({button:"right"});
  await p.locator("[data-graph-action=related]").waitFor();
  await shot("menu.png");
  await p.keyboard.press("Escape");
  await p.locator("[data-graph-action=related]").waitFor({state:"hidden"});
  await p.locator(t).click({button:"right"});
  await p.locator("[data-graph-action=related]").waitFor();
  const maximize = p.locator(".titlebar [data-action=toggle]");
  await maximize.click();
  await p.locator("[data-graph-action=related]").waitFor({state:"hidden"});
  await p.locator('.titlebar [data-action=toggle][aria-label="복원"]').waitFor();
  await maximize.click();
  await p.locator('.titlebar [data-action=toggle][aria-label="최대화"]').waitFor();
  await p.locator("#rg-board").focus();
  await p.keyboard.press("Delete");
  row.hidden = await p.locator(t + "," + o).count();
  assert.equal(row.hidden, 0);
  await p.keyboard.press("Control+z");
  row.restored = await active();
  assert.deepEqual(row.restored, ["o","t"]);

  // Move the centre of one label onto the other. Inspect both visible
  // rectangles and the graph coordinates independently of node size.
  const source = "[data-mark=b]", other = "[data-mark=c]";
  const layout = () => p.evaluate(() => {
    const positions = (selector) => [...document.querySelectorAll(selector)]
      .map(el => [el.style.left, el.style.top, el.getAttribute("aria-pressed")]);
    return { cards: positions(".rg-vertex"), labels: positions(".rg-mark") };
  });
  const original = await layout();
  const start = await centre(source), end = await centre(other);
  await pressLabel("b", start, false);
  await p.mouse.move(...end, { steps: 12 });
  await p.mouse.up();
  const displaced = await centre(other);
  const arrived = await centre(source);
  row.labelGap = await p.evaluate(([first, second]) => {
    const a = document.querySelector(first).getBoundingClientRect();
    const b = document.querySelector(second).getBoundingClientRect();
    const z = new DOMMatrix(document.querySelector("#rg-world").style.transform).a;
    return Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom) / z;
  }, [source, other]);
  row.labelPush = displaced.some((n, i) => Math.abs(n - end[i]) > 1) &&
    arrived.every((n, i) => Math.abs(n - end[i]) <= 1);
  assert.ok(row.labelPush && row.labelGap >= 5.5, JSON.stringify({start,end,displaced,arrived,gap:row.labelGap}));
  assert.deepEqual((await layout()).cards, original.cards);
  assert.deepEqual(await active(), ["o","t"]);
  await shot("label-push.png");
  await p.keyboard.press("Control+z");
  row.labelUndo = JSON.stringify(await layout()) === JSON.stringify(original);
  assert.equal(row.labelUndo, true);

  const nodeBefore = await centre(t);
  await pressLabel("c", await centre(other), false);
  await p.mouse.move(...nodeBefore, {steps:12});
  await p.mouse.up();
  const nodeAfter = await centre(t);
  const labelAfter = await centre(other);
  row.cardsStationary = nodeAfter.every((n,i) => n === nodeBefore[i]) &&
    labelAfter.every((n,i) => Math.abs(n - nodeBefore[i]) <= 1);
  assert.ok(row.cardsStationary, JSON.stringify({nodeBefore,nodeAfter,labelAfter}));
  assert.deepEqual(await active(), ["o","t"]);
  assert.deepEqual((await layout()).cards, original.cards);
  await shot("label-over-card.png");
  // c was moved manually. Dragging the selected pair from o must carry c
  // with t in the graph's own coordinate system, including at 200% app zoom.
  const carried = await layout();
  const oilBefore = await centre(o);
  await p.mouse.move(...oilBefore);
  await p.mouse.down();
  try {
    await p.mouse.move(oilBefore[0]-12,oilBefore[1],{steps:4});
  } finally {
    await p.mouse.up();
  }
  const dragged = await centre(t), following = await centre(other);
  assert.ok(Math.abs(dragged[0]-nodeAfter[0])>5);
  assert.ok(following.every((n,i)=>Math.abs(n-dragged[i])<=1));
  await p.keyboard.press("Control+z");
  assert.deepEqual(await layout(),carried);
  await p.keyboard.press("Control+z");
  assert.deepEqual(await layout(), original);

  await selectFolder(app, fixture("F07-batch-" + app.pid + "-" + attempt));
  const turbine = p.locator("[data-list=t]");
  const oil = p.locator("[data-list=o]");
  const rows = (group) => p.locator(".rg-group")
    .filter({has:p.locator('[data-group="' + group + '"]')})
    .locator("[data-list]").evaluateAll(els => els.map(el => el.dataset.list));
  await turbine.click({modifiers:["Control"]});
  await oil.click({modifiers:["Shift"]});
  assert.equal(await p.locator(".is-picked").count(), 2);
  assert.equal(await p.locator("[data-el]").count(), 0);
  await turbine.press("Alt+ArrowUp");
  row.listOrder = await rows("강화");
  assert.deepEqual(row.listOrder, ["u","o","t"]);
  await turbine.press("Control+z");
  assert.deepEqual(await rows("설비"), ["o","t"]);
  await turbine.scrollIntoViewIfNeeded();
  await shot("list-selection.png");
  await turbine.hover();
  await p.mouse.down();
  const canvas = await centre("#rg-board");
  await p.mouse.move(...canvas, {steps:10});
  await p.locator(".rg-ghost:visible").waitFor();
  assert.match(await p.locator(".rg-ghost").innerText(), /2개/);
  await p.mouse.up();
  row.listDrop = await active();
  assert.deepEqual(row.listDrop, ["o","t"]);
  assert.equal(await p.locator("[data-el]").count(), 2);
  assert.ok((await centre(t)).every((n,i) => Math.abs(n-canvas[i]) <= 1));
  await p.keyboard.press("Control+z");
  assert.equal(await p.locator("[data-el]").count(), 0);
  await p.locator("#list-select").click();
  await turbine.click();
  await oil.click();
  await p.locator("#list-place").click();
  assert.deepEqual(await active(), ["o","t"]);
  assert.equal(await p.locator("[data-el]").count(), 2);
  await shot("list-placed.png");
  // Check a stationary pointer as Ctrl changes. Both the visual dot lattice
  // and the two card centres use the same transform at the fitted scale.
  const coords = () => p.evaluate(() => {
    const position = id => {
      const el = document.querySelector("[data-el=" + id + "]");
      return [parseFloat(el.style.left), parseFloat(el.style.top)];
    };
    return { o:position("o"), t:position("t") };
  });
  const initial = await coords();
  const zoom = await p.evaluate(() => new DOMMatrix(document.querySelector("#rg-world").style.transform).a);
  const [gx, gy] = await centre(o);
  await p.mouse.move(gx, gy);
  await p.mouse.down();
  await p.mouse.move(gx + Math.round((20-initial.o[0])*zoom), gy + Math.round((28-initial.o[1])*zoom));
  const free = await coords();
  assert.notDeepEqual(free.o, [16,32]);
  await p.keyboard.down("Control");
  const snapped = await coords();
  row.snap = snapped.o;
  assert.deepEqual(row.snap, [16,32]);
  assert.deepEqual(snapped.t.map((v,i)=>v-snapped.o[i]),initial.t.map((v,i)=>v-initial.o[i]));
  row.gridAligned = await p.locator(o).evaluate(el => {
    const board = document.querySelector("#rg-board");
    const style = getComputedStyle(board);
    const pitch = parseFloat(style.backgroundSize);
    const r = board.getBoundingClientRect(), card = el.getBoundingClientRect();
    const onDot = (v, offset) => {
      const n = (v - parseFloat(offset)) / pitch - 0.5;
      return Math.abs(n - Math.round(n)) * pitch < 0.5;
    };
    return board.classList.contains("rg-snapping") && style.backgroundImage.includes("radial-gradient") &&
      onDot(card.x + card.width / 2 - r.x, style.backgroundPositionX) &&
      onDot(card.y + card.height / 2 - r.y, style.backgroundPositionY);
  });
  assert.ok(row.gridAligned);
  await shot("grid-snap.png");
  await p.keyboard.up("Control");
  assert.equal(await p.locator("#rg-board").evaluate(el => getComputedStyle(el).backgroundImage), "none");
  row.snapReleased = JSON.stringify(await coords()) === JSON.stringify(free);
  assert.ok(row.snapReleased);
  await p.keyboard.down("Control");
  await p.mouse.up();
  await p.keyboard.up("Control");
  assert.deepEqual(await coords(), snapped);
  await p.keyboard.press("Control+z");
  row.snapUndo = JSON.stringify(await coords()) === JSON.stringify(initial);
  assert.ok(row.snapUndo);
}, 3);
