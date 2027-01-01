"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const { single, example } = require("./windows.cjs");
const openSettings = require("./settings.cjs");
const { replaceFile, meta } = require("./checks.cjs");
const { finishPicker } = require("./picker.cjs");
const {
  children,
  fmt,
  state,
  checkWorkspaceSearch,
  selectFolder,
  fixture,
  wait,
} = require("./native.cjs");

async function view(s) {
  return s.page.evaluate(() =>
    window.__TAURI__.core.invoke("refresh_folder", { project: "", revision: 0, force: false }),
  );
}

async function workspaceControls(s, dir) {
  const page = s.page;
  const pathLabel = page.locator("#folder-path");
  assert.ok(await pathLabel.isVisible());
  assert.ok(await page.locator("#folder-parent").isVisible());
  assert.ok(await page.locator("#folder").isVisible());
  assert.equal(await pathLabel.textContent(), path.join(path.basename(path.dirname(dir)), path.basename(dir)));
  const help = await page.locator("#help").boundingBox();
  const settings = await page.locator("#settings").boundingBox();
  const work = await page.locator("#work").boundingBox();
  assert.ok(help.x < work.x + help.width && help.y + help.height > work.y + work.height - help.height);
  assert.ok(settings.x >= help.x + help.width && settings.x < help.x + 2 * help.width);
  assert.equal(settings.y, help.y);
  assert.equal(settings.width, help.width);
  assert.equal(settings.height, help.height);
  const icon = (id) => page.locator(id + " svg").evaluate((svg) => {
    const { width, height } = svg.getBoundingClientRect();
    return [width, height];
  });
  const size = await icon("#settings");
  assert.deepEqual(size, await icon("#help"));
  assert.ok(size.every((n) => n > 0));
  const { page: editor, win } = await openSettings(s);
  assert.ok(await editor.locator("#settings-sheet[open]").isVisible());
  await Promise.all([editor.waitForEvent("close"), editor.keyboard.down("Escape")]);
  assert.ok(editor.isClosed());
  await page.waitForFunction(() => document.activeElement.id === "settings");
  await page.keyboard.up("Escape");
  await wait("settings HWND closed", () => !children(s.pid).some(w=>fmt(w.h)===fmt(win.h)));
  const board = page.locator("#rg-board");
  const ratio = page.locator(".rg-ratio");
  const background = () => board.evaluate((el) => getComputedStyle(el).backgroundImage);
  assert.equal(await ratio.innerText(), "115%");
  assert.equal(await background(), "none");
  await board.press("f");
  const fitted = await ratio.innerText();
  assert.equal(await background(), "none");
  assert.ok(parseInt(fitted, 10) <= 100);
  const transform = () => page.locator("#rg-world").evaluate((el) => el.style.transform);
  const byKey = await transform();
  await page.locator("[data-camera=fit]").click();
  assert.equal(await transform(), byKey);
  await page.screenshot({ path: path.join(global.runFolder, "workspace.png") });
  return { help, settings, size, fitted };
}

async function libraryGestures(s, other) {
  const page = s.page;
  const dir = fixture("발전 설비 목록 예시");
  const source = path.join(dir, "요소", "증기터빈.md");
  const bytes = fs.readFileSync(source);
  await selectFolder(s, dir);
  const appZoom = await page.evaluate(async () => {
    const zoom = await import(new URL("app-zoom.js", location.href).href);
    await zoom.changeZoom(200);
    return zoom.currentZoom();
  });
  assert.equal(appZoom, 200);
  const turbine = page.locator("[data-list=t]");
  const resources = page.locator('[data-group="자원"]');
  const upgrade = page.locator('[data-group="강화"]');
  const order = () => page.locator("[data-group]").evaluateAll((els) => els.map((el) => el.dataset.group));
  const rows = (key) => page.locator(".rg-group").filter({
    has: page.locator('[data-group="' + key + '"]'),
  }).locator("[data-list]").evaluateAll((els) => els.map((el) => el.dataset.list));
  // A folder refresh can replace list buttons between separate CDP calls.
  // Check the current element and its hit target together before sending input.
  const centre = async (locator) => {
    let previous;
    return wait("stable centre of " + locator, async () => {
      const point = await locator.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
        if (!el.isConnected || !r.width || !r.height || !el.contains(document.elementFromPoint(x, y)))
          return null;
        return [x, y];
      }, null, { timeout: 500 });
      const stable = point && previous && point[0] === previous[0] && point[1] === previous[1];
      previous = point;
      return stable && point;
    }, 3000, 35);
  };
  const drag = async (from, to, marker) => {
    await page.mouse.move(...await centre(from));
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    assert.ok(await page.locator(".rg-ghost").isVisible());
    assert.ok(await page.locator(marker).isVisible(), marker);
    if (marker === ".rg-dropzone") {
      assert.equal(await page.locator(marker).innerText(), "");
      // Deliver an unchanged rescan while the pointer is still held.
      const dragging = await page.evaluate(async () => {
        const { control } = await import(new URL("workspace.js", location.href).href);
        const { project } = await window.__TAURI__.core.invoke("refresh_folder", {
          project: "", revision: 0, force: true,
        });
        const state = () => control({ command: "state", args: {}, project });
        await state(); // Don't lose the focus event to an earlier poll.
        window.dispatchEvent(new Event("focus"));
        return (await state()).dragging;
      });
      assert.equal(dragging, true);
      assert.ok(await page.locator(".rg-ghost").isVisible());
      assert.ok(await page.locator(marker).isVisible());
    }
    await page.mouse.up();
    assert.ok(await page.locator(".rg-ghost").isHidden());
  };
  // Keep both drag endpoints in the short list viewport at 200% zoom.
  await turbine.scrollIntoViewIfNeeded();
  await drag(turbine, await centre(page.locator("[data-list=o]")), '[data-insert="before"]');
  assert.deepEqual(await rows("설비"), ["t", "o"]);
  await resources.click();
  await drag(turbine, await centre(resources), '[data-insert="inside"]');
  assert.deepEqual(await rows("자원"), ["f", "s", "t"]);
  await turbine.press("Alt+ArrowUp");
  assert.ok(await turbine.evaluate((el) => document.activeElement === el));
  await page.locator('[data-group="설비"]').press("ArrowLeft");
  await upgrade.press("ArrowLeft");
  await upgrade.scrollIntoViewIfNeeded();
  await drag(resources, await centre(upgrade), '[data-insert="before"]');
  assert.deepEqual(await order(), ["자원", "강화", "설비"]);
  await resources.press("Alt+ArrowDown");
  assert.equal(await page.locator("[data-el]").count(), 0);
  await page.locator("[data-camera=in]").click();
  await turbine.scrollIntoViewIfNeeded();
  const board = await page.locator("#rg-board").boundingBox();
  const target = [Math.round(board.x + board.width * 0.6), Math.round(board.y + board.height * 0.3)];
  await drag(turbine, target, ".rg-dropzone");
  const actual = await centre(page.locator("[data-el=t].rg-active"));
  assert.ok(actual.every((v, i) => Math.abs(v - target[i]) <= 1));
  assert.equal(await page.locator("[data-el]").count(), 4);
  await selectFolder(s, other);
  await selectFolder(s, dir);
  await page.locator("[data-el=t].rg-active").waitFor({ state: "visible" });
  const sections = await order(), entries = await rows("자원");
  assert.deepEqual(sections, ["강화", "자원", "설비"]);
  assert.deepEqual(entries, ["f", "t", "s"]);
  assert.deepEqual(await centre(page.locator("[data-el=t].rg-active")), actual);
  const controls = await workspaceControls(s, dir);
  assert.deepEqual(fs.readFileSync(source), bytes);
  return { appZoom, target, actual, sections, entries, controls, sourceUnchanged: true };
}

single("OPEN", async (s, row) => {
  const dir = await example(s, "열기");
  const report = path.join(dir, ".gamerules/verification.json");
  const bytes = fs.readFileSync(report);
  const original = JSON.parse(bytes);
  const first = await view(s);
  assert.equal(first.report.z3.runId, original.runId);
  row.knownId = first.docs.find((d) => d.name === "증기터빈").id;
  assert.equal(row.knownId, "t");
  await checkWorkspaceSearch(s.page);
  await s.page.locator("#rg-lib [data-group=강화]").click();
  const before = await state(s);
  assert.deepEqual(before.folded, ["강화"]);
  row.cancel = await finishPicker(s);
  assert.deepEqual(await state(s), before);
  assert.equal((await view(s)).project, first.project);
  row.cancelPreserved = true;
  row.reportStates = [first.report.state];
  replaceFile(report, JSON.stringify({ v: 2, state: "pending", runId: randomUUID() }));
  await s.page.waitForFunction(
    () =>
      document.querySelector("#summary").textContent === "결과 갱신 대기" &&
      !document.querySelector(".rg-mark.rg-err"),
  );
  row.reportStates.push((await view(s)).report.state);
  replaceFile(report, bytes);
  await s.page.locator("[data-mark=c].rg-err").waitFor();
  const complete = await view(s);
  row.reportStates.push(complete.report.state);
  row.reportTarget = complete.report.issues[0].targets[0];
  assert.equal(row.reportTarget, original.issues[0].targets[0]);
  assert.deepEqual(row.reportStates, ["complete", "pending", "complete"]);
  const added = path.join(dir, "요소", "외부.md");
  fs.writeFileSync(added, "---\nID: external\n종류: 노드\n이름: 증기 분배기\n---\n본문\n", { flag: "wx" });
  await s.page.locator("[data-list=external]").waitFor();
  await s.page.waitForFunction(() =>
    document.querySelector("#summary").textContent.includes("재검증 필요"),
  );
  row.addedId = (await view(s)).docs.find((d) => d.name === "증기 분배기").id;
  assert.equal(row.addedId, "external");
  const other = fixture("변경-" + meta.run, "Z3 발전 효율");
  row.switchMs = await selectFolder(s, other);
  const second = await view(s);
  const after = await state(s);
  assert.notEqual(second.project, first.project);
  assert.equal(after.query, "");
  assert.deepEqual(after.folded, []);
  assert.equal(after.nodes.length, 0);
  assert.equal(await s.page.locator("[data-list=external]").count(), 0);
  assert.ok(second.docs.some((d) => d.id === "shaft") && after.summary.includes("모순"));
  row.titleAfterSwitch = children(s.pid).find((w) => fmt(w.h) === fmt(s.handle))?.title;
  assert.equal(row.titleAfterSwitch, s.tag);
  assert.equal(await s.page.title(), s.tag);
  row.switched = true;
  // Do not enter a path. The shell must already be showing the last opened folder.
  row.confirmCurrent = await finishPicker(s, true);
  const reopened = await view(s);
  assert.notEqual(reopened.project, second.project, "the picker did not reopen the current folder");
  assert.equal(reopened.folder, path.basename(other));
  assert.ok(reopened.docs.some((d) => d.id === "shaft"));
  row.pickerStartedInLastFolder = true;
  row.library = await libraryGestures(s, other);
});
