"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { single, openReader, closeReader } = require("./windows.cjs");
const { base, selectFolder, hash } = require("./native.cjs");
single("REPORT", async (s, row) => {
  row.reports = [];
  for (const [status, verdict] of [
    ["unsat", "범위 내 반례 없음"],
    ["sat", "반례 발견"],
    ["unknown", "미판정"],
  ]) {
    const dir = path.join(base, "data", "report-" + status);
    const file = path.join(dir, ".gamerules", "verification.json");
    const data = JSON.parse(fs.readFileSync(file));
    const query = data.queries["all/counterexample/c"];
    assert.equal(query.result, status);
    await selectFolder(s, dir);
    await s.page.locator("[data-list=t]").click();
    const r = await openReader(s);
    const facts = r.page.locator(".facts");
    const proof = facts.locator(".proof-details");
    if (!await proof.evaluate(el => el.open)) await proof.locator(":scope > summary").click();
    const title = await facts.locator(".query-target .query-row").last().textContent();
    const result = {
      status,
      claim: r.id,
      verdict: title,
      run: data.runId,
      sha256: hash(file),
      hwnd: r.hwnd,
    };
    row.reports.push(result);
    assert.equal(query.target, r.id);
    assert.ok(title.includes(verdict) && title.includes(status.toUpperCase()), title);
    assert.ok((await facts.locator(".z3-heading").textContent()).includes(data.runId));
    assert.ok((await r.page.locator(".reading .markdown-host").first().textContent()).includes("D05 규칙 설명"));
    result.htmlInert = await r.page.evaluate(
      () => window.__rgUnsafe === undefined && !document.querySelector(".markdown-host script"),
    );
    assert.ok(result.htmlInert);
    if (status === "sat") {
      const issue = data.issues.find((i) => i.targets.includes(r.id));
      assert.ok((await facts.innerText()).includes(issue.message));
      const values = await facts
        .locator(".model tbody tr")
        .evaluateAll((rows) =>
          Object.fromEntries(rows.map((tr) => [tr.cells[0].innerText, tr.cells[1].innerText])),
        );
      for (const key of ["steam", "oil"]) {
        const m = query.model[key];
        assert.equal(values[m.label], m.value + " " + m.unit);
        result[key] = values[m.label];
      }
    } else {
      assert.equal(await facts.locator(".model").count(), 0);
      if (status === "unknown") {
        assert.ok(query.reason && (await facts.innerText()).includes(query.reason));
        result.reason = query.reason;
      }
    }
    result.matches = true;
    result.closeMs = await closeReader(s, r);
  }
});
