"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { randomUUID } = require("node:crypto");
const { single, example } = require("./windows.cjs");
const { replaceFile, meta } = require("./checks.cjs");
const {
  state,
  post,
  getPid,
  openThread,
  watchPicker,
  fmt,
  wait,
  children,
  checkedDialog,
  selectFolder,
  fixture,
} = require("./native.cjs");

async function finishPicker(s, confirm = false) {
  const action = confirm ? "confirm current" : "cancel";
  await s.page.locator("#choose").click();
  const dlg = await wait(action + " dialog", () => checkedDialog(s));
  const button = await wait(action + " button", () =>
    children(s.pid, dlg.h, true).find(
      (w) => w.cls === "Button" && w.visible && w.enabled && w.id === (confirm ? 1 : 2),
    ),
  );
  global.checkDesktop(action + " folder", dlg.h, s.pid, { hwnd: fmt(dlg.h) });
  global.checkDesktop(action + " button", button.h, s.pid);
  const owner = [0];
  const thread = openThread(0x00100000, 0, getPid(dlg.h, owner));
  assert.ok(thread && owner[0] === s.pid);
  const start = Date.now(),
    released = watchPicker(thread, start);
  assert.ok(post(button.h, 0xf5, 0, 0));
  await wait(action + " dismissed", () => !checkedDialog(s));
  await s.page.locator("#choose:enabled").waitFor();
  const elapsed = Date.now() - start;
  const releaseMs = await released;
  assert.ok(elapsed <= 3000 && releaseMs !== null && releaseMs <= 10000);
  return { elapsed, releaseMs };
}
async function view(s) {
  return s.page.evaluate(() =>
    window.__TAURI__.core.invoke("refresh_folder", { project: "", revision: 0, force: false }),
  );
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
  await s.page.locator("#find").fill("증기");
  const before = await state(s);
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
  assert.equal(after.filter, "");
  assert.equal(after.nodes.length, 0);
  assert.equal(await s.page.locator("[data-list=external]").count(), 0);
  assert.ok(second.docs.some((d) => d.id === "shaft") && after.summary.includes("모순"));
  row.switched = true;
  // Do not enter a path. The shell must already be showing the last opened folder.
  row.confirmCurrent = await finishPicker(s, true);
  const reopened = await view(s);
  assert.notEqual(reopened.project, second.project, "the picker did not reopen the current folder");
  assert.equal(reopened.folder, path.basename(other));
  assert.ok(reopened.docs.some((d) => d.id === "shaft"));
  row.pickerStartedInLastFolder = true;
});
