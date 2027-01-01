"use strict";
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { single, openReader, closeReader } = require("./windows.cjs");
const { base, wait, fmt, children, post, note, fixture, selectFolder } = require("./native.cjs");
const openSettings = require("./settings.cjs");
const ffi = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const user = ffi.load("user32.dll");
const getDwmAttribute = ffi.load("dwmapi.dll").func(
  "int32 __stdcall DwmGetWindowAttribute(void*,uint32,void*,uint32)",
);
const dpi = user.func("uint32 __stdcall GetDpiForWindow(void*)");
const client = user.func("int __stdcall GetClientRect(void*,void*)");
const outer = user.func("int __stdcall GetWindowRect(void*,void*)");
const screen = user.func("int __stdcall ClientToScreen(void*,void*)");
const move = user.func("int __stdcall SetWindowPos(void*,void*,int,int,int,int,uint32)");
const iconic = user.func("int __stdcall IsIconic(void*)");
const maximized = user.func("int __stdcall IsZoomed(void*)");
const send = user.func("intptr_t __stdcall SendMessageTimeoutW(void*,uint32,uintptr_t,intptr_t,uint32,uint32,void*)");

function bounds(h) {
  const r = Buffer.alloc(16);
  assert.ok(outer(h, r));
  return [0,4,8,12].map(i => r.readInt32LE(i));
}

function native(h, percent, tools, dragX, name) {
  const r = Buffer.alloc(16), origin = Buffer.alloc(8);
  assert.ok(client(h, r) && screen(h, origin));
  // Some DWM versions only support setting DWMWA_BORDER_COLOR.
  const border = Buffer.alloc(4);
  const result = getDwmAttribute(h, 34, border, border.length);
  note("DWMWA_BORDER_COLOR", result, border.readUInt32LE());
  if (result === 0) assert.equal(border.readUInt32LE(), 0xfffffffe);
  const scale = dpi(h) / 96, width = r.readInt32LE(8);
  const left = origin.readInt32LE(), top = origin.readInt32LE(4);
  const [x,y] = bounds(h);
  assert.ok(top - y < 16 * scale, "duplicate system caption");
  const hit = (x,y) => {
    const xy = ((left + x) & 65535) | ((top + y) << 16);
    const result = Buffer.alloc(8);
    assert.ok(send(h, 0x84, 0, xy, 2, 1500, result)); // WM_NCHITTEST
    return result.readInt32LE();
  };
  const px = n => Math.round(n * scale * percent / 100);
  const logicalWidth = width / (scale * percent / 100);
  const button = Math.max(24, Math.min(44, logicalWidth * 0.11));
  const xs = [Math.round(dragX), ...[2.5,1.5,0.5].map(n => width - px(button*n))];
  const hits = xs.map(x => hit(x, px(20)));
  assert.deepEqual(hits,[2,8,9,20]); // HTCAPTION, HTMINBUTTON, HTMAXBUTTON, HTCLOSE
  // The reader places its back button at the old leading drag point.
  assert.equal(hit(px(18),px(20)), name === "reader" ? 1 : 2);
  assert.deepEqual(xs.map(x => hit(x, px(41)-1)), hits);
  assert.deepEqual(xs.map(x => hit(x, px(41))), [1,1,1,1]);
  for (const x of tools) assert.equal(hit(Math.round(x), px(20)), 1);
  assert.equal(hit(width - px(2*button), px(20)), 9);
  assert.equal(hit(width - px(button) - 1, px(20)), 9);
  assert.equal(hit(width / 2 | 0, 0), 12); // HTTOP
  assert.equal(hit(x - left + 1, 100), 10); // HTLEFT
  return { scale, width, hits, button };
}

async function measure(app, view, percent, minTitle = 38) {
  const {page, h, name} = view;
  global.checkDesktop("caption", h, app.pid, {name,percent});
  const scale = dpi(h) / 96;
  await page.waitForFunction(({scale,percent}) => Math.abs(devicePixelRatio - scale * percent/100)<0.01 &&
    document.querySelector(".titlebar")?.dataset.hitScale === String(devicePixelRatio),
    {scale,percent}, {timeout:5000});
  const data = await page.locator(".titlebar").evaluate(el => {
    const box = node => {
      const b = node.getBoundingClientRect();
      return [b.x,b.y,b.width,b.height].map(n => n * devicePixelRatio);
    };
    const buttons = [...el.querySelectorAll("[data-action]")];
    const heading = el.querySelector("#folder, #document-title, #settings-title");
    if (!(heading?.offsetWidth > 1 && heading.offsetHeight > 1)) throw Error("missing heading");
    const toolbar = el.querySelector("header");
    const [titleLeft,,titleWidth] = box(heading);
    const content = document.querySelector("#work, #statement:not([hidden]), .paper, #settings-sheet .settings-layout");
    const tools = [...toolbar.querySelectorAll("button")].filter(b=>b.offsetWidth).map(b => {
      const [x,y,w,h] = box(b);
      if (y < 0 || y+h > box(el)[3]+1 || x+w > box(buttons[0])[0]+1)
        throw Error("toolbar overlaps caption controls " +
          JSON.stringify({id:b.id,tool:box(b),bar:box(el),minimize:box(buttons[0])}));
      return x+w/2;
    });
    return {
      bar: box(el), title: document.title, heading: heading.textContent.trim(),
      dragX:titleLeft+titleWidth/2, titleWidth,
      logo: !!el.querySelector("img, .rg-logo"),
      instanceVisible: el.innerText.includes(window.__RULEGRAPH_DEV_TITLE__) ||
        el.innerText.includes(window.__RULEGRAPH_DEV_SUFFIX__),
      contentTop: box(content)[1], toolbar:box(toolbar), tools,
      buttons:buttons.map(box), glyph:box(buttons[1].querySelector("svg")),
      labels:buttons.map(b => b.getAttribute("aria-label")), dpr:devicePixelRatio,
      hit: buttons.every(b => {
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button") === b;
      }),
    };
  });
  const {width, hits, button} = native(h,percent,data.tools,data.dragX,name);
  note("caption", name, percent, data);
  const ratio = scale * percent/100;
  const near = (a,b) => assert.ok(Math.abs(a - b) <= 1, name + " " + a + " vs " + b);
  near(data.bar[1],0);
  near(data.bar[2],width);
  near(data.bar[3],41*ratio);
  near(data.contentTop,41*ratio);
  near(data.toolbar[1],0);
  near(data.toolbar[3],41*ratio);
  assert.ok(data.heading && !data.logo && !data.instanceVisible);
  assert.ok(!await page.locator(".titlebar").evaluate((el,tag)=>el.innerText.includes(tag),app.tag));
  near(data.glyph[1]+data.glyph[3]/2,20.5*ratio);
  if (name==="main") {
    assert.equal(data.tools.length,1);
    // The launcher can still be hovered after opening the settings window.
    await page.mouse.move(12, 20);
    await page.locator("#settings").evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
    const corner = await page.locator("#help, #settings").evaluateAll(buttons =>
      buttons.map(b => {
        const rect = b.getBoundingClientRect();
        const icon = b.querySelector("svg").getBoundingClientRect();
        const style = getComputedStyle(b);
        return {
          id:b.id, x:rect.x, y:rect.y, width:rect.width, height:rect.height,
          icon:[icon.width,icon.height], radius:style.borderRadius, color:style.color,
          bottom:innerHeight-rect.bottom,
          hit:document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest("button")===b,
        };
      }));
    note("corner buttons",percent,corner);
    assert.deepEqual(corner.map(b=>b.id),["help","settings"]);
    const [help,settings] = corner;
    for (const b of corner) {
      assert.deepEqual([b.width,b.height,...b.icon],[28,28,17,17]);
      assert.equal(b.radius,"3px");
      assert.ok(b.hit);
    }
    near(help.x,4);
    near(help.bottom,4);
    const footer = await page.locator("footer").boundingBox();
    const work = await page.locator("#work").boundingBox();
    near(footer.height,36);
    near(footer.y,work.y+work.height);
    near(footer.y+footer.height,await page.evaluate(()=>innerHeight));
    near(settings.x-help.x-help.width,4);
    near(settings.y,help.y);
    assert.equal(settings.color,help.color);
    assert.equal(data.heading,"발전 설비 예시");
    assert.equal(await page.locator("#folder-parent").innerText(),"data");
    assert.ok(await page.locator("#folder-parent").isVisible());
    const parent = await page.locator("#folder-parent").boundingBox();
    const separator = await page.locator("#folder-separator").boundingBox();
    near((separator.x-parent.x-parent.width)*ratio,0);
    const group = await page.locator(".project-slot").evaluate(el => {
      const name = el.querySelector("#folder"), button = el.querySelector("#choose");
      const rect = button.getBoundingClientRect(), title = name.getBoundingClientRect();
      const icon = button.querySelector("svg").getBoundingClientRect();
      return {
        right:el.getBoundingClientRect().right, button:rect.right,
        nameRight:title.right, buttonLeft:rect.left, icon:icon.width,
        label:button.getAttribute("aria-label"), clip:getComputedStyle(button.querySelector("span")).clipPath,
        divider:getComputedStyle(button).borderLeftWidth,
        clipped:name.scrollWidth > name.clientWidth + 1,
        libraryRight:document.getElementById("library").getBoundingClientRect().right,
      };
    });
    note("project slot",group);
    near((group.right-group.button)*ratio,Math.max(1,Math.floor(ratio)));
    near((group.right-group.libraryRight)*ratio,0);
    assert.equal(group.clipped,false);
    assert.ok(group.nameRight <= group.buttonLeft && group.icon > 0);
    assert.equal(group.label,"폴더 변경");
    assert.notEqual(group.clip,"none");
    assert.equal(group.divider,"0px");
    const pane = await page.locator("#rg-inspect").evaluate(el => {
      const box = el.getBoundingClientRect();
      return {x:box.x + el.clientLeft, y:box.y + el.clientTop};
    });
    const issues = await page.locator("#issues").boundingBox();
    near((issues.y-pane.y)*ratio,0);
    near((issues.x-pane.x)*ratio,0);
    await page.locator("#issues").click();
    await page.locator("#review").evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
    const accent = await page.evaluate(() => {
      const css = selector => getComputedStyle(document.querySelector(selector));
      return {button:css("#issues").boxShadow, summary:css(".issue-brief").boxShadow,
        top:css("#review").borderTopWidth, first:css(".issue-brief").borderTopWidth};
    });
    note("violation accent",accent);
    for (const shadow of [accent.button,accent.summary]) {
      assert.match(shadow,/ 2px 0px 0px 0px inset$/);
      assert.ok(!shadow.includes("inset,"));
    }
    assert.equal(accent.top,"0px");
    assert.equal(accent.first,"0px");
    if (percent !== 50) await capture(page, "verification-"+percent);
    const menu = await page.locator("#review").boundingBox();
    note("verification bounds", pane,issues,menu);
    assert.ok(menu?.height > 0 && menu.y >= 40 && menu.y+menu.height <=
      await page.evaluate(() => innerHeight+1));
    await page.keyboard.press("Escape");
    await page.locator("#review").waitFor({state:"hidden"});
  }
  if (name==="reader") {
    assert.ok(await page.locator("#article-state").isVisible());
    const file = await page.locator("#article-state").evaluate(el => ({
      inFooter: !!el.closest("footer"), width:el.clientWidth,
      matches: el.title === el.textContent && !!el.title,
    }));
    assert.ok(file.matches && file.width > 12);
    assert.ok(file.inFooter);
    const edges = await page.locator("#article-nav").evaluate(nav => {
      const box = selector => nav.querySelector(selector).getBoundingClientRect();
      const left = nav.closest(".titlebar").getBoundingClientRect().left;
      const right = nav.getBoundingClientRect().right - parseFloat(getComputedStyle(nav).borderRightWidth);
      return {
        leading: box("#article-back").left - left,
        trailing: right - box("#article-forward").right,
        left: box("#article-back svg").left - left,
        right: right - box("#article-forward svg").right,
      };
    });
    assert.equal(edges.leading, 0);
    assert.equal(edges.trailing, 0);
    assert.ok(Math.abs(edges.left - edges.right) < 0.1, JSON.stringify(edges));
    assert.equal(data.tools.length,4); // Back, forward, favorite removal and edit.
    assert.equal(await page.locator("#document-title").getAttribute("title"),data.heading);
    assert.ok(data.titleWidth >= minTitle*ratio, "document title needs space to drag");
  }
  for (const i of [2,3]) {
    near(data.glyph[i],15*ratio);
  }
  data.buttons.forEach(([x,y,w,h], i) => {
    near(x, width - (3-i)*button*ratio);
    near(y,0);
    near(w,button*ratio);
    near(h,41*ratio);
  });
  assert.ok(data.hit);
  assert.deepEqual(data.labels, ["최소화","최대화","닫기"]);
  assert.equal(data.title, children(app.pid).find(w=>fmt(w.h)===fmt(h)).title);
  return {name, percent, scale, hits, ...data};
}

async function narrowReader(app,view) {
  const {page,h} = view;
  global.checkDesktop("narrow reader",h,app.pid);
  const [x,y,r,b] = bounds(h);
  const resize = w => move(h,null,x,y,w,b-y,0x14);
  try {
    assert.ok(resize(Math.round(dpi(h)/96*500)));
    await page.waitForFunction(()=>innerWidth <= 260);
    const data = await measure(app,view,200);
    assert.ok(data.buttons[0][2] < data.dpr*44);
    // SetWindowPos takes an outer size and can bypass the interactive minimum.
    // Account for the actual resize frame when targeting a precise client width.
    const [left,,right] = bounds(h);
    const frame = right-left-data.bar[2];
    assert.ok(resize(frame+Math.round(data.scale*420)));
    await page.waitForFunction(()=>Math.abs(innerWidth-210) <= 1);
    const minimum = await measure(app,view,200,20);
    assert.ok(Math.abs(minimum.bar[2]/minimum.scale-420) <= 1);
    await capture(page, "reader-minimum");
    assert.ok(resize(frame+Math.round(data.scale*384)));
    await page.waitForFunction(()=>Math.abs(innerWidth-192) <= 1);
    const smaller = await measure(app,view,200,20);
    assert.ok(Math.abs(smaller.bar[2]/smaller.scale-384) <= 1);
  } finally {
    assert.ok(resize(r-x));
  }
}

async function controls(app,{page, h, name}) {
  global.checkDesktop("caption controls",h,app.pid,{name});
  const bar = page.locator(".titlebar");
  const max = bar.locator("[data-action=toggle]");
  const state = async value => {
    await wait("native maximize " + value, () => !!maximized(h) === value);
    await bar.getByRole("button",{name:value?"복원":"최대화", exact:true}).waitFor();
  };
  await bar.locator("[data-action=close]").hover();
  assert.equal(await bar.locator("[data-action=close]").evaluate(b => getComputedStyle(b).backgroundColor),
    "rgb(196, 43, 28)");
  await max.press("Enter");
  await state(true);
  if (name==="main") {
    await page.locator("#rg-board").focus();
    await page.keyboard.press("Control+p");
    await page.locator("#command-palette[data-open]").waitFor();
  }
  // Deliver a double-click directly to this HWND, without touching global input.
  assert.ok(post(h, 0xa3, 2, 0)); // WM_NCLBUTTONDBLCLK, HTCAPTION
  await state(false);
  if (name==="main") {
    await page.waitForFunction(()=>!document.querySelector("#command-palette").hasAttribute("data-open")
      && document.activeElement.id==="rg-board",null,{timeout:3000});
  }
  await bar.locator("#folder, #document-title, #settings-title").dblclick();
  await state(true);
  await max.click();
  await state(false);
  const [x,y,r,b] = bounds(h);
  assert.ok(move(h,null,x+4,y+4,r-x-12,b-y-12,0x14)); // NOZORDER | NOACTIVATE
  await wait("move and resize", () => {
    const [l,t,right,bottom] = bounds(h);
    return l === x+4 && t === y+4 && right-l === r-x-12 && bottom-t === b-y-12;
  });
  await bar.getByRole("button",{name:"최소화"}).click();
  await wait("minimized",()=>iconic(h));
  assert.ok(post(h,0x112,0xf120,0)); // WM_SYSCOMMAND SC_RESTORE
  await wait("restored",()=>!iconic(h));
  return name;
}

// The input desktop stays untouched. Resolve the destination from the app
// thread's active HWND and WebView child before issuing a system command.
async function activeWindows(app, reader) {
  const other = await openReader(app);
  const handles = [app.handle, reader.win.h, other.win.h];
  const thread = user.func("uint32 __stdcall GetWindowThreadProcessId(void*,void*)");
  const gui = user.func("int __stdcall GetGUIThreadInfo(uint32,void*)");
  const ancestor = user.func("void* __stdcall GetAncestor(void*,uint32)");
  const getWindow = user.func("void* __stdcall GetWindow(void*,uint32)");
  const tid = thread(app.handle,null);
  assert.ok(tid);
  const observations = [];
  for (const h of handles) {
    global.checkDesktop("caption",h,app.pid);
    assert.equal(thread(h,null),tid);
    assert.equal(getWindow(h,4),null,"unexpected GW_OWNER");
    const page = [app.page,reader.page,other.page][handles.indexOf(h)];
    const target = page.locator(h===app.handle ? "#rg-board" : ".reading");
    await target.click({position:{x:8,y:8}});
    const info = Buffer.alloc(72); // GUITHREADINFO, Win64
    info.writeUInt32LE(info.length);
    const active = await wait("active root and focused WebView",()=>{
      assert.ok(gui(tid,info));
      const root = ffi.decode(info,8,"void*");
      const focus = ffi.decode(info,16,"void*");
      assert.ok(root && focus);
      assert.equal(fmt(root),fmt(h), "clicked HWND must be active");
      assert.equal(fmt(ancestor(focus,2)),fmt(root));
      return root;
    });
    const focus = ffi.decode(info,16,"void*");
    const command = code => {
      assert.ok(send(active,0x112,code,0,2,3000,Buffer.alloc(8)));
      note("system command",code,fmt(active),handles.map(w=>!!maximized(w)));
    };
    command(0xf030); // SC_MAXIMIZE
    await wait("active maximized "+fmt(active),()=>maximized(active));
    await page.locator('.titlebar [data-action=toggle][title="복원"]').waitFor();
    const states = handles.map(w=>!!maximized(w));
    assert.deepEqual(states,handles.map(w=>fmt(w)===fmt(h)));
    command(0xf120); // SC_RESTORE
    await page.locator('.titlebar [data-action=toggle][title="최대화"]').waitFor();
    await wait("restore active",()=>handles.every(w=>!maximized(w) && !iconic(w)));
    observations.push({active:fmt(active),focus:fmt(focus),states});
  }
  await closeReader(app,other);
  return observations;
}

single("F15.CAPTION",async (app,row) => {
  const main = app.page;
  const monitor=user.func("void* __stdcall MonitorFromWindow(void*,uint32)");
  const info=user.func("int __stdcall GetMonitorInfoW(void*,void*)");
  const m=Buffer.alloc(40),r=Buffer.alloc(16);
  m.writeUInt32LE(40);
  assert.ok(info(monitor(app.handle,2),m) && client(app.handle,r));
  const scale=dpi(app.handle)/96;
  const work=[m.readInt32LE(28)-m.readInt32LE(20),m.readInt32LE(32)-m.readInt32LE(24)];
  const initial=[r.readInt32LE(8),r.readInt32LE(12)];
  const expected=work.map((n,i)=>Math.round(Math.min([2880,1800][i],Math.floor(n/scale*.92))*scale));
  row.initialSize={work,initial,expected,scale};
  assert.ok(initial.every((v,i)=>Math.abs(v-expected[i])<=1),JSON.stringify(row.initialSize));
  // WIN.OPEN has its own copy of this example in the same disposable root.
  await selectFolder(app,fixture("발전 설비 예시"));
  await main.locator("[data-list=t]").click();
  await main.locator("[data-el=t].rg-active").waitFor();
  await main.locator("#rg-board").focus();
  await main.keyboard.press("Control+p");
  await main.locator("#command-palette[data-open]").waitFor();
  await main.locator("#folder").click();
  await main.waitForFunction(()=>!document.querySelector("#command-palette").hasAttribute("data-open")
    && document.activeElement.id==="rg-board",null,{timeout:3000});
  const reader = await openReader(app);
  assert.ok(reader.win.title.includes("Z3 Rulebook"));
  row.activation = await activeWindows(app,reader);
  // Q14 only exposes a removal button for an already-pinned document.
  // Verify both states, then exercise all four tools at every zoom and width.
  const tools = reader.page.locator(".titlebar header button:visible");
  const readerToolIds = () => tools.evaluateAll(buttons => buttons.map(button => button.id));
  await reader.page.waitForFunction(() =>
    document.querySelector("#position-state").textContent.includes("Ctrl+D"));
  const navigation = ["article-back", "article-forward"];
  const initialTools = await readerToolIds();
  assert.deepEqual(initialTools, [...navigation, "body-edit"]);
  await reader.page.keyboard.press("Control+d");
  await reader.page.locator('#article-star[aria-pressed="true"]:enabled').waitFor();
  const pinnedTools = await readerToolIds();
  assert.deepEqual(pinnedTools, [...navigation, "article-star", "body-edit"]);
  row.readerToolCounts = [initialTools.length, pinnedTools.length];
  // The common runner seeds this scenario at 200%.
  await wait("200% startup",()=>main.evaluate(()=>localStorage.getItem("rulegraph.preview.appZoom.v1")==="200"));
  const settings = await openSettings(app);
  const again = await openSettings(app);
  assert.equal(fmt(again.win.h),fmt(settings.win.h));
  assert.equal(children(app.pid).filter(w=>w.title.startsWith("설정 — ")).length,1);
  const views = [
    {name:"main",page:main,h:app.handle},
    {name:"reader",page:reader.page,h:reader.win.h},
    {name:"settings",page:settings.page,h:settings.win.h},
  ];
  row.measurements = [];
  for (const percent of [200,100,50]) {
    if (percent===100) await main.keyboard.press("Control+0");
    if (percent===50) for (let i=0;i<5;i++) await main.keyboard.press("Control+-");
    for (const view of views) {
      if (percent !== 200) await view.page.evaluate(() => {
        document.getElementById("rg-workbench").style.setProperty("--font","monospace");
        document.getElementById("rg-workbench").style.fontSize = "19px";
      });
      row.measurements.push(await measure(app,view,percent));
      if (percent===200) {
        await view.page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
        await view.page.evaluate(() => Promise.all(document.getAnimations()
          .filter(animation => animation instanceof CSSTransition)
          .map(animation => animation.finished.catch(() => {}))));
        await capture(view.page, view.name);
        const colors = () => view.page.locator(".titlebar").evaluate(el => {
          const active = el.classList.contains("active");
          const background = getComputedStyle(el).backgroundColor;
          const divider = getComputedStyle(el, "::after").backgroundColor;
          try {
            const frames = [false, true].map(focused => {
              el.classList.toggle("active", focused);
              return getComputedStyle(el, "::before").boxShadow;
            });
            return {background, divider, frames};
          } finally {
            el.classList.toggle("active", active);
          }
        });
        const dark = await colors();
        await view.page.emulateMedia({colorScheme:"light"});
        const light = await colors();
        note("frame",view.name,{dark,light});
        assert.equal(dark.background, "rgb(32, 35, 44)");
        assert.equal(light.background, "rgb(255, 255, 255)");
        assert.equal(dark.divider, "rgb(53, 59, 73)");
        assert.equal(light.divider, "rgb(227, 230, 237)");
        for (const {divider, frames} of [dark, light]) {
          assert.equal(frames[0], frames[1]);
          assert.ok(frames[0].includes(divider));
        }
      }
    }
    assert.ok(client(app.handle,r));
    assert.deepEqual([r.readInt32LE(8),r.readInt32LE(12)],initial,"Zoom must not resize an open window");
    if (percent===200) await narrowReader(app,views[1]);
    await main.locator("[data-camera=in]").evaluate(el=>el.click());
  }
  await main.keyboard.press("Control+0");
  await main.locator("#help").click();
  await main.locator("#help-sheet[open]").waitFor();
  await main.locator(".titlebar [data-action=toggle]").click();
  await wait("maximize over help",()=>maximized(app.handle));
  await main.locator(".titlebar [data-action=toggle]").click();
  await wait("restore over help",()=>!maximized(app.handle));
  await main.keyboard.press("Escape");
  await main.locator("#help-sheet").waitFor({state:"hidden"});
  row.controls = [];
  for (const view of views) row.controls.push(await controls(app,view));
  const folder = fixture("F15-switch-"+app.pid);
  await selectFolder(app,folder);
  const title = "설정 — " + path.basename(folder);
  await wait("settings relabeled", async () =>
    children(app.pid).some(w=>fmt(w.h)===fmt(settings.win.h) && w.title.startsWith(title)) &&
    (await settings.page.locator(".titlebar #settings-title").textContent()) === title);
  for (const {page,h} of views.slice(1)) {
    global.checkDesktop("caption close",h,app.pid);
    await Promise.all([page.waitForEvent("close"),page.locator(".titlebar [data-action=close]").click()]);
    await wait("closed HWND",()=>!children(app.pid).some(w=>fmt(w.h)===fmt(h)));
  }
});

async function capture(page, name) {
  const session = await page.context().newCDPSession(page);
  try {
    const shot = await session.send("Page.captureScreenshot", {format:"png"});
    fs.writeFileSync(path.join(global.runFolder,name+".png"), Buffer.from(shot.data,"base64"));
  } finally {
    await session.detach();
  }
}
