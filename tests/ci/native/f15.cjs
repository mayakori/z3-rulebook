"use strict";
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { single, example, openReader } = require("./windows.cjs");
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

function native(h, percent, tools) {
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
  const xs = [px(18), ...[2.5,1.5,0.5].map(n => width - px(button*n))];
  const hits = xs.map(x => hit(x, px(20)));
  assert.deepEqual(hits,[2,8,9,20]); // HTCAPTION, HTMINBUTTON, HTMAXBUTTON, HTCLOSE
  assert.deepEqual(xs.map(x => hit(x, px(41)-1)), hits);
  assert.deepEqual(xs.map(x => hit(x, px(41))), [1,1,1,1]);
  for (const x of tools) assert.equal(hit(Math.round(x), px(20)), 1);
  assert.equal(hit(width - px(2*button), px(20)), 9);
  assert.equal(hit(width - px(button) - 1, px(20)), 9);
  assert.equal(hit(width / 2 | 0, 0), 12); // HTTOP
  assert.equal(hit(x - left + 1, 100), 10); // HTLEFT
  return { scale, width, hits, button };
}

async function measure(app, view, percent) {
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
    const buttons = [...el.querySelectorAll("[data-action]")], icon = el.querySelector("img");
    const toolbar = el.querySelector("header");
    const content = document.querySelector("#work, .paper, #shortcut-panel");
    const tools = [...toolbar.querySelectorAll("button")].filter(b=>b.offsetWidth).map(b => {
      const [x,y,w,h] = box(b);
      if (y < 0 || y+h > box(el)[3]+1 || x+w > box(buttons[0])[0]+1)
        throw Error("toolbar overlaps caption controls " +
          JSON.stringify({id:b.id,tool:box(b),bar:box(el),minimize:box(buttons[0])}));
      return x+w/2;
    });
    return {
      bar: box(el), icon: box(icon), title: el.querySelector("span").textContent,
      contentTop: box(content)[1], toolbar:box(toolbar), tools,
      titleX: box(el.querySelector("span"))[0], loaded: icon.naturalWidth > 0,
      buttons:buttons.map(box), glyph:box(buttons[1].querySelector("svg")),
      labels:buttons.map(b => b.getAttribute("aria-label")), dpr:devicePixelRatio,
      hit: buttons.every(b => {
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button") === b;
      }),
    };
  });
  const {width, hits, button} = native(h,percent,data.tools);
  note("caption", name, percent, data);
  const ratio = scale * percent/100;
  const near = (a,b) => assert.ok(Math.abs(a - b) <= 1, name + " " + a + " vs " + b);
  near(data.bar[1],0);
  near(data.bar[2],width);
  near(data.bar[3],41*ratio);
  near(data.contentTop,41*ratio);
  near(data.toolbar[1],0);
  near(data.toolbar[3],41*ratio);
  near(data.titleX,34*ratio);
  near(data.icon[0],10*ratio);
  near(data.icon[1]+data.icon[3]/2,20.5*ratio);
  near(data.glyph[1]+data.glyph[3]/2,20.5*ratio);
  if (name==="main") {
    assert.equal(data.tools.length,2);
    const pane = await page.locator("#rg-inspect").evaluate(el => {
      const box = el.getBoundingClientRect();
      return {x:box.x + el.clientLeft, y:box.y + el.clientTop};
    });
    const issues = await page.locator("#issues").boundingBox();
    near((issues.y-pane.y)*ratio,0);
    near((issues.x-pane.x)*ratio,0);
    await page.locator("#issues").click();
    await page.locator("#review").evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
    const menu = await page.locator("#review").boundingBox();
    note("verification bounds", pane,issues,menu);
    assert.ok(menu?.height > 0 && menu.y >= 40 && menu.y+menu.height <=
      await page.evaluate(() => innerHeight+1));
    await page.keyboard.press("Escape");
    await page.locator("#review").waitFor({state:"hidden"});
  }
  if (name==="reader") assert.ok(await page.locator("#article-state").isVisible());
  for (const i of [2,3]) {
    near(data.icon[i],16*ratio);
    near(data.glyph[i],15*ratio);
  }
  data.buttons.forEach(([x,y,w,h], i) => {
    near(x, width - (3-i)*button*ratio);
    near(y,0);
    near(w,button*ratio);
    near(h,41*ratio);
  });
  assert.ok(data.loaded && data.hit);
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
  // Deliver a double-click directly to this HWND, without touching global input.
  assert.ok(post(h, 0xa3, 2, 0)); // WM_NCLBUTTONDBLCLK, HTCAPTION
  await state(false);
  await bar.locator(".caption-name").dblclick();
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

single("F15.CAPTION",async (app,row) => {
  const main = app.page;
  await example(app,"제목");
  const reader = await openReader(app);
  for (let i=0;i<10;i++) await main.keyboard.press("Control+=");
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
        const session = await view.page.context().newCDPSession(view.page);
        try {
          const shot = await session.send("Page.captureScreenshot", {format:"png"});
          fs.writeFileSync(path.join(global.runFolder,view.name+".png"), Buffer.from(shot.data,"base64"));
        } finally {
          await session.detach();
        }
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
    (await settings.page.locator(".titlebar .caption-name").textContent()).startsWith(title));
  for (const {page,h} of views.slice(1)) {
    global.checkDesktop("caption close",h,app.pid);
    await Promise.all([page.waitForEvent("close"),page.locator(".titlebar [data-action=close]").click()]);
    await wait("closed HWND",()=>!children(app.pid).some(w=>fmt(w.h)===fmt(h)));
  }
});
