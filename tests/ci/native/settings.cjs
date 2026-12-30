"use strict";
const { children, wait, fmt } = require("./native.cjs");

// Only a WebView and HWND owned by this isolated development instance qualify.
module.exports = async function openSettings(s, fromKeyboard) {
  if (fromKeyboard) await fromKeyboard.keyboard.press("Control+,");
  else await s.page.locator("#settings").click();
  const win = await wait("settings HWND", () => children(s.pid).find(
    w => w.visible && w.title.startsWith("설정 — ") && (!s.tag || w.title.includes(s.tag)),
  ), 10000);
  global.checkDesktop("settings", win.h, s.pid, { hwnd:fmt(win.h) });
  const page = await wait("settings WebView", async () => {
    for (const p of s.browser.contexts().flatMap(ctx => ctx.pages())) {
      if (p !== s.page && !p.isClosed() && await p.evaluate(() =>
        window.__TAURI__?.window.getCurrentWindow().label === "settings",
      ).catch(() => false)) return p;
    }
  }, 10000);
  page.setDefaultTimeout(4000);
  await page.locator("#settings-sheet[open]").waitFor();
  await page.locator("#settings-sheet [data-command]").first().waitFor({state:"attached"});
  return { page, win };
};
