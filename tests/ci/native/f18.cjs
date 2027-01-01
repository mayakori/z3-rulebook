"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example } = require("./windows.cjs");
const { selectFolder, fixture } = require("./native.cjs");

single("F18.CANVASES", async (app,row) => {
  const p=app.page, at=s=>p.locator(s);
  // Capture the complete WebView surface even at 200% app zoom.
  const capture=async file=>{
    const cdp=await p.context().newCDPSession(p);
    try {
      const {data}=await cdp.send("Page.captureScreenshot",{format:"png"});
      fs.writeFileSync(path.join(global.runFolder,file),Buffer.from(data,"base64"));
    } finally { await cdp.detach(); }
  };
  const errors=[];
  p.on("pageerror", error=>errors.push(error.name));
  const dir=await example(app,"캔버스");
  await at("#rg-board").focus();
  await p.keyboard.press("Control+w");
  assert.equal(await at("[data-work-tab]").count(),1);
  assert.equal(await at("#unsaved").isVisible(),false);
  assert.equal(await at("#library input[type=search], #library .filter").count(),0);
  assert.equal(await at("#palette-query").isVisible(),true);
  const useFullWidth=()=>p.evaluate(()=>["#rg-lib","#rg-inspect-body","#tree"].every(selector=>{
    const el=document.querySelector(selector);
    return !el.clientHeight || el.scrollHeight>el.clientHeight ||
      Math.abs(el.clientWidth-el.getBoundingClientRect().width)<1;
  }));
  assert.ok(await useFullWidth());
  const sort=at("#claim-sort");
  await sort.hover();
  // The entire trailing segment is clickable, including the outer edge.
  const fitted=await sort.evaluate(el=>{
    const heading=el.closest(".rg-rule-heading");
    const box=el.getBoundingClientRect(), head=heading.getBoundingClientRect();
    const bottom=head.bottom-parseFloat(getComputedStyle(heading).borderBottomWidth);
    return Math.abs(head.right-box.right)<1 && Math.abs(head.top-box.top)<1 &&
      Math.abs(bottom-box.bottom)<1 && getComputedStyle(el).borderRadius==="0px";
  });
  assert.ok(fitted,"sort button must fill the right edge of the heading");
  const top=await at("#rg-inspect-body").evaluate(el=>el.scrollTop);
  await p.mouse.wheel(0,120);
  await p.waitForFunction(()=>document.querySelector("#claim-sort")?.value==="name");
  assert.equal(await at("#rg-inspect-body").evaluate(el=>el.scrollTop),top);
  await p.mouse.wheel(0,-120);
  await p.waitForFunction(()=>document.querySelector("#claim-sort")?.value==="status");
  await p.mouse.wheel(0,-120);
  await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  assert.equal(await sort.inputValue(),"status");
  assert.equal(await at("#rg-inspect-body").evaluate(el=>el.scrollTop),top);
  const name=async text=>{
    await at("#tree-name").fill(text);
    await at("#tree-name").press("Enter");
    await at("#tree-name").waitFor({state:"detached"});
  };
  const entry=text=>at("#tree [data-canvas]").filter({hasText:text});
  const folder=at("#tree [data-branch]").filter({hasText:"보관"});
  const save=async text=>{await at("#save").click();await name(text);};
  await at("#rg-board").focus();
  await p.keyboard.press("Control+s");
  await name("출력 비교");
  const savedId=await entry("출력 비교").getAttribute("data-canvas");
  await at("[data-camera=in]").click();
  await p.keyboard.press("Control+s");
  assert.equal(await at("#tree-name").count(),0);
  assert.equal(await entry("출력 비교").getAttribute("data-canvas"),savedId);
  await p.keyboard.press("Control+Shift+e");
  assert.equal(await at("#explorer").isVisible(),false);
  await p.keyboard.press("Control+Shift+e");
  assert.equal(await at("#explorer").isVisible(),true);
  assert.equal(await at("#issues").isVisible(),false);
  await at("#add-folder").click();
  await name("보관");
  await at("#sheet-new").click();
  assert.ok(await at("#explorer").isVisible());
  await at("[data-list=o]").click();
  await save("발전기");
  await entry("출력 비교").click({modifiers:["Control"]});
  await entry("발전기").click({modifiers:["Control"]});
  row.selected = await at("#tree [data-canvas][aria-pressed=true]").count();
  assert.equal(row.selected,2);
  await entry("출력 비교").click({button:"right"});
  await at('[data-tree-action="move"]').click();
  await at("#canvas-destination").selectOption(await folder.getAttribute("data-branch"));
  await at("#canvas-move-confirm").click();
  await p.waitForFunction(()=>document.querySelector("#tree [data-branch] .rg-qty")?.textContent==="2");
  await selectFolder(app,fixture("다른캔버스-"+app.pid));
  // Only the runner's private dev profile is inspected. Never launch the
  // Windows shell from a test desktop.
  const personal=path.resolve("A/.harness/dev/appdata/personal");
  const copies=fs.readdirSync(personal).map(key=>path.join(personal,key,"캔버스","보관"))
    .filter(dir=>fs.existsSync(path.join(dir,"출력 비교.canvas.json")));
  assert.equal(copies.length,1);
  for (const name of ["출력 비교","발전기"]) {
    const item=JSON.parse(fs.readFileSync(path.join(copies[0],name+".canvas.json"),"utf8"));
    assert.equal(item.name,name);
    assert.ok(item.view.board.positions.length);
  }
  await at("#explore").click();
  assert.equal(await at("#tree [data-canvas]").count(),0);
  await selectFolder(app,dir);
  await at("#explore").click();
  row.restored = await folder.locator(".rg-qty").innerText();
  assert.equal(row.restored,"2");
  await folder.click({button:"right"});
  assert.ok(await at('[data-tree-action="reveal"]').isVisible());
  await p.keyboard.press("Escape");
  const tabCount=await at("[data-work-tab]").count();
  const first=await entry("출력 비교").boundingBox(),last=await entry("발전기").boundingBox();
  await p.mouse.move(first.x+first.width-26,first.y+9);
  await p.mouse.down();
  try {
    await p.mouse.move(last.x+86,last.y+12,{steps:8});
    assert.ok(await at("#tree .canvas-marquee").isVisible());
  } finally { await p.mouse.up(); }
  assert.equal(await at("#tree [data-canvas][aria-pressed=true]").count(),2);
  await p.keyboard.press("Escape");
  await entry("출력 비교").click();
  assert.equal(await at("[data-work-tab]").count(),tabCount);
  await entry("발전기").click({modifiers:["Shift"]});
  assert.equal(await at("#tree [data-canvas][aria-pressed=true]").count(),2);
  await entry("출력 비교").dblclick();
  await at("[data-el=t].rg-active").waitFor();
  await at("[data-camera=in]").click();
  const selected = at("[data-work-tab][aria-selected=true]");
  row.separate = await selected.evaluate(el=>{
    const tab=el.getBoundingClientRect(), close=el.nextElementSibling.getBoundingClientRect();
    return tab.width>0 && tab.right<=close.left+0.5;
  });
  assert.ok(row.separate);
  await selected.click({button:"middle"});
  await at("#unsaved[open]").waitFor();
  assert.equal(await at("#unsaved-title").innerText(),"‘출력 비교’의 변경 사항을 저장할까요?");
  await capture("canvas-close-edited.png");
  await p.keyboard.press("Escape");
  await at("#unsaved").waitFor({state:"hidden"});
  assert.ok(await at("#explorer").isVisible());
  await entry("출력 비교").click();
  await entry("발전기").click({modifiers:["Control"]});
  await entry("발전기").press("Delete");
  await at("#canvas-delete-confirm").click();
  await p.waitForFunction(()=>document.querySelectorAll("#tree [data-canvas]").length===0);
  row.detached = await at("[data-el=t].rg-active").isVisible();
  assert.ok(row.detached);
  await at("#work-undo").click();
  assert.equal(await at("#tree [data-canvas]").count(),2);
  assert.equal((await selected.innerText()).trim(),"출력 비교");
  await at("#work-redo").click();
  assert.equal(await at("#tree [data-canvas]").count(),0);
  await selectFolder(app,fixture("캔버스확인-"+app.pid));
  assert.deepEqual(fs.readdirSync(copies[0]).filter(file=>file.endsWith(".canvas.json")),[]);
  await selectFolder(app,dir);
  await at("#explore").click();
  row.after=await at("#tree [data-canvas]").count();
  assert.equal(row.after,0);
  // Reproduce the original pointer path, using the destination's centre
  // before dragging. Relocating it after pointerdown would hide a layout jump.
  const panes=()=>p.evaluate(()=>["#library",".rg-scene","#rg-inspect"].map(s=>{
    const {x,y,width,height}=document.querySelector(s).getBoundingClientRect();
    return [x,y,width,height];
  }));
  const before=await panes();
  for (const label of ["이동할 폴더","목적지"]) {
    await at("#add-folder").click();
    await name(label);
  }
  const source=at("#tree [data-branch]").filter({hasText:"이동할 폴더"});
  const target=at("#tree [data-branch]").filter({hasText:"목적지"});
  const start=await source.boundingBox(), end=await target.boundingBox();
  await p.mouse.move(start.x+50,start.y+start.height/2);
  await p.mouse.down();
  try {
    await p.mouse.move(start.x+62,start.y+start.height/2,{steps:3});
    assert.equal(await at("#canvas-selection").count(),0);
    assert.deepEqual(await target.boundingBox(),end);
    await p.mouse.move(end.x+50,end.y+end.height/2,{steps:5});
  } finally {
    await p.mouse.up();
  }
  // The earlier, now-empty archive is still the first folder in the tree.
  // Check the actual drop target and its child, not the first counter.
  await target.locator("xpath=../..").locator('.rg-entries [data-branch]').filter({hasText:"이동할 폴더"}).waitFor();
  assert.equal(await target.locator(".rg-qty").innerText(),"1");
  assert.equal(await at("#tree-error").innerText(),"");
  assert.ok(await useFullWidth());
  // Grab the canvas before pressing Enter in the new folder's name field.
  // The pointerdown must both commit the name and start the move.
  await save("보낼 배치");
  await at("#add-folder").click();
  await at("#tree-name").fill("검토 완료");
  const from=await entry("보낼 배치").boundingBox(), to=await at("#tree-name").boundingBox();
  await p.mouse.move(from.x+50,from.y+from.height/2);
  await p.mouse.down();
  try {
    await p.mouse.move(to.x+20,to.y+to.height/2,{steps:8});
  } finally {
    await p.mouse.up();
  }
  const destination=at("#tree [data-branch]").filter({hasText:"검토 완료"});
  await destination.waitFor();
  assert.equal(await entry("보낼 배치").getAttribute("data-folder"),await destination.getAttribute("data-branch"));
  await at("#canvas-root").click();
  await p.keyboard.press("Control+Shift+s");
  await name("추가 배치");
  const drag=async (source,where,ratio,check)=>{
    await source.scrollIntoViewIfNeeded();
    const a=await source.locator("span").boundingBox();
    await p.mouse.move(a.x+6,a.y+a.height*.5);
    await p.mouse.down();
    try {
      // At 200% zoom the previous move may have scrolled the first row out
      // of the panel. Reach it with the same edge scrolling as a real drag.
      const edge=await where.evaluate(el=>{
        if (!el.closest("#tree")) return null;
        const box=el.getBoundingClientRect(), tree=el.closest("#tree").getBoundingClientRect();
        if (box.top<tree.top) return [tree.left+60,tree.top+3,"up"];
        if (box.bottom>tree.bottom) return [tree.left+60,tree.bottom-3,"down"];
        return null;
      });
      if (edge) {
        await p.mouse.move(edge[0],edge[1],{steps:7});
        await p.waitForFunction(direction=>{
          const tree=document.querySelector("#tree");
          return direction==="up" ? tree.scrollTop===0 : tree.scrollTop+tree.clientHeight>=tree.scrollHeight-1;
        },edge[2]);
      }
      const b=await where.boundingBox();
      await p.mouse.move(b.x+b.width*.55,b.y+b.height*ratio,{steps:9});
      await check();
    } finally { await p.mouse.up(); }
    assert.ok(await at("#canvas-ghost").isHidden());
  };
  await drag(entry("추가 배치"),entry("보낼 배치"),.15,async()=>{
    assert.equal(await at("#canvas-ghost").getAttribute("data-kind"),"insert");
    const preview=at("#canvas-ghost svg[role=img]");
    assert.ok(await preview.isVisible(),JSON.stringify(await at("#canvas-ghost").evaluate(el=>({
      width:innerWidth,height:innerHeight,kind:el.dataset.kind,
      svg:!!el.querySelector("svg[role=img]"),empty:!!el.querySelector(".file-empty"),
    }))));
    assert.ok(await at("#tree .drop-list").isVisible());
    assert.equal((await at(".canvas-insertion").boundingBox()).height,2);
    await capture("canvas-insert.png");
  });
  const treeOrder=()=>at("#tree [data-canvas] span").allTextContents();
  assert.deepEqual(await treeOrder(),["추가 배치","보낼 배치"]);
  await p.keyboard.press("Control+z");
  assert.equal(await entry("추가 배치").getAttribute("data-folder"),"");
  await p.keyboard.press("Control+y");
  assert.equal(await entry("추가 배치").getAttribute("data-folder"),await destination.getAttribute("data-branch"));
  await drag(destination,folder,.15,async()=>{
    assert.equal(await at("#canvas-ghost").getAttribute("data-kind"),"insert",JSON.stringify(await p.evaluate(()=>{
      const tree=document.querySelector("#tree");
      return {scroll:tree.scrollTop,height:tree.clientHeight,
        positions:Array.from(tree.querySelectorAll("[data-entry]"),el=>el.getBoundingClientRect().top),
        ghost:document.querySelector("#canvas-ghost").textContent};
    })));
    assert.equal(await at(".canvas-insertion").getAttribute("data-side"),"before");
  });
  assert.equal(await at("#tree [data-branch] span").first().innerText(),"검토 완료");
  await destination.dblclick();
  const beforeDrop=await at("[data-work-tab]").count();
  await drag(destination,at("#rg-board"),.4,async()=>{
    assert.ok(await at("#canvas-drop").isVisible());
    assert.equal(await at("#canvas-ghost").getAttribute("data-kind"),"open");
    assert.equal(await at("[data-work-tab]").count(),beforeDrop);
    await capture("canvas-open.png");
  });
  row.openedBatch=await at("[data-work-tab]").count()-beforeDrop;
  assert.deepEqual((await at("[data-work-tab] span").allTextContents()).slice(-2),["추가 배치","보낼 배치"]);
  assert.equal(await destination.getAttribute("aria-expanded"),"false");
  assert.ok(await at("#explorer").isVisible());
  await selectFolder(app,fixture("정렬확인-"+app.pid));
  await selectFolder(app,dir);
  await at("#explore").click();
  assert.equal(await at("#tree [data-branch] span").first().innerText(),"검토 완료");
  await destination.dblclick();
  assert.deepEqual(await treeOrder(),["추가 배치","보낼 배치"]);
  row.ordered=true;
  await at("#hide-explorer").click();
  assert.deepEqual(await panes(),before);
  const count=await at("[data-work-tab]").count();
  await p.keyboard.press("Control+t");
  assert.equal(await at("[data-work-tab]").count(),count+1);
  assert.equal(await at("[data-el]").count(),0);
  for (let i=0;i<2;i++) await at("#sheet-new").click();
  const drafts=(await at("[data-work-tab]").allTextContents()).slice(-3);
  assert.equal(new Set(drafts).size,3);
  await p.keyboard.press("Control+1");
  assert.equal(await selected.getAttribute("data-work-tab"),"0");
  await p.keyboard.press("Control+2");
  assert.equal(await selected.getAttribute("data-work-tab"),"1");
  await p.keyboard.press("Control+9");
  assert.equal(await selected.textContent(),drafts[2]);
  await p.keyboard.press("Control+w");
  await at("#unsaved[open]").waitFor();
  assert.equal(await at("#unsaved-title").innerText(),`‘${drafts[2]}’ 탭을 닫기 전에 저장할까요?`);
  await capture("canvas-close-first.png");
  await at('#unsaved [data-answer="cancel"]').click();
  await at("#unsaved").waitFor({state:"hidden"});
  assert.equal(await at("[data-work-tab]").count(),count+3);
  await p.keyboard.press("Control+w");
  await at('#unsaved [data-answer="discard"]').click();
  assert.equal(await at("[data-work-tab]").count(),count+2);
  assert.equal(await selected.textContent(),drafts[1]);
  row.closedActive=true;
  assert.deepEqual(await panes(),before);
  await p.keyboard.press("Control+0");
  await p.waitForFunction(()=>document.documentElement.style.getPropertyValue("--app-zoom")==="1");
  await at("#explore").click();
  await entry("보낼 배치").dblclick();
  await at("[data-camera=fit]").click();
  await drag(entry("보낼 배치"),entry("추가 배치"),.25,async()=>{
    assert.ok(await at("#tree .drop-list").isVisible());
    assert.equal(await at("#canvas-ghost").getAttribute("data-kind"),"insert");
    await capture("canvas-desktop.png");
    await p.keyboard.press("Escape");
  });
  assert.deepEqual(await treeOrder(),["추가 배치","보낼 배치"]);
  assert.equal(await at("#tree .canvas-insertion, #tree .drop-list").count(),0);
  assert.deepEqual(errors,[]);
});
