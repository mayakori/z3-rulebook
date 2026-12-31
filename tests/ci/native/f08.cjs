"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example, openReader, closeReader } = require("./windows.cjs");

single("F08.UNDO", async (app,row)=>{
  const folder = await example(app,"창별 이력");
  const p = app.page;
  for (const key of ["Delete","Backspace"]) {
    await p.locator("#rg-board").focus();
    await p.keyboard.press(key);
    await p.locator("[data-el=t]").waitFor({state:"detached"});
    const hidden=await p.evaluate(async()=>{
      const {control}=await import(new URL("workspace.js",location.href).href);
      const {project}=await window.__TAURI__.core.invoke("refresh_folder",{project:"",revision:0,force:false});
      return (await control({command:"state",project,args:{}})).hidden;
    });
    assert.deepEqual(hidden,[]);
    await p.keyboard.press("Control+z");
    await p.locator("[data-el=t]").waitFor();
    assert.equal(await p.locator("#work-notice").textContent(),"실행 취소 배치 삭제");
  }
  const a = await openReader(app), b = await openReader(app);
  const doc = path.join(folder,"명제","출력 상한.md");
  const original = fs.readFileSync(doc,"utf8");
  const errors=[];
  for (const page of [p,a.page,b.page]) page.on("pageerror",e=>errors.push(e.name));
  const note = async (page,expected) => {
    await page.waitForFunction(text=>document.querySelector("#work-notice")?.textContent.trim()===text,expected);
    assert.equal(await page.locator("#work-notice strong").count(),1);
  };
  const pinned=async(r,on)=>{
    await r.page.locator(on ? '#article-star:enabled[aria-pressed="true"]' :
      '#article-star[hidden]:disabled[aria-pressed="false"]').waitFor({state:"attached"});
    assert.equal(await r.page.locator("#article-star").isVisible(),on);
    await r.page.waitForFunction(()=>document.querySelector("#position-state")?.textContent.includes("문서 전체 고정"));
  };
  await pinned(b,false);
  await a.page.locator("#body-edit").click();
  const input = a.page.locator(".cm-content");
  await input.focus();
  for (const key of ["Control+End", "Enter", "Enter"]) await a.page.keyboard.press(key);
  await a.page.keyboard.insertText("**F08 확인**");
  // Wait for the other window to observe the actual file without Ctrl+S.
  const editing = await input.elementHandle();
  await b.page.locator(".markdown-host strong").filter({hasText:"F08 확인"}).waitFor();
  const detail = await b.page.evaluate(()=>window.__TAURI__.core.invoke("read_article",{revision:0}));
  const noteFile=path.join(folder,detail.primaryNote.file);
  const rawNote=()=>fs.readFileSync(noteFile,"utf8");
  const prefix=rawNote().match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)[0];
  const reconstructed=()=>fs.readFileSync(doc,"utf8")+rawNote().slice(prefix.length);
  assert.ok(rawNote().includes("**F08 확인**"));
  assert.ok(!fs.readFileSync(doc,"utf8").includes("**F08 확인**"));
  assert.ok(rawNote().includes('기본대상: "c"'));
  assert.ok(await editing.evaluate(el => el.isConnected && el === document.activeElement));
  await a.page.keyboard.press("Control+e");
  await input.waitFor({state:"detached"});
  await pinned(b,false);
  await b.page.keyboard.press("Control+d");
  await pinned(a,true);
  await p.locator("#work-undo").click();
  await note(p,"실행 취소 배치");
  assert.equal(await p.locator("[data-el=t]").count(),0);
  await pinned(a,true);
  await a.page.keyboard.press("Control+z");
  await note(a.page,"실행 취소 본문 수정");
  assert.equal(reconstructed(),original);
  await b.page.locator(".markdown-host strong").filter({hasText:"F08 확인"}).waitFor({state:"detached"});
  await pinned(b,true);
  await b.page.keyboard.press("Control+z");
  await note(b.page,"실행 취소 고정 추가");
  await pinned(a,false);
  await p.keyboard.press("Control+y");
  await note(p,"다시 실행 배치");
  await p.locator("[data-el=t]").waitFor();
  await a.page.locator("#work-redo").click();
  await note(a.page,"다시 실행 본문 수정");
  await b.page.locator(".markdown-host strong").filter({hasText:"F08 확인"}).waitFor();
  await pinned(b,false);
  await b.page.keyboard.press("Control+Shift+z");
  await note(b.page,"다시 실행 고정 추가");
  await pinned(a,true);
  await pinned(b,true);
  await b.page.keyboard.press("Control+d");
  await pinned(a,false);
  await pinned(b,false);
  await b.page.keyboard.press("Control+z");
  await note(b.page,"실행 취소 고정 해제");
  await pinned(a,true);
  await pinned(b,true);
  await a.page.locator("#work-undo").click();
  await note(a.page,"실행 취소 본문 수정");
  row.original=rawNote().startsWith(prefix) && reconstructed()===original;
  row.separate=await p.locator("[data-el=t]").count()===1 && await b.page.locator("#article-star").getAttribute("aria-pressed")==="true";
  row.errors=errors.length;
  assert.deepEqual(errors,[]);
  await closeReader(app,b);await closeReader(app,a);
});
