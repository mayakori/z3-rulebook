"use strict";
const assert = require("node:assert/strict");
const { single, example } = require("./windows.cjs");
const { selectFolder, fixture } = require("./native.cjs");

single("F18.CANVASES", async (app,row) => {
  const p=app.page, at=s=>p.locator(s);
  const errors=[];
  p.on("pageerror", error=>errors.push(error.name));
  const dir=await example(app,"캔버스");
  const name=async text=>{
    await at("#tree-name").fill(text);
    await at("#tree-name").press("Enter");
    await at("#tree-name").waitFor({state:"detached"});
  };
  const entry=text=>at("#tree [data-canvas]").filter({hasText:text});
  const folder=at("#tree [data-branch]").filter({hasText:"보관"});
  const save=async text=>{await at("#save").click();await name(text);};
  await save("출력 비교");
  assert.equal(await at("#issues").isVisible(),false);
  await at("#add-folder").click();
  await name("보관");
  await at("#sheet-new").click();
  await at("[data-list=o]").click();
  await save("발전기");
  await entry("출력 비교").click({modifiers:["Control"]});
  await entry("발전기").click({modifiers:["Control"]});
  row.selected = await at("#tree [data-canvas][aria-pressed=true]").count();
  assert.equal(row.selected,2);
  await p.evaluate(()=>{
    const menu=document.querySelector("#canvas-menu"), tree=document.querySelector("#tree");
    window.canvasMenuEvents=[];
    const record=(ev)=>window.canvasMenuEvents.push([ev.type,menu.hidden,tree.scrollTop,!!ev.target?.closest?.("[data-entry]")]);
    for(const ev of ["contextmenu","scroll","blur","pointerdown"]) window.addEventListener(ev,record,true);
  });
  await entry("출력 비교").click({button:"right"});
  try {
    await at('[data-tree-action="move"]').click();
  } finally {
    row.menuEvents=await p.evaluate(()=>window.canvasMenuEvents.slice(-16));
  }
  await at("#canvas-destination").selectOption(await folder.getAttribute("data-branch"));
  await at("#canvas-move-confirm").click();
  await p.waitForFunction(()=>document.querySelector("#tree [data-branch] .rg-qty")?.textContent==="2");
  await selectFolder(app,fixture("다른캔버스-"+app.pid));
  await at("#explore").click();
  assert.equal(await at("#tree [data-canvas]").count(),0);
  await selectFolder(app,dir);
  await at("#explore").click();
  row.restored = await folder.locator(".rg-qty").innerText();
  assert.equal(row.restored,"2");
  await entry("출력 비교").click();
  await at("[data-el=t].rg-active").waitFor();
  await at("[data-camera=in]").click();
  await at("[data-work-tab][aria-selected=true]").click({button:"middle"});
  await at("#unsaved[open]").waitFor();
  await p.keyboard.press("Escape");
  await at("#unsaved").waitFor({state:"hidden"});
  await at("#explore").click();
  await entry("출력 비교").click({modifiers:["Control"]});
  await entry("발전기").click({modifiers:["Control"]});
  await entry("발전기").press("Delete");
  await at("#canvas-delete-confirm").click();
  await p.waitForFunction(()=>document.querySelectorAll("#tree [data-canvas]").length===0);
  row.detached = await at("[data-el=t].rg-active").isVisible();
  assert.ok(row.detached);
  await selectFolder(app,fixture("캔버스확인-"+app.pid));
  await selectFolder(app,dir);
  await at("#explore").click();
  row.after=await at("#tree [data-canvas]").count();
  assert.equal(row.after,0);
  assert.deepEqual(errors,[]);
});
