"use strict";

// Exercise the reader through real pointer and keyboard input inside the
// runner's private desktop. All file assertions use the scenario copy.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { wait, fmt, fixture, selectFolder } = require("./native.cjs");
const { single, example, openReader, closeReader, readers } = require("./windows.cjs");

const activeTab = "#document-tabs [role=tab][aria-selected=true]";
const noteSelector = id => '#document-tabs [role=tab][data-id="' + id + '"]';
const current = p => p.locator(activeTab).getAttribute("data-id");
const selected = (p, id) => p.locator(noteSelector(id) + "[aria-selected=true]").waitFor();

async function screenshot(page, file) {
  const client = await page.context().newCDPSession(page);
  try {
    const pixels = await client.send("Page.captureScreenshot");
    fs.writeFileSync(path.join(global.runFolder, file + ".png"), Buffer.from(pixels.data, "base64"));
  } finally {
    await client.detach();
  }
}

async function checkSearchFrame(page, searching, term) {
  const state=await page.locator("#command-palette").evaluate(el=>{
    const frame=getComputedStyle(el,"::after");
    const matches=[...CSS.highlights.get("rulegraph-reader-find") || []]
      .filter(range=>range.startContainer.parentElement.closest(".markdown-host"));
    return {
      framed:frame.content!=="none" && frame.display!=="none" && frame.borderTopStyle==="solid",
      text:matches.map(range=>range.toString()).join("").replace(/\s/g,""),
      query:el.querySelector("#palette-query").value,
    };
  });
  assert.equal(state.framed,searching);
  assert.equal(state.query,term);
  assert.ok(state.text.includes(term.replace(/\s/g,"")),JSON.stringify(state));
}

async function escapeWindow(app, reader) {
  const {page, hwnd, win} = reader;
  const handles = () => readers(app).map(w => fmt(w.h)).sort();
  const before = handles();
  assert.ok(before.includes(hwnd));
  global.checkDesktop("reader-close",win.h,app.pid,{hwnd});
  // Verify actual HWND teardown, not a tab switch or a hidden editor.
  await page.keyboard.press("Escape").catch(error => { if (!page.isClosed()) throw error; });
  await wait("Escape closes the current reader", () => page.isClosed() && !handles().includes(hwnd), 10000, 20);
  assert.deepEqual(handles(), before.filter(h => h !== hwnd));
  assert.ok(!app.page.isClosed());
}

async function closeAfterTyping(app, reader, dir, escape) {
  const {page} = reader;
  const file = path.join(dir, "자료", "강화율별 시뮬레이션.md");
  const saved = fs.readFileSync(file, "utf8").trimEnd();
  const last = escape ? "Esc 직전 입력" : "닫기 직전 입력";
  await page.keyboard.press("Control+e");
  await page.locator(".cm-content").focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText(last);
  if (escape) await escapeWindow(app, reader);
  else await closeReader(app, reader, true);
  const after = fs.readFileSync(file, "utf8").trimEnd();
  assert.ok(after.startsWith(saved) && after.endsWith(last), "closing must flush the last edit");
}

async function expectIndependentNotes(app, dir) {
  const reader = await openReader(app);
  const {page} = reader;
  const tab = page.locator(activeTab);
  const name = page.locator("#document-tabs #reader-note-name");
  const owner = path.join(dir,"명제","출력 상한.md");
  const report = path.join(dir,".gamerules","verification.json");
  const original = fs.readFileSync(owner,"utf8");
  const evidence = fs.readFileSync(report);
  const read = () => page.evaluate(() => window.__TAURI__.core.invoke("read_article",{revision:0}));
  const initial = await read();
  assert.ok(!initial.primaryNote);
  const labelEdit = async title => {
    await name.waitFor({timeout:4000});
    assert.equal(await page.locator("dialog[open]").count(),0);
    assert.deepEqual(await name.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd,document.activeElement===el]),
      [title,0,title.length,true]);
    const box=await name.boundingBox(), rail=await page.locator("#document-tabs").boundingBox();
    assert.ok(box.y>=rail.y-1 && box.y+box.height<=rail.y+rail.height+1);
    assert.ok(box.x>=rail.x-1 && box.x+box.width<=rail.x+rail.width+1);
  };
  const submit = async title => {
    // Insert at the current selection so the test also exercises select-all.
    await page.keyboard.insertText(title);
    await page.keyboard.press("Enter");
    await name.waitFor({state:"hidden", timeout:8000}).catch(async () => {
      throw new Error("note could not be saved: " + await page.locator("#reader-note-error").innerText());
    });
    await tab.locator("span").filter({hasText:title}).waitFor();
  };
  await page.keyboard.press("F2");
  await labelEdit(initial.doc.name);
  await page.keyboard.press("Escape");
  await name.waitFor({state:"hidden"});
  assert.equal(fs.readFileSync(owner,"utf8"),original);
  await page.keyboard.press("F2");
  await labelEdit(initial.doc.name);
  await submit("전환 조건");
  const detached = await read();
  assert.equal(detached.doc.id,initial.doc.id);
  assert.equal(detached.doc.name,"출력 상한");
  const migrated=detached.extras[0];
  assert.equal(migrated.title,"전환 조건");
  assert.equal(migrated.id,await current(page));
  assert.deepEqual(detached.extras.map(x=>x.id),[migrated.id,"simulation","supply"]);
  assert.equal(migrated.body,initial.body);
  assert.equal(detached.body,"");
  assert.ok(!detached.primaryNote && !detached.doc.primaryNoteId);
  assert.equal(detached.report.state,initial.report.state);
  const header = fs.readFileSync(owner,"utf8");
  const physical = path.join(dir, migrated.file);
  assert.equal(header + fs.readFileSync(physical,"utf8").split(/\r?\n---\r?\n/).slice(1).join("\n---\n"),original);
  await page.locator('.markdown-host img.note-image[src^="data:image/"]').first().waitFor();
  await page.keyboard.press("Control+t");
  await page.locator(".cm-content:focus").waitFor({timeout:8000});
  assert.equal(await page.locator("#reader-note-dialog,dialog[open],#reader-note-name").count(),0);
  assert.equal(await tab.locator("span").innerText(),"새 문서");
  const id=await current(page);
  assert.ok(id && !["c","simulation","supply",migrated.id].includes(id));
  assert.equal((await read()).extras.find(note=>note.id===id)?.title,"새 문서");
  await screenshot(page,"create-note");
  await tab.locator("span").click();
  await labelEdit("새 문서");
  await page.keyboard.insertText("비상 운전");
  await page.locator(noteSelector(migrated.id)+" span").click();
  await selected(page,migrated.id);
  await page.locator(noteSelector(id)+" span").click();
  await selected(page,id);
  assert.equal(await name.count(),0);
  assert.equal(await tab.locator("span").innerText(),"비상 운전");
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("## 시험 조건");
  await page.keyboard.press("F2");
  await labelEdit("비상 운전");
  await screenshot(page,"rename-note");
  await submit("비상 운전 기록");
  const updated=await read();
  const extra=updated.extras.find(note=>note.id===id);
  assert.equal(extra.title,"비상 운전 기록");
  assert.equal(extra.body,"## 시험 조건");
  assert.equal(updated.extras[0].id,migrated.id);
  assert.equal(updated.extras[0].body,initial.body);
  assert.equal(updated.body,"");
  // No focus() between committing the result and typing. The selected
  // Markdown occurrence must receive the text, even on the other tab.
  const search=page.locator("#palette-query");
  const contents=async()=> (await read()).extras.find(note=>note.id===id)?.body;
  for(const [term,insert,click] of [["시험 조건"," 충족",true],["시험 조건 충족"," 여부",false]]){
    await page.keyboard.press("Control+1");
    await selected(page,migrated.id);
    await page.keyboard.press("Control+f");
    await search.fill(term);
    const result=page.locator('#palette-results [data-result="'+id+'"] .palette-snippet');
    await result.waitFor();
    await selected(page,id);
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    await checkSearchFrame(page,true,term);
    if(click)await result.click();
    else await page.keyboard.press("Enter");
    assert.ok(await page.locator(".cm-content").evaluate(el=>el===document.activeElement));
    await checkSearchFrame(page,false,term);
    await page.keyboard.insertText(insert);
    await wait("edit at search match",async()=>await contents()==="## "+term+insert,8000);
    assert.ok(await page.locator(".cm-content").evaluate(el=>el===document.activeElement));
    assert.ok(await page.locator("#palette-popup").isHidden());
  }
  await screenshot(page,"search-edit");
  assert.equal(fs.readFileSync(owner,"utf8"),header);
  assert.deepEqual(fs.readFileSync(report),evidence);
  assert.equal(await page.locator("#document-title").innerText(),"출력 상한");
  await closeReader(app, reader,true);
  const reopened = await openReader(app, undefined, {firstTabId:migrated.id});
  await reopened.page.locator(noteSelector(id)).click();
  assert.equal(await reopened.page.locator(activeTab+" span").innerText(),"비상 운전 기록");
  await reopened.page.locator(".markdown-host h2").filter({hasText:"시험 조건 충족 여부"}).waitFor();
  assert.equal(await reopened.page.locator(noteSelector(migrated.id)+" span").innerText(),"전환 조건");
  assert.equal(await reopened.page.locator(noteSelector("c")).count(),0);
  await screenshot(reopened.page,"independent-notes");
  await escapeWindow(app,reopened);
}

async function expectEmptyOwner(app) {
  // Only the disposable fixture is changed, before opening it in the app.
  const dir=fixture("F16-empty-"+app.pid);
  const file=path.join(dir,"요소","증기터빈.md");
  const header=fs.readFileSync(file,"utf8").match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)[0];
  fs.writeFileSync(file,header);
  await selectFolder(app,dir);
  await app.page.locator("[data-list=t]").click();
  const open=firstTabId=>openReader(app,"#rg-inspect-body [data-node-open=t]",{
    id:"t",name:"증기터빈",firstTabId,
  });
  const reader=await open(null), {page}=reader;
  assert.ok(await page.locator("#body-edit").isDisabled());
  await page.keyboard.press("F2");
  assert.equal(await page.locator("#reader-note-name").count(),0);
  await screenshot(page,"no-linked-notes");
  await page.keyboard.press("Control+t");
  await page.locator(".cm-content:focus").waitFor({timeout:8000});
  const id=await current(page);
  assert.ok(id && id!=="t");
  assert.equal(await page.locator("#document-tabs [role=tab]").count(),1);
  await page.keyboard.insertText("첫 문서의 내용");
  await page.keyboard.press("F2");
  await page.locator("#reader-note-name").fill("운전 조건");
  await page.keyboard.press("Enter");
  await page.locator(activeTab+" span").filter({hasText:"운전 조건"}).waitFor();
  await closeReader(app,reader,true);
  const next=await open(id);
  await next.page.locator(".markdown-host").filter({hasText:"첫 문서의 내용"}).waitFor();
  assert.equal(await next.page.locator("#document-tabs [role=tab]").count(),1);
  assert.equal(await next.page.locator(activeTab+" span").innerText(),"운전 조건");
  assert.equal(fs.readFileSync(file,"utf8"),header);
  await screenshot(next.page,"one-linked-note");
  await next.page.locator(".reading").focus();
  await next.page.keyboard.press("Delete");
  await next.page.locator("#reader-delete-dialog[open]").waitFor({timeout:5000});
  await next.page.locator("#reader-delete-confirm").click();
  await next.page.locator("#reader-note-add").waitFor({timeout:8000});
  assert.equal(await next.page.locator("#document-tabs [role=tab]").count(),0);
  assert.equal(fs.readFileSync(file,"utf8"),header);
  await escapeWindow(app,next);
  const blank=await open(null);
  assert.equal(await blank.page.locator("#document-tabs [role=tab]").count(),0);
  await escapeWindow(app,blank);
}

async function expectSharedDelete(app) {
  const dir=fixture("F16-delete-"+app.pid);
  const node=path.join(dir,"요소","증기터빈.md");
  const owner=path.join(dir,"명제","출력 상한.md");
  const note=path.join(dir,"자료","강화율별 시뮬레이션.md");
  const report=path.join(dir,".gamerules","verification.json");
  const example=fs.readFileSync(node,"utf8").replace(/^ID: t/m,"ID: t\n추가문서: [simulation]")+
    "\n\n[[id:simulation|강화율표]]를 참고한다.\n";
  fs.writeFileSync(node,example);
  const copy=fs.readFileSync(note), intact=fs.readFileSync(owner), verification=fs.readFileSync(report);
  await selectFolder(app,dir);
  await app.page.locator("[data-list=t]").click();
  const openNode=()=>openReader(app,"#rg-inspect-body [data-node-open=t]",{name:"증기터빈",id:"t"});
  const other=await openNode();
  await other.page.locator(".markdown-host [data-doc-link=simulation]").waitFor({timeout:5000});
  const reader=await openReader(app);
  const {page}=reader;
  await page.keyboard.press("Control+2");
  await selected(page,"simulation");
  const dialog=page.locator("#reader-delete-dialog[open]");
  const ask=async()=>{
    await page.keyboard.press("Delete");
    await dialog.waitFor({timeout:5000});
    assert.ok(await page.locator("#reader-delete-cancel").evaluate(el=>el===document.activeElement));
    const text=await dialog.innerText();
    for(const term of ["강화율별 시뮬레이션","증기터빈","삭제됨"])assert.ok(text.includes(term),text);
  };
  await ask();
  await screenshot(page,"delete-confirm");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden",timeout:4000});
  assert.equal(await current(page),"simulation");
  assert.deepEqual(fs.readFileSync(note),copy);
  await ask();
  await page.locator("#reader-delete-confirm").click();
  await selected(page,"supply");
  assert.equal(await page.locator(noteSelector("simulation")).count(),0);
  assert.ok(!fs.existsSync(note));
  assert.deepEqual(fs.readFileSync(owner),intact);
  assert.deepEqual(fs.readFileSync(report),verification);
  assert.equal(fs.readFileSync(node,"utf8"),example);
  const deleted=async p=>{
    await p.locator(noteSelector("simulation")).filter({hasText:"삭제됨"}).waitFor({timeout:9000});
    await p.locator(".markdown-host").filter({hasText:"삭제됨"}).waitFor({timeout:7000});
    assert.equal(await p.locator(".markdown-host [data-doc-link=simulation]").count(),0);
    assert.equal(await current(p),"t");
  };
  await deleted(other.page);
  await screenshot(other.page,"delete-other");
  await closeReader(app,other,true);
  await closeReader(app,reader,true);
  const reopened=await openReader(app);
  assert.equal(await reopened.page.locator(noteSelector("simulation")).count(),0);
  await closeReader(app,reopened,true);
  const linked=await openNode();
  await deleted(linked.page);
  await escapeWindow(app,linked);
}

async function expectCaptionAfterReload(app) {
  // Development reloads replace JS while the native window keeps its identity.
  const reader = await openReader(app);
  const {page} = reader;
  await page.locator("#body-edit").click();
  await page.locator(".cm-content").waitFor();
  await page.reload();
  await page.locator(".reading .markdown-host").first().waitFor();
  await page.locator("#body-edit[aria-pressed=false]:enabled").waitFor();
  try {
    await closeReader(app, reader, true);
  } catch (e) {
    if (!page.isClosed()) {
      const notice = await page.locator("#article-state").innerText();
      throw new Error("caption after reload: " + notice + " · " + e.message);
    }
    throw e;
  }
  assert.ok(!app.page.isClosed());
}

async function expectReadingFocus(page, row) {
  const pane = page.locator(".reading");
  const text = pane.locator("p [data-row]").first();
  const before = await text.innerText();
  const probe = async (key) => {
    await page.keyboard.press(key);
    return page.evaluate(() => {
      const active = document.activeElement;
      const css = getComputedStyle(active);
      return {
        body: active.matches(".reading, .markdown-host"),
        outline: css.outlineStyle, width: css.outlineWidth,
      };
    });
  };
  await text.click();
  const articleRing = await probe("h");
  await screenshot(page, "reading");
  const marker = page.locator(".favorite-caret");
  assert.equal(await marker.isVisible(), false, "Reading must not show an insertion caret");
  assert.equal(await page.locator(".facts .source").count(), 0);
  assert.doesNotMatch(await page.locator(".facts").textContent(), /ID · c|출력 상한\.md/);
  await pane.focus();
  const paneRing = await probe("k");
  row.typing = [articleRing, paneRing].every(item =>
    item.body && (item.width === "0px" || item.outline === "none"));
  assert.ok(row.typing, JSON.stringify({ articleRing, paneRing }));
  assert.equal(await text.innerText(), before);
  assert.equal(await pane.locator(".cm-editor").count(), 0);
  await text.click({button:"right"});
  await page.locator("#reader-menu").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#reader-menu").waitFor({state:"hidden"});
  const firstTab = page.locator(activeTab);
  await firstTab.focus();
  assert.ok(await firstTab.evaluate(el =>
    document.activeElement === el && getComputedStyle(el).outlineStyle !== "none"));
}

async function expectStatement(app, page, row) {
  const statement = page.locator("#statement .original");
  const labels = await statement.locator("button").allTextContents();
  assert.deepEqual(labels, ["증기터빈", "석유 발전기"]);
  assert.match(await statement.innerText(), /대당 최대 5 kW/);
  const originalMark = await app.page.locator("#issues svg path").first().getAttribute("d");
  const violation = page.locator("#reader-verdict");
  row.warning = !!originalMark && await violation.isVisible() &&
    await violation.locator("svg path").getAttribute("d") === originalMark;
  assert.ok(row.warning);
  assert.equal(await statement.locator("svg").count(), 0);
  row.compared = [];
  for (const [id, name] of [["o", "석유 발전기"], ["t", "증기터빈"]]) {
    const link = '#statement button[data-doc-link="' + id + '"]';
    const viaMenu = id === "o";
    if (viaMenu) {
      await page.locator(link).click({button:"right"});
      assert.deepEqual(await page.locator("#reader-menu button").allTextContents(), ["열기", "새 창에서 열기"]);
    }
    const other = await openReader({ ...app, page },
      viaMenu ? "#reader-menu [data-menu=new]" : link,
      {id, name, modifiers: viaMenu ? [] : ["Control"]});
    assert.equal(await current(page), "c");
    if (viaMenu) await closeReader(app, other, true);
    else await escapeWindow(app, other);
    await page.waitForFunction(wanted => document.activeElement?.dataset.docLink === wanted, id);
    row.compared.push(other.id);
  }
  assert.deepEqual(row.compared, ["o", "t"]);
}

// Use the keyboard, never locator.fill/press: those can silently restore
// focus after the preview has stolen the insertion point or ended an IME.
async function expectUninterruptedSearch(page) {
  const query = page.locator("#palette-query");
  const keyboard = page.keyboard;
  await keyboard.press("Control+f");
  await page.waitForFunction(() => document.activeElement?.id === "palette-query");
  await query.evaluate(el => {
    el.dataset.focusLosses = "0";
    el.addEventListener("blur", () => { el.dataset.focusLosses = "1"; }, { once: true });
  });
  const check = async text => {
    const actual = await query.evaluate(async el => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return { value:el.value, focus:document.activeElement?.id, start:el.selectionStart,
        end:el.selectionEnd, blurred:el.dataset.focusLosses };
    });
    assert.deepEqual(actual, { value:text, focus:"palette-query", start:text.length,
      end:text.length, blurred:"0" }, JSON.stringify(actual) + " at " + text);
  };
  await keyboard.press("Control+a");
  await keyboard.press("2");
  await selected(page, "simulation");
  await check("2");
  await keyboard.press("0");
  await check("20");
  await keyboard.press("Backspace");
  await check("2");
  await keyboard.press("Control+a");
  const ime = await page.context().newCDPSession(page);
  try {
    for (const text of ["공","공급","공급망"]) {
      await ime.send("Input.imeSetComposition", {text,selectionStart:text.length,selectionEnd:text.length});
      await check(text);
    }
    await ime.send("Input.insertText", {text:"공급망"});
  } finally {
    await ime.detach();
  }
  await selected(page, "supply");
  await check("공급망");
  // Move off the first result onto the base tab. Type the rest of the
  // query there without refocusing the field; it should show supply again.
  await keyboard.press("ArrowUp");
  await selected(page, "c");
  await check("공급망");
  await keyboard.press("Space");
  await keyboard.insertText("설계");
  await selected(page, "supply");
  await check("공급망 설계");
  await keyboard.press("Tab");
  await selected(page, "c");
  assert.equal(await page.locator("#command-palette").getAttribute("data-mode"), "codex");
  await keyboard.press("Shift+Tab");
  await selected(page, "supply");
  assert.equal(await query.inputValue(), "공급망 설계");
  assert.ok(await query.evaluate(el => el === document.activeElement && el.dataset.focusLosses === "0"));
  await keyboard.press("Escape");
  await selected(page, "c");
}

// Changing a highlighted word behind the popup must not affect its pixels.
async function verifyOpaqueResults(page) {
  const { PNG } = require(path.resolve("A/tests/frontend/node_modules/playwright-core/lib/utilsBundle.js"));
  const mark = page.locator("#statement .palette-hit").first();
  const overlap = await mark.evaluate(el => {
    const r=el.getBoundingClientRect();
    const host=document.querySelector("#command-palette");
    const menu=host.querySelector("#palette-popup");
    const box=menu.getBoundingClientRect();
    const style=getComputedStyle(host);
    return {left:Math.max(box.left+1,r.left), top:Math.max(box.top+1,r.top),
      right:Math.min(box.right-1,r.right), bottom:Math.min(box.bottom-1,r.bottom),
      opaque:style.maskImage==="none" && style.opacity==="1" && !document.querySelector("#reader-find-mask"),
      };
  });
  assert.ok(overlap.opaque && overlap.right>overlap.left && overlap.bottom>overlap.top, JSON.stringify(overlap));
  const cdp = await page.context().newCDPSession(page);
  const screenshotPixels = async () => PNG.sync.read(Buffer.from((await cdp.send("Page.captureScreenshot")).data,"base64"));
  const old = await mark.getAttribute("style");
  try {
    const first=await screenshotPixels();
    await mark.evaluate(el=>el.style.setProperty("background", "#ff00ff", "important"));
    const second=await screenshotPixels();
    const scale=first.width / await page.evaluate(()=>innerWidth);
    for(let y=Math.ceil(overlap.top*scale);y<Math.floor(overlap.bottom*scale);y++){
      const offset=4*y*first.width;
      const strip=img=>img.data.subarray(offset+4*Math.ceil(overlap.left*scale),offset+4*Math.floor(overlap.right*scale));
      assert.deepEqual(strip(first),strip(second),"no highlight bleed through the results list");
    }
  } finally {
    await mark.evaluate((el,old)=>old==null ? el.removeAttribute("style") : el.setAttribute("style",old),old);
    await cdp.detach();
  }
}

async function expectStatementSearch(page) {
  const query = page.locator("#palette-query");
  const popup = page.locator("#palette-popup");
  const row = page.locator("#statement");
  const metrics = () => row.evaluate(el => {
    const {top,height} = el.getBoundingClientRect();
    return [top, height, getComputedStyle(el).paddingTop, document.querySelector("#body").getBoundingClientRect().top];
  });
  const normal = await metrics();
  await page.keyboard.press("Control+f");
  await query.fill("석유");
  const statement = page.locator("#palette-results [data-result=c]").filter({hasText:"대당 최대"});
  await statement.waitFor();
  const initial = await popup.boundingBox();
  await statement.hover();
  await page.waitForFunction(() => document.querySelector('#palette-results [aria-selected="true"]')?.textContent.includes("대당 최대"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  await screenshot(page, "statement-hover");
  await verifyOpaqueResults(page);
  assert.deepEqual(await metrics(), normal, "hover must leave the statement height and the body in place");
  assert.deepEqual(await popup.boundingBox(), initial);
  assert.equal(await row.locator(".palette-hit").first().textContent(), "석유");
  assert.ok(await query.evaluate(el => document.activeElement === el));
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await metrics(), normal);
  await page.keyboard.press("ArrowUp");
  assert.equal(await statement.getAttribute("aria-selected"), "true");
  assert.deepEqual(await metrics(), normal);
  await page.keyboard.press("Escape");
  assert.deepEqual(await metrics(), normal);
  assert.equal(await row.locator(".palette-hit").count(), 0);
  assert.equal(await page.locator("#command-palette").evaluate(el => getComputedStyle(el).maskImage), "none");
  await selected(page, "c");
}

async function expectAllTabs(page, row) {
  const tabs = page.locator("#document-tabs [role=tab]");
  row.order = await tabs.evaluateAll(all => all.map(node => node.dataset.id));
  assert.deepEqual(row.order, ["c", "simulation", "supply"]);
  const claim = await page.locator(".original").first().innerText();
  for (const [key, id] of [["3","supply"],["2","simulation"],["9","simulation"],["1","c"]]) {
    await page.keyboard.press("Control+" + key);
    await selected(page, id);
  }
  for (const next of ["simulation", "supply", "c"]) {
    await page.keyboard.press("Control+Tab");
    await selected(page, next);
  }
  await page.keyboard.press("Control+Shift+Tab");
  await selected(page, "supply");
  assert.equal(await page.locator(".original").first().innerText(), claim);
  await page.keyboard.press("Control+Tab");
  await selected(page, "c");
  // Successive keydowns before keyup deliver WebView2's repeat flag.
  await page.keyboard.down("Control");
  try {
    for (const reverse of [false, true]) {
      if (reverse) await page.keyboard.down("Shift");
      try {
        for (const id of reverse ? ["supply","simulation","c"] : ["simulation","supply","c"]) {
          await page.keyboard.down("Tab");
          await selected(page, id);
        }
      } finally {
        await page.keyboard.up("Tab");
        if (reverse) await page.keyboard.up("Shift");
      }
    }
  } finally {
    await page.keyboard.up("Control");
  }
  assert.equal(await current(page),"c");
  await page.keyboard.press("Control+f");
  const query = page.locator("#palette-query");
  // Markdown headings, a table and ordinary prose span three open tabs.
  // A name hit is a separate result from each matching body occurrence.
  for (const term of ["ㅈㄱㅌㅂ", "wrxq"]) {
    await query.fill(term);
    const results = page.locator("#palette-results [data-result]:has(.palette-snippet)");
    const ids = await results.evaluateAll(rows => rows.filter(row =>
      [...row.querySelectorAll(".palette-snippet mark")].map(m => m.textContent).join("") === "증기터빈"
    ).map(row => row.dataset.result).sort());
    assert.deepEqual(ids, ["c","simulation","supply"]);
    for(const id of ["supply","simulation","c"]){
      const result=page.locator('#palette-results [data-result="'+id+'"] .palette-snippet').filter({hasText:"증기터빈"}).first();
      await page.mouse.move(12,12);
      await result.hover();
      await selected(page,id);
      await page.waitForFunction(() => [...(CSS.highlights.get("rulegraph-reader-find") || [])]
        .filter(r => r.startContainer.parentElement.closest(".markdown-host"))
        .map(r => r.toString()).join("").includes("증기터빈"));
      assert.ok(await query.evaluate(el => el === document.activeElement));
      assert.equal(await query.inputValue(),term);
    }
  }
  // The new query can put another result directly under the old pointer.
  await page.mouse.move(12,12);
  await query.fill("ㅅㅇㅂㅈㄱ");
  await page.locator("#palette-results [data-result=simulation] .palette-snippet").hover();
  await selected(page,"simulation");
  await screenshot(page, "body-initials");
  for (const spelling of ["ㅊㄽㅎ", "ㅊㄹㅅㅎ", "cftg"]) {
    await query.fill(spelling);
    // One row per occurrence. A Latin subsequence can also occur in the
    // image attribution URL; only the title row must mark all four syllables.
    const title = page.locator("#palette-results [data-result=c] .palette-name:has(mark)");
    await title.waitFor();
    assert.equal(await title.count(), 1);
    assert.equal(await page.locator("#palette-results [data-result=c]").count(),
      spelling === "cftg" ? 2 : 1);
    assert.equal((await title.locator("mark").allTextContents()).join(""), "출력상한");
    assert.equal(await query.inputValue(), spelling);
  }
  await page.mouse.move(12,12);
  await query.fill("공급망");
  const target = page.locator("#palette-results [data-result=supply]:has(.palette-snippet)");
  await target.waitFor();
  row.query = await page.locator("#palette-results [data-result]").evaluateAll(
    results => results.map(node => node.dataset.result).sort());
  assert.deepEqual(row.query, ["c", "supply", "supply"]);
  assert.match(await target.innerText(), /공급망/);
  assert.equal(await page.locator("#palette-results [data-result=supply] .palette-name mark").count(),3);
  await target.hover();
  await selected(page,"supply");
  assert.equal(await query.evaluate(el=>el===document.activeElement),true);
  await checkSearchFrame(page,true,"공급망");
  await screenshot(page, "search");
  await target.click();
  await selected(page, "supply");
  assert.ok(await page.locator(".reading").evaluate(el=>el===document.activeElement));
  await checkSearchFrame(page,false,"공급망");
  await screenshot(page,"search-confirmed");
  row.found = await current(page);
  await page.keyboard.press("Escape");
  await page.locator("#article-back").click();
  await selected(page, "c");
  row.roundtrip = await current(page);
}

async function expectHeadingLevel(page, heading, subheading) {
  const background = sel => page.locator(".markdown-host " + sel).first()
    .evaluate(el => getComputedStyle(el).backgroundImage);
  assert.match(await background(heading), /linear-gradient/);
  assert.equal(await background(subheading), "none");
}

async function checkVerdict(page) {
  const summary = page.locator(".facts .verdict").first();
  const heading = page.locator(".facts > h2").first();
  const icon = heading.locator("svg path");
  const titleIcon = page.locator("#reader-verdict svg path");
  const stroke = el => el.evaluate(path => getComputedStyle(path).stroke);
  const warning = await titleIcon.getAttribute("d");
  assert.equal(await heading.innerText(), "검증 결과");
  assert.ok(warning);
  assert.equal(await icon.getAttribute("d"), warning);
  assert.equal(await stroke(icon), await stroke(titleIcon));
  const divider = page.locator("#reader-divider");
  const bounds = () => summary.evaluate(el => {
    const values = [...el.querySelectorAll(".measure dd:first-of-type")];
    return {
      width: el.clientWidth, scroll: el.scrollWidth,
      within: [...el.querySelectorAll("dt, dd, button")].every(child =>
        child.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1 &&
        child.scrollWidth <= child.clientWidth + 1),
      align: values.map(node => node.getBoundingClientRect().right),
    };
  });
  const text = await summary.innerText();
  assert.doesNotMatch(text, /계산 근거|· 항상/);
  assert.equal(await summary.locator("strong .bad").innerText(), "5 kW");
  const values = summary.locator(".measure dd:first-of-type");
  assert.deepEqual((await values.allInnerTexts()).map(t => t.replace(/\s/g,"")), ["130kW", "125kW"]);
  assert.equal((await summary.locator('[data-doc-link="b"]').innerText()).trim(), "강화 효과");
  for (const term of ["100", "30%", "120", "1대"]) assert.ok(text.replace(/\s/g,"").includes(term), text);
  const normal = await bounds();
  assert.ok(normal.within && normal.width >= normal.scroll - 1, JSON.stringify(normal));
  assert.ok(Math.abs(normal.align[0] - normal.align[1]) < 1);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"prefers-color-scheme",value:"dark"}]});
    await divider.press("Home");
    const narrow = await bounds();
    assert.ok(narrow.width <= 220 && narrow.scroll <= narrow.width + 1 && narrow.within, JSON.stringify(narrow));
    await page.evaluate(async () => {
      await document.fonts.ready;
      const transitions = document.getAnimations().filter(a =>
        a.effect?.target?.closest?.(".facts") && Number.isFinite(a.effect.getTiming().iterations));
      await Promise.all(transitions.map(a => a.finished.catch(() => {})));
    });
    await screenshot(page, "verdict-narrow");
    const handle = await divider.boundingBox();
    const x = handle.x + handle.width/2, y = handle.y + handle.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    try { await page.mouse.move(x+290,y,{steps:4}); }
    finally { await page.mouse.up(); }
    await page.mouse.move(30,20);
    const wide = await bounds();
    assert.ok(wide.width >= 500 && wide.within, JSON.stringify(wide));
    assert.ok(Math.abs(wide.align[0] - wide.align[1]) < 1);
    const box = await summary.boundingBox();
    const {y:top} = await heading.boundingBox();
    const clip = { ...box, y:top, height:box.y + box.height - top, scale:2 };
    const {data} = await cdp.send("Page.captureScreenshot",{format:"png",clip});
    fs.writeFileSync(path.join(global.runFolder,"verdict-dark.png"), Buffer.from(data,"base64"));
    await divider.dblclick();
    await wait("automatic panel width restored", async () => (await bounds()).width === normal.width);
  } finally {
    await cdp.send("Emulation.setEmulatedMedia",{features:[]});
    await cdp.detach();
  }
  await summary.locator('[data-doc-link="b"]').click();
  await selected(page,"b");
  assert.equal(await page.locator("#document-title").innerText(), "강화 효과");
  assert.equal(await heading.innerText(), "검증 결과");
  assert.equal(await icon.getAttribute("d"), "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M8 12l3 3 5-6");
  assert.equal(await titleIcon.count(), 0);
  await page.locator("#article-back").click();
  await selected(page,"c");
  assert.equal(await icon.getAttribute("d"), warning);
  assert.equal(await stroke(icon), await stroke(titleIcon));
  await page.waitForFunction(() =>
    !!document.activeElement?.closest(".verdict [data-doc-link=b]"));
}

async function expectProof(page) {
  const panel = page.locator(".proof-details");
  await panel.locator(":scope > summary").click();
  await panel.locator(".incident .model").first().waitFor();
  const reportText = await panel.locator(".incident").first().innerText();
  assert.match(reportText, /증기터빈 130 kW > 허용 상한 125 kW/);
  const info = await page.evaluate(() => {
    const dom = selector => document.querySelector(selector);
    const style = selector => getComputedStyle(dom(selector));
    const metrics = selector => {
      const css = style(selector);
      return [css.fontFamily.split(",")[0], css.fontSize, css.fontWeight];
    };
    const box = selector => dom(selector).getBoundingClientRect();
    const section = box(".proof-details .z3-scope");
    const violation = box(".proof-details .incident");
    return {
      text: metrics(".reading .markdown-host p"),
      calculation: metrics(".facts .verdict .comparison"),
      left: violation.left - section.left, right: section.right - violation.right,
      top: violation.top - section.top, width: style(".proof-details .incident").borderTopWidth,
    };
  });
  assert.deepEqual(info.calculation, info.text);
  for (const field of ["left", "right", "top"]) assert.ok(Math.abs(info[field]) < 1, JSON.stringify(info));
  assert.equal(info.width, "0px");
  await panel.locator(".incident").first().scrollIntoViewIfNeeded();
  await screenshot(page, "proof");
  await panel.locator(":scope > summary").click();

  // A confirmed raw comparison stays open while clicking its source.
  // Capture the actual click to catch a collapse during pointerdown.
  await page.keyboard.press("Control+f");
  const query = page.locator("#palette-query");
  await query.fill("130 kW >");
  const match = panel.locator(".incident .palette-hit").filter({hasText:">"}).first();
  await match.waitFor();
  await query.press("Enter");
  await page.locator("#palette-popup").waitFor({state:"hidden"});
  assert.ok(await match.isVisible());
  const related = panel.locator('.incident [data-doc-link="b"]').first();
  await related.scrollIntoViewIfNeeded();
  const box = await related.boundingBox();
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await page.mouse.down();
  try { assert.ok(await related.isVisible(), "confirmed comparison closed on pointerdown"); }
  finally { await page.mouse.up(); }
  await selected(page, "b");
  assert.doesNotMatch(await page.locator(".facts > .line").first().innerText(), /제약 위반/);
  await page.locator("#article-back").click();
  await selected(page, "c");
  await panel.locator(".incident .model").first().waitFor();
  await panel.locator(":scope > summary").click();
}

async function typeDocumentLinks(page) {
  const menu = page.locator('.reading .document-completion[role=listbox]');
  const active = menu.locator('[role=option][aria-selected=true] > span');
  await page.keyboard.insertText("[[석유");
  await menu.waitFor();
  await menu.evaluate(el => {
    const watch = new MutationObserver(() => { el.dataset.dismissed = "true"; });
    watch.observe(el, {attributes:true, attributeFilter:["hidden"]});
    el.stopObserving = () => watch.disconnect();
  });
  await page.keyboard.press("Space");
  await page.keyboard.insertText("발");
  await active.filter({hasText:"석유 발전기"}).waitFor();
  assert.equal(await menu.evaluate(el => {
    el.stopObserving();
    return el.dataset.dismissed || "";
  }), "", "a space in a title must not dismiss or flash the list");
  await screenshot(page, "link-choices");
  await page.keyboard.press("Tab");
  await menu.waitFor({state: "hidden"});
  await page.keyboard.insertText(" / [[ㅈㄱㅌㅂ");
  await active.filter({hasText:"증기터빈"}).waitFor();
  await page.keyboard.press("Enter");
  await menu.waitFor({state: "hidden"});
  // The same F09-A alternate keyboard spelling must resolve in the link picker.
  await page.keyboard.insertText(" / [[cftg");
  await active.filter({hasText:"출력 상한"}).waitFor();
  assert.equal((await active.locator("mark").allTextContents()).join(""), "출력상한");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await page.keyboard.insertText("ㅊㄽㅎ");
  await active.filter({hasText:"출력 상한"}).waitFor();
  assert.equal((await active.locator("mark").allTextContents()).join(""), "출력상한");
  await screenshot(page, "clustered-initials");
  await page.keyboard.press("Tab");
  await menu.waitFor({state: "hidden"});
  await page.keyboard.press("Enter");
}

async function expectCommit(page, dir, row) {
  const files = [
    ["명제", "출력 상한.md"], ["자료", "석유 공급망 설계.md"],
    [".gamerules", "verification.json"], ["자료", "강화율별 시뮬레이션.md"],
  ].map(parts => path.join(dir, ...parts));
  const read = file => fs.readFileSync(file);
  const originals = files.map(read);
  const active = files.pop(), initial = originals.pop().toString("utf8");
  const mark = "## 출력 차이 재확인";
  await page.locator(noteSelector("simulation")).click();
  await selected(page, "simulation");
  const host = page.locator(".reading .markdown-host");
  await host.locator("table").first().waitFor();
  const reading = await host.boundingBox();
  await page.keyboard.press("Control+e");
  const input = page.locator(".reading .cm-content");
  await input.focus();
  const editing = await host.boundingBox();
  assert.ok(Math.abs(reading.width - editing.width) <= 1 && Math.abs(reading.x - editing.x) <= 1);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await typeDocumentLinks(page);
  await page.keyboard.insertText("# 출력 시험");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText(mark);
  await page.keyboard.press("Control+Home");
  await screenshot(page, "live");
  await expectHeadingLevel(page, ".md-h1", ".md-h2");
  await page.keyboard.press("Control+1");
  await selected(page,"c");
  await page.keyboard.press("Control+2");
  await selected(page,"simulation");
  await input.waitFor();
  await page.keyboard.press("Control+Tab");
  await selected(page, "supply");
  await wait("inactive simulation auto-saved", () => read(active).toString("utf8").trimEnd().endsWith(mark), 8000);
  assert.equal(await current(page), "supply");
  await page.keyboard.press("Control+Shift+Tab");
  await selected(page, "simulation");
  const saved = read(active).toString("utf8");
  assert.ok(saved.startsWith(initial.trimEnd()));
  assert.ok(saved.includes("[[석유 발전기]] / [[증기터빈]] / [[출력 상한]]"), "all three links committed in place");
  row.unchanged = files.every((file, index) => read(file).equals(originals[index]));
  assert.ok(row.unchanged);
  row.saved = await current(page);
  assert.equal(await page.locator("#body-save, #reader-close").count(), 0);
  if (await input.count()) await page.keyboard.press("Control+e");
  await host.locator("h2").filter({hasText: mark.slice(3)}).waitFor();
  await expectHeadingLevel(page, "h1", "h2");
  assert.deepEqual(await host.locator("button[data-doc-link]").evaluateAll(
    buttons => buttons.map(b => b.dataset.docLink)), ["o","t","c"]);
}

const sizes = p => p.evaluate(() => ({
  panel: document.querySelector(".facts").clientWidth,
  width: document.querySelector("#reader-width").valueAsNumber,
}));

async function chooseWidths(page) {
  const divider = page.locator("#reader-divider");
  const slider = page.locator("#reader-width");
  const original = await sizes(page);
  const move = async (dx, abort) => {
    const {x,y,width,height} = await divider.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(x + width / 2 + dx, y + height / 2, {steps:5});
      await wait("panel preview", async () => (await sizes(page)).panel === original.panel + dx);
      if (abort) await page.keyboard.press("Escape");
    } finally {
      await page.mouse.up();
    }
  };
  await move(20, true);
  assert.equal((await sizes(page)).panel, original.panel);
  await move(32, false);
  await divider.press("ArrowRight");
  await wait("panel keyboard step", async () => (await sizes(page)).panel === original.panel + 42);
  const start = await sizes(page);
  await slider.hover();
  await page.mouse.wheel(0, 120);
  await wait("reader wheel step", async () => (await sizes(page)).width === start.width - 25);
  await slider.press("ArrowLeft");
  assert.equal((await sizes(page)).width, start.width - 50);
  await slider.press("ArrowRight");
  assert.equal((await sizes(page)).width, start.width - 25);
  return sizes(page);
}

single("F16.READING", async (app, row) => {
  const dir = await example(app, "F16-문서");
  await app.page.keyboard.press("Control+0");
  await app.page.waitForFunction(() =>
    document.documentElement.style.getPropertyValue("--app-zoom") === "1");
  await expectCaptionAfterReload(app);
  const first = await openReader(app), page = first.page;
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  // The alt text can already be visible while article_image is still loading.
  // Decode the actual local image, not its empty placeholder.
  const photo = page.locator('.markdown-host img.note-image[src^="data:image/"]').first();
  await photo.waitFor();
  await photo.evaluate(el => el.decode());
  assert.ok(await photo.evaluate(el => el.complete && el.naturalWidth > 0 && el.naturalHeight > 0));
  const offset = await photo.evaluate(el =>
    el.getBoundingClientRect().left - document.querySelector(".markdown-host p").getBoundingClientRect().left);
  assert.ok(Math.abs(offset) < 1);
  await expectReadingFocus(page, row);
  await expectStatementSearch(page);
  await checkVerdict(page);
  await expectProof(page);
  await expectStatement(app, page, row);
  await expectUninterruptedSearch(page);
  await page.locator("#body-edit").click();
  await page.locator(".cm-content").waitFor();
  await expectUninterruptedSearch(page);
  assert.equal(await page.locator("#body-save, #reader-close").count(), 0);
  await page.locator("#body-edit").click();
  await page.locator(".cm-content").waitFor({state:"detached"});
  await expectAllTabs(page, row);
  await expectCommit(page, dir, row);
  const wanted = await chooseWidths(page);
  await closeReader(app, first);
  const second = await openReader(app);
  await wait("new reader uses both independent preferences", async () => {
    const actual = await sizes(second.page);
    return actual.panel === wanted.panel && actual.width === wanted.width;
  }, 8000).catch(async () => {
    const onDisk = await second.page.evaluate(async () =>
      (await window.__TAURI__.core.invoke("read_article", {revision:0})).readerWidths);
    const actual = await sizes(second.page);
    await screenshot(second.page, "reopened");
    throw new Error("reader sizes " + JSON.stringify({wanted, actual, onDisk}));
  });
  row.restored = true;
  await second.page.locator(noteSelector("simulation")).click();
  await second.page.locator(".markdown-host h2").filter({hasText:"출력 차이 재확인"}).waitFor();
  await closeAfterTyping(app, second, dir, true);
  const third = await openReader(app);
  await third.page.locator(noteSelector("simulation")).click();
  await third.page.locator(".markdown-host").filter({hasText:"Esc 직전 입력"}).waitFor();
  await closeAfterTyping(app, third, dir, false);
  await expectIndependentNotes(app,dir);
  await expectEmptyOwner(app);
  await expectSharedDelete(app);
  assert.deepEqual(errors, []);
});
