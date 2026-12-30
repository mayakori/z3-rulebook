// Tauri creates only local top-level WebViews. Each control can affect only
// the invoking WebViewWindow. No labels, URLs or screen coordinates cross IPC.
export function installTitlebar(icon) {
  if (!window.__RULEGRAPH_CAPTION__) return;
  const html = document.documentElement;
  const bar = document.createElement("header");
  bar.className = "titlebar";
  bar.setAttribute("aria-label", "창 제목 표시줄");
  const button = (action, name, glyph) =>
    '<button type="button" data-action="' + action + '" aria-label="' + name +
    '" title="' + name + '">' + icon(glyph) + "</button>";
  bar.innerHTML = '<img src="icon.png" alt="" draggable="false"><span></span>' +
    button("minimize", "최소화", "minimal") + button("toggle", "최대화", "maximum") +
    button("close", "닫기", "close");
  const title = bar.querySelector("span");
  const toggle = bar.querySelector("[data-action=toggle]");
  document.title = window.__RULEGRAPH_DEV_TITLE__ || window.__RULEGRAPH_CAPTION__;
  // The workspace tab describes the selected folder, while the caption
  // and taskbar keep the original application or development task name.
  const syncTitle = () => {
    title.textContent = window.__RULEGRAPH_SETTINGS__ ? document.title :
      window.__RULEGRAPH_DEV_TITLE__ || window.__RULEGRAPH_CAPTION__;
  };
  const observer = new MutationObserver(syncTitle);
  if (window.__RULEGRAPH_SETTINGS__)
    observer.observe(document.querySelector("title"), { childList:true, subtree:true, characterData:true });
  syncTitle();
  document.body.prepend(bar);
  html.classList.add("rg-framed");
  const invoke = action => window.__TAURI__.core.invoke("caption_action", { action });
  function update(maximized) {
    if (typeof maximized !== "boolean") return;
    const name = maximized ? "복원" : "최대화";
    if (toggle.title === name) return;
    toggle.title = name;
    toggle.setAttribute("aria-label", name);
    toggle.innerHTML = icon(maximized ? "stacked" : "maximum");
  }
  function syncState() {
    bar.classList.toggle("active", document.hasFocus());
    void invoke("state").then(update);
  }
  const ignoreControl = event => event.target.closest("button");
  bar.onmousedown = event => {
    if (event.button !== 0 || ignoreControl(event)) return;
    event.preventDefault();
    void invoke(event.detail === 2 ? "toggle" : "drag").then(update);
  };
  bar.oncontextmenu = event => {
    event.preventDefault();
    if (!ignoreControl(event)) void invoke("menu");
  };
  bar.onclick = event => {
    const control = event.target.closest("button");
    if (control) void invoke(control.dataset.action).then(update);
  };
  toggle.onpointerenter = () => invoke("snap");
  toggle.onpointerleave = () => invoke("leave");
  const events = ["resize", "focus", "blur"];
  for (const type of events) window.addEventListener(type, syncState);
  syncState();
  window.addEventListener("pagehide", () => {
    observer.disconnect();
    for (const type of events) window.removeEventListener(type, syncState);
  }, { once:true });
}
