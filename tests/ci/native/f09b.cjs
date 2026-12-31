"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {single, example, openReader, closeReader} = require("./windows.cjs");
const {PNG}=require(path.resolve("A/tests/frontend/node_modules/playwright-core/lib/utilsBundle.js"));

async function outline(page) {
  const png=PNG.sync.read(fs.readFileSync(path.join(global.runFolder,"supply.png")));
  const {x,top,join,bottom}=await page.locator("#command-palette").evaluate(el=>{
    const r=el.getBoundingClientRect();
    const seam=el.querySelector(".palette-line").getBoundingClientRect().bottom;
    return {x:r.left+r.width*.34,top:r.top,join:seam,bottom:r.bottom};
  });
  const scale=png.width/await page.evaluate(()=>innerWidth);
  const pixel=y=>png.data.readUInt32BE(4*(Math.round(y)*png.width+Math.round(x*scale)));
  const border=pixel(bottom*scale-1);
  assert.equal(pixel(top*scale),border,"top and bottom must share an outline");
  assert.notEqual(pixel(join*scale-4*scale),border,"outline is distinct from input");
  assert.equal(pixel(join*scale-1),pixel(join*scale-4*scale),"no horizontal rule above results");
}

async function capture(page,name) {
  const cdp=await page.context().newCDPSession(page);
  try {
    const {data}=await cdp.send("Page.captureScreenshot",{format:"png"});
    fs.writeFileSync(path.join(global.runFolder,name+".png"),Buffer.from(data,"base64"));
  } finally {await cdp.detach();}
}

single("F09B.PALETTE",async(app,row)=>{
  await example(app,"팔레트");
  const page=app.page;
  const reader=await openReader(app);
  const q=page.locator("#palette-query");
  const focus=async p=>p.waitForFunction(()=>document.activeElement?.id==="palette-query");
  const mode=()=>page.locator("#command-palette").getAttribute("data-mode");
  const selected=()=>page.locator(".rg-active[data-el]").evaluateAll(a=>a.map(x=>x.dataset.el).sort());
  const visible=()=>page.locator("[data-el]").evaluateAll(a=>a.map(x=>x.dataset.el).sort());
  await page.locator("#sheet-new").click();
  assert.deepEqual(await visible(),[]);
  await page.keyboard.press("Control+b");
  await page.locator("#library[hidden]").waitFor({state:"attached"});
  await page.waitForFunction(()=>{
    const choose=document.querySelector("#choose");
    const r=choose.getBoundingClientRect();
    const prompt=document.querySelector("#command-palette").getBoundingClientRect();
    return prompt.left>=r.right && choose.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  await page.keyboard.press("Control+b");
  await page.locator("#library").waitFor({state:"visible"});
  const closed=()=>page.locator("#command-palette").evaluate(el=>
    !el.hasAttribute("data-open") && document.activeElement!==el.querySelector("input"));
  const field=await q.boundingBox();
  const x=field.x+field.width/2, y=field.y+field.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  try {
    assert.ok(await closed(),"pressing the title bar must not focus the input");
    await page.mouse.move(x+32,y,{steps:4});
  } finally {
    await page.mouse.up();
  }
  row.closedAfterDrag=await closed();
  assert.ok(row.closedAfterDrag,"a title drag must not open the palette");
  await q.click();
  await focus(page);
  await page.locator("#palette-results [data-operation=add]").waitFor();
  const rect=await page.locator(".rg-scene").boundingBox();
  const bar=await page.locator("#command-palette").boundingBox();
  row.aligned=Math.abs(rect.x-bar.x)<1 && Math.abs(rect.width-bar.width)<1;
  await capture(page,"commands");
  await q.fill("공급망");
  await q.press("End");
  const editing=await q.boundingBox();
  await page.mouse.move(editing.x+1,y);
  await page.mouse.down();
  try {
    await page.mouse.move(editing.x+Math.min(90,editing.width-2),y,{steps:5});
  } finally {
    await page.mouse.up();
  }
  await page.waitForFunction(()=>{
    const field=document.querySelector("#palette-query");
    return field.selectionStart===0 && field.selectionEnd===3;
  },null,{timeout:3000});
  row.textSelection=await q.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd));
  assert.equal(row.textSelection,"공급망");
  await q.press("End");
  row.matches=await page.locator("[data-result]").evaluateAll(a=>a.map(x=>x.dataset.result));
  // The on-disk example also says "공급하는" in the oil definition.
  assert.deepEqual(row.matches,["d","m","def-f"]);
  row.first=await visible();
  row.readable=parseInt(await page.locator(".rg-ratio").innerText())>=90;
  const popup=await page.locator("#palette-popup").boundingBox();
  for (const card of await page.locator("[data-el]").all()) {
    const r=await card.boundingBox();
    assert.ok(r.y>=popup.y+popup.height && r.y+r.height<=rect.y+rect.height);
  }
  assert.deepEqual(await selected(),[]);
  await capture(page,"supply");
  await outline(page);
  await q.press("ArrowDown");
  row.second=await visible();
  await q.press("Shift+Enter");
  assert.equal(await q.inputValue(),"공급망");
  await q.press("Tab");
  row.modes=[await mode()];
  assert.deepEqual(await visible(),[]);
  assert.deepEqual(await page.locator("[data-result]").evaluateAll(a=>a.map(x=>x.dataset.result)),["d","m","def-f"]);
  await q.press("Tab");
  row.modes.push(await mode());
  assert.equal(await q.inputValue(),"");
  await q.press("Tab");
  row.modes.push(await mode());
  assert.equal(await q.inputValue(),"공급망");
  await q.press("Escape");
  row.cancel=await visible();
  const other=reader.page;
  await other.locator(".reading").focus();
  await other.keyboard.press("Control+f");
  await focus(other);
  const local=other.locator("#palette-query");
  await local.fill("공급망");
  // F16-032: every open description is searchable, even when its tab is hidden.
  await other.locator("[data-result=supply]").waitFor();
  const matches = () => other.locator("[data-result]").evaluateAll(rows =>
    rows.map(row => row.dataset.result).sort());
  assert.deepEqual(await matches(), ["c", "supply"]);
  const switchMode = async (via, mode, value) => {
    if (via === "click") await other.locator("#palette-tool").click();
    else await local.press(via);
    assert.equal(await other.locator("#command-palette").getAttribute("data-mode"), mode);
    assert.equal(await local.inputValue(), value);
    assert.ok(await local.evaluate(el => document.activeElement === el));
    assert.ok(await closed(), "Cycling the reader prompt must not open the command palette on main");
  };
  await switchMode("Tab", "codex", "");
  await local.fill("독립 초안");
  await switchMode("Tab", "find", "공급망");
  await switchMode("Shift+Tab", "codex", "독립 초안");
  await switchMode("click", "find", "공급망");
  await switchMode("click", "codex", "독립 초안");
  await switchMode("Shift+Tab", "find", "공급망");
  await local.fill("130kW");
  await other.locator("[data-result=simulation]").waitFor();
  assert.ok((await matches()).includes("c"));
  assert.equal(await other.locator("#document-tabs [aria-selected=true]").getAttribute("data-id"), "c");
  await local.press("Escape");
  await other.evaluate(()=>{
    window.addEventListener("rulegraph-palette-return",()=>{document.body.dataset.returned="true";},{once:true});
  });
  await other.keyboard.press("Control+p");
  await focus(page);
  await q.fill("공급망");await q.press("Escape");
  await other.locator("body[data-returned=true]").waitFor();
  row.restored=await other.locator(".reading").evaluate(el=>el===document.activeElement);
  await page.keyboard.press("Control+p");
  await focus(page);
  await q.fill("공급망");await q.press("Enter");
  await page.locator("[data-el=o].rg-active").waitFor();
  row.committed=await selected();
  await capture(page,"confirmed");
  assert.deepEqual(row.committed,["f","o"]);
  await page.keyboard.press("Control+z");
  row.undone=await visible();
  assert.deepEqual(row.undone,[]);
  await closeReader(app,reader);
});
