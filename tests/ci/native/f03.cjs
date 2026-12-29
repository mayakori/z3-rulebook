"use strict";
// Only the disposable A checkout is instrumented. The regular dev launcher,
// fsync, publication, process teardown and reopen paths run unchanged.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { boot, state, wait, selectFolder } = require("./native.cjs");
const { end, tree } = require("./checks.cjs");

function insertBarriers(source) {
  const line = "publish(dir, DONE, None, &done).map_err(|_| WRITE_ERROR)?;";
  assert.equal(source.split(line).length, 2);
  function barrier(point) {
    return `
        if let Some(control) = std::env::var_os("RULEGRAPH_CI_HOLD") {
            let marker = std::path::Path::new(&control);
            if marker.join("arm-${point}").is_file() {
                std::fs::write(marker.join("reached"), "${point}").expect("mark test phase");
                std::thread::sleep(std::time::Duration::from_secs(20));
            }
        }
`;
  }
  return source.replace(line, barrier("before") + line + barrier("after"));
}

async function interruptPersonal(folder, phase) {
  const writer = await boot("A", "kill-f03-" + phase);
  const processes = tree(writer);
  await selectFolder(writer, folder);
  assert.equal((await state(writer)).active, "t");
  const store = path.join(writer.root, ".harness/dev/appdata/personal");
  const locate = (file) => fs.readdirSync(store)
    .map((name) => path.join(store, name))
    .filter((dir) => fs.existsSync(path.join(dir, file)));
  fs.writeFileSync(path.join(writer.barrier, "arm-" + phase), "", { flag: "wx" });
  await writer.page.locator("[data-list=o]").click();
  const marker = path.join(writer.barrier, "reached");
  await wait("F03 " + phase, () => fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === phase);
  const [dir, ...others] = locate(".pending.json");
  assert.ok(dir && !others.length);
  const selected = () => JSON.parse(fs.readFileSync(path.join(dir, "workspace.json"), "utf8")).selected;
  const done = () => fs.existsSync(path.join(dir, ".complete.json"));
  assert.equal(selected(), "o");
  assert.equal(done(), phase === "after");
  const forced = await end(writer, true, processes);
  assert.equal(done(), phase === "after");
  const reader = await boot("A", "reopen-f03-" + phase);
  tree(reader);
  await selectFolder(reader, folder);
  const active = (await state(reader)).active;
  assert.equal(active, phase === "before" ? "t" : "o");
  assert.equal(selected(), active);
  assert.deepEqual(locate(".pending.json"), []);
  assert.equal(done(), false);
  const status = await reader.page.locator("#status").textContent();
  assert.ok(status.includes(phase === "before" ? "복구" : "저장됨"));
  return { phase, replaced: "o", committed: phase === "after", active, status, forced, exit: await end(reader) };
}
module.exports = { insertBarriers, interruptPersonal };
