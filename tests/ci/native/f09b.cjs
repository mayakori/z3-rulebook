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
  // Exercise the actual shared WebView lock without starting Codex.
  const queueId="test-"+Date.now();
  await page.evaluate(async id=>{
    const {turnQueue}=await import("/codex.js");
    const gate=Promise.withResolvers();
    const acquired=Promise.withResolvers();
    window.finishQueueTest=gate.resolve;
    window.firstTurn=turnQueue(id)(async()=>{acquired.resolve();await gate.promise;return false;});
    await acquired.promise;
  },queueId);
  await reader.page.evaluate(async id=>{
    const {turnQueue}=await import("/codex.js");
    window.waitingTurn=turnQueue(id)(blocked=>blocked);
  },queueId);
  await page.waitForFunction(async id=>(await navigator.locks.query()).pending.some(
    lock=>lock.name==="rulegraph.codex."+id),queueId,{timeout:3000});
  await page.evaluate(()=>{window.finishQueueTest();return window.firstTurn;});
  assert.equal(await reader.page.evaluate(()=>window.waitingTurn),true);
  const q=page.locator("#palette-query");
  const focus=async p=>p.waitForFunction(()=>document.activeElement?.id==="palette-query");
  const mode=()=>page.locator("#command-palette").getAttribute("data-mode");
  const selected=()=>page.locator(".rg-active[data-el]").evaluateAll(a=>a.map(x=>x.dataset.el).sort());
  const visible=()=>page.locator("[data-el]").evaluateAll(a=>a.map(x=>x.dataset.el).sort());
  await page.locator("#sheet-new").click();
  assert.deepEqual(await visible(),[]);
  await page.locator("#rg-board").focus();
  await page.keyboard.press("Shift+a");
  await focus(page);
  row.addShortcut=await q.getAttribute("placeholder");
  assert.equal(row.addShortcut,"추가할 노드 또는 명제 선택");
  await page.locator("[data-result=t]").waitFor();
  await q.press("Escape");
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
  // Deliver provisional text to this isolated WebView without sending OS keys.
  await q.press("Tab");
  assert.equal(await mode(),"find");
  const ime=await page.context().newCDPSession(page);
  try {
    for (const text of ["ㅈ","ㅈㄱ","ㅈㄱㅌ","ㅈㄱㅌㅂ"]) {
      await ime.send("Input.imeSetComposition",{text,selectionStart:text.length,selectionEnd:text.length});
      assert.equal(await q.inputValue(),text);
      assert.equal(await page.locator("[data-result=t]").count(),1);
      assert.deepEqual(await visible(),[]);
    }
    row.initials=await page.locator("[data-result]").evaluateAll(rows=>rows.map(r=>r.dataset.result));
    assert.deepEqual(row.initials,["t","def-t"]);
    await capture(page,"find-initials");
    await ime.send("Input.insertText",{text:"ㅈㄱㅌㅂ"});
    assert.equal(await q.inputValue(),"ㅈㄱㅌㅂ");
  } finally {
    await ime.detach();
  }
  await q.press("Escape");
  await page.keyboard.press("Control+p");
  await focus(page);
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
  await page.keyboard.press("Control+f");
  await focus(page);
  await q.fill("wrxq");
  row.englishInitials=await page.locator("[data-result]").evaluateAll(els=>els.map(el=>el.dataset.result));
  assert.deepEqual(row.englishInitials,["t","def-t"]);
  assert.equal(await q.inputValue(),"wrxq");
  assert.deepEqual(await visible(),[]);
  await capture(page,"english-initials");
  await q.press("Escape");
  const other=reader.page;
  await other.locator(".reading").focus();
  await other.keyboard.press("Control+f");
  await focus(other);
  const local=other.locator("#palette-query");
  await local.fill("공급망");
  const localMode=()=>other.locator("#command-palette").getAttribute("data-mode");
  const localIds=()=>other.locator("[data-result]").evaluateAll(els=>els.map(el=>el.dataset.result).sort());
  // The reader mounts a single pane. Count every matched occurrence on its
  // own tab and verify title ranges independently from the visible body.
  const highlighted=(selector=".markdown-host")=>other.evaluate(selector=>
    [...CSS.highlights.get("rulegraph-reader-find") || []]
      .filter(range=>range.startContainer.parentElement.closest(selector))
      .map(range=>range.toString()).join(""),selector);
  const tab=()=>other.locator("#document-tabs [aria-selected=true]").getAttribute("data-id");
  const onTab=async (id,expected)=>{
    await other.locator('[data-result="'+id+'"]:has(.palette-snippet)').last().hover();
    await other.locator('.markdown-host[data-document-id="'+id+'"]').waitFor();
    await focus(other);
    assert.equal(await tab(),id);
    assert.equal(await highlighted(), expected);
  };
  row.readerBody=await localIds();
  assert.deepEqual(row.readerBody,["c","supply","supply"]);
  assert.equal(await highlighted("#document-tabs"),"공급망");
  await onTab("supply","공급망");
  await onTab("c","공급망");
  await local.press("Tab");
  assert.equal(await localMode(),"codex");
  await local.fill("문서 초안");
  await local.press("Control+Enter");
  assert.ok(await other.locator("#codex-review").isVisible());
  await local.press("Escape");
  assert.equal(await localMode(),"codex");
  await local.press("Tab");
  assert.equal(await localMode(),"find");
  assert.equal(await local.inputValue(),"공급망");
  await other.locator("#palette-tool").click();
  assert.equal(await localMode(),"codex");
  assert.equal(await local.inputValue(),"문서 초안");
  await other.locator("#palette-tool").click();
  assert.equal(await localMode(),"find");
  await focus(other);
  await local.press("Shift+Tab");
  assert.equal(await localMode(),"codex");
  assert.equal(await local.inputValue(),"문서 초안");
  await local.press("Shift+Tab");
  assert.equal(await localMode(),"find");
  assert.equal(await local.inputValue(),"공급망");
  assert.ok(await closed(), "Reader mode switches must leave the main palette closed");
  await other.locator("[data-result=c]").click();
  assert.equal(await highlighted(),"공급망");
  assert.equal(await highlighted("#document-tabs"),"공급망");
  await capture(other,"reader-text");
  await local.fill("20%");
  assert.deepEqual(await localIds(),["simulation"]);
  await local.press("Enter");
  assert.equal(await highlighted(),"20%");
  await capture(other,"reader-table");
  await local.fill("이 창에는 없는 문구");
  assert.deepEqual(await localIds(),[]);
  await local.press("Escape");
  const readingPosition=()=>other.evaluate(()=>["#body",".reading",".facts"].map(s=>document.querySelector(s).scrollTop));
  const startPosition=await readingPosition();
  const originalTab=await tab();
  assert.equal(originalTab,"simulation");
  await other.keyboard.press("Control+f");
  await focus(other);
  // Measure the actual matched line while the results are still open,
  // including the stacked, 200% reader where the list covers the first lines.
  async function shownAt(selector,option) {
    const measure=selector=>{
      const popup=document.querySelector("#palette-popup");
      const match=selector===".facts" ? document.querySelector(".facts .palette-hit") :
        [...CSS.highlights.get("rulegraph-reader-find") || []].find(range=>
          range.startContainer.parentElement.closest(selector));
      const line=match?.getClientRects()[0];
      const box=document.querySelector("#body").getBoundingClientRect();
      const menu=popup.getBoundingClientRect();
      const covered=line && line.left<menu.right && line.right>menu.left;
      const top=Math.max(box.top,covered ? menu.bottom : 0);
      return {selector,top,bottom:box.bottom,match:[line?.top,line?.bottom],
        option:popup.querySelector("[aria-selected=true]")?.dataset.option,
        focus:document.activeElement.id,open:!popup.hidden};
    };
    const visible=location=>location.open && location.option===String(option) && location.focus==="palette-query" &&
      location.match[0]!=null && location.match[0]>=location.top-1 && location.match[1]<=location.bottom+1;
    const until=Date.now()+3000;
    let location;
    do {
      await other.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
      location=await other.evaluate(measure,selector);
    } while (!visible(location) && Date.now()<until);
    (row.locations??=[]).push(location);
    if (!visible(location)) {
      await capture(other,"follow-failure");
      assert.fail("Reader preview outside visible area "+JSON.stringify(location));
    }
  }
  await local.fill("130kW");
  assert.deepEqual(await localIds(),["c","c","simulation"]);
  assert.equal(await highlighted(),"130kW");
  assert.equal((await other.locator(".facts mark.palette-hit").allTextContents()).join(""),"130kW");
  await shownAt(".markdown-host[data-document-id=simulation] td",0);
  await local.press("ArrowDown");
  await shownAt(".facts",1);
  await other.locator("[data-result=c]").nth(1).hover();
  await shownAt(".markdown-host[data-document-id=c] p",2);
  assert.equal(await highlighted(),"130kW");
  await capture(other,"reader-follow-text");
  await other.locator("[data-result=simulation]").hover();
  await shownAt(".markdown-host[data-document-id=simulation] td",0);
  assert.equal(await highlighted(),"130kW");
  await capture(other,"reader-follow-table");
  await local.press("Escape");
  assert.equal(await tab(),originalTab);
  await other.waitForFunction(start=>["#body",".reading",".facts"].every(
    (sel,i)=>document.querySelector(sel).scrollTop===start[i]),startPosition);
  assert.deepEqual(await readingPosition(),startPosition);
  row.followed=["table","formula","paragraph","table","restored"];
  await other.keyboard.press("Control+f");
  await focus(other);
  await local.fill("석유");
  const oil=other.locator("[data-result=c]");
  row.oilMatches=await localIds();
  assert.deepEqual(row.oilMatches,["c","c","c","c","c","simulation","supply","supply"]);
  const linked=oil.first().locator(".palette-name small");
  row.nodeNames=await linked.textContent();
  assert.equal(row.nodeNames,"증기터빈 · 석유 발전기");
  assert.ok(await linked.isVisible());
  assert.equal(await other.locator("[data-more]").count(),0);
  await capture(other,"reader-oil-results");
  assert.equal(await highlighted("#document-tabs"),"석유");
  await onTab("supply","석유");
  await onTab("simulation","석유");
  await onTab("c","석유".repeat(3));
  await oil.first().click();
  assert.equal(await highlighted(),"석유".repeat(3));
  assert.equal(await highlighted("#document-tabs"),"석유");
  await capture(other,"reader-oil-all");
  await local.press("Escape");
  assert.equal(await highlighted(),"");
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
  await page.keyboard.press("Control+Shift+p");
  await focus(page);
  assert.equal(await page.locator(".codex-item").count(),0);
  await q.fill("비교");
  await q.press("Escape");
  await page.keyboard.press("Control+Backquote");
  await focus(page);
  assert.equal(await q.inputValue(),"비교");
  assert.equal(await page.locator(".codex-item").count(),2);
  const aligned=await page.locator("#command-palette").evaluate(host=>{
    const rect=s=>host.querySelector(s).getBoundingClientRect();
    const line=rect(".palette-line"),item=rect(".codex-item"),toggle=rect(".codex-toggle");
    const hint=getComputedStyle(host.querySelector(".codex-toggle span"));
    return line.height===41 && item.height===41 && toggle.height===41 &&
      item.top===line.bottom && item.left===line.left && toggle.top===item.top &&
      toggle.right===host.getBoundingClientRect().right && hint.fontSize==="11.5px" &&
      hint.fontFamily.includes("Noto Sans KR");
  });
  assert.ok(aligned,"Codex uses the caption height, palette edges and shortcut font");
  const controlsAligned=await page.locator("#codex-status").evaluate(box=>{
    const button=box.querySelector("#codex-focus");
    const notice=box.querySelector(".codex-notice");
    const toggle=document.querySelector(".codex-toggle");
    const rect=el=>el.getBoundingClientRect();
    return rect(button).height===rect(toggle).height && rect(button).height===41 &&
      rect(button).top===rect(box).top && rect(notice).right===rect(box).right &&
      getComputedStyle(button).padding===getComputedStyle(toggle).padding;
  });
  assert.ok(controlsAligned,"Codex session controls follow the right edge and review button geometry");
  // Exercise the response layout without making an external request.
  const answerAligned=await page.locator("#codex-status").evaluate(box=>{
    const line=box.querySelector(".codex-session");
    const prior=[...line.childNodes];
    const link=document.createElement("button"), answer=document.createElement("div");
    link.id="codex-focus";
    link.textContent="Codex 창으로 전환";
    answer.className="codex-answer";
    answer.textContent="ㅎㅇ 👋 뭐 도와드릴까요?";
    line.replaceChildren(link);
    box.prepend(answer);
    try {
      const rect=el=>el.getBoundingClientRect();
      const aligned=()=>rect(answer).left===rect(box).left && rect(answer).right<=rect(link).left &&
        rect(link).right===rect(box).right && rect(answer).top===rect(link).top;
      if (!aligned() || rect(box).height!==41) return false;
      answer.textContent="긴 답변".repeat(300);
      return aligned() && answer.scrollHeight>answer.clientHeight && box.scrollWidth===box.clientWidth;
    } finally {
      answer.remove();
      line.replaceChildren(...prior);
    }
  });
  assert.ok(answerAligned,"Short answers share the 41px row with the right button; long answers wrap on the left");
  await q.press("ArrowDown");
  assert.ok(await page.locator("#codex-preview").isVisible());
  await page.keyboard.press("Escape");
  await focus(page);
  await q.press("Control+Enter");
  assert.ok(await page.locator("#codex-review").isVisible());
  await q.press("Control+Enter");
  // Keep the system clipboard untouched. The native command is also barred
  // from switching windows on the isolated desktop.
  await page.evaluate(()=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
      async writeText(text){
        const [question,refs]=text.split("\n\nZ3 Rulebook 참조\n");
        window.copyVerified=question==="비교" && JSON.parse(refs).length===2;
      }
    }});
  });
  try {
    await q.press("Enter");
    await page.locator("#codex-status").filter({hasText:"격리 검사에서는 Codex 창으로 전환하지 않습니다."}).waitFor({timeout:5000});
    assert.equal(await page.evaluate(()=>window.copyVerified),true);
  } finally {
    await page.evaluate(()=>{delete navigator.clipboard;delete window.copyVerified;});
  }
  await q.press("Escape");
  assert.deepEqual(row.committed,["f","o"]);
  await page.keyboard.press("Control+z");
  row.undone=await visible();
  assert.deepEqual(row.undone,[]);
  // Follow a confirmed read-only result on the empty sheet. The first
  // reader already has the same document and must not receive the match.
  await page.keyboard.press("Control+f");
  await focus(page);
  await q.fill("130kW");
  await page.locator("[data-result=c]").waitFor();
  await q.press("Enter");
  await page.locator("#palette-popup[hidden]").waitFor({state:"attached"});
  const matched=await openReader(app,"#palette-evidence [data-open=c]");
  await matched.page.locator(".facts .palette-hit").first().waitFor({timeout:8000});
  row.found=(await matched.page.locator(".facts .palette-hit").allTextContents()).join("");
  assert.equal(row.found,"130kW");
  assert.equal(await other.locator(".facts .palette-hit").count(),0);
  await capture(matched.page,"find-reader");
  // F16 removed the return button. The caption close invokes the same
  // native restore_origin path as an active close without global input.
  await closeReader(app,matched,true);
  await focus(page);
  await page.locator("#palette-popup [data-result=c][aria-selected=true]").waitFor();
  row.returnedQuery=await q.inputValue();
  assert.equal(row.returnedQuery,"130kW");
  assert.deepEqual(await visible(),[]);
  await capture(page,"find-return");
  await q.press("Escape");
  await closeReader(app,reader);
});
