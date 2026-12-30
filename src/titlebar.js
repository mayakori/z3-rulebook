// Report the rendered row, not an assumed monitor or WebView scale. Only
// client-relative horizontal ranges are needed for this single line.
function trackLayout(bar, toolbar) {
  const controls = [...bar.querySelectorAll(":scope > [data-action]")].reverse();
  const toolButtons = [...toolbar.querySelectorAll("button")];
  let previous, revision = 0;
  function measure() {
    const bounds = bar.getBoundingClientRect();
    if (!bounds.height) return;
    const scale = window.devicePixelRatio;
    const px = n => Math.round(n * scale);
    const tools = [];
    for (const button of toolButtons) {
      const rect = button.getBoundingClientRect();
      if (rect.width && rect.top < bounds.bottom && rect.bottom > bounds.top)
        tools.push([px(rect.left - bounds.left), px(rect.right - bounds.left)]);
    }
    const layout = {
      height: px(bounds.height),
      buttons: controls.map(b => px(bounds.right - b.getBoundingClientRect().left)),
      tools,
    };
    const key = JSON.stringify(layout);
    if (previous === key) return;
    previous = key;
    const current = ++revision;
    delete bar.dataset.hitScale;
    window.__TAURI__.core.invoke("caption_layout", {layout}).then(() => {
      if (current === revision) bar.dataset.hitScale = String(scale);
    }).catch(() => {
      if (current === revision) previous = undefined;
    });
  }
  const observer = new ResizeObserver(measure);
  for (const el of [bar, toolbar, ...toolbar.children, ...toolButtons, ...controls, bar.querySelector(".caption-name")])
    observer.observe(el);
  const changes = new MutationObserver(measure);
  changes.observe(toolbar, {subtree:true, childList:true, attributes:true, attributeFilter:["hidden"]});
  // A monitor change can alter the pixel ratio without resizing any CSS box.
  let resolution;
  function watchResolution() {
    resolution = window.matchMedia?.("(resolution: " + window.devicePixelRatio + "dppx)");
    resolution?.addEventListener("change", watchResolution, {once:true});
    measure();
  }
  window.addEventListener("resize", measure);
  window.addEventListener("app-zoom", measure);
  watchResolution();
  return () => {
    resolution?.removeEventListener("change", watchResolution);
    observer.disconnect();
    changes.disconnect();
    window.removeEventListener("resize", measure);
    window.removeEventListener("app-zoom", measure);
  };
}

export function installTitlebar(icon) {
  if (!window.__RULEGRAPH_CAPTION__) return;
  const html = document.documentElement;
  const toolbar = document.querySelector(".rg-window > header, #settings-sheet > header");
  const bar = document.createElement("div");
  bar.className = "titlebar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "창 제목 표시줄");
  const button = (action, name, glyph) =>
    '<button type="button" data-action="' + action + '" aria-label="' + name +
    '" title="' + name + '">' + icon(glyph) + "</button>";
  bar.innerHTML = '<img src="icon.png" alt="" draggable="false"><span class="caption-name"></span>' +
    button("minimize", "최소화", "minimal") + button("toggle", "최대화", "maximum") +
    button("close", "닫기", "close");
  const title = bar.querySelector("span");
  const toggle = bar.querySelector("[data-action=toggle]");
  document.title = window.__RULEGRAPH_DEV_TITLE__ || window.__RULEGRAPH_CAPTION__;
  // The workspace tab describes the selected folder, while the caption
  // and taskbar keep the original application or development task name.
  const syncTitle = () => { title.title = title.textContent = document.title; };
  syncTitle();
  let observer;
  if (window.__RULEGRAPH_SETTINGS__) {
    observer = new MutationObserver(syncTitle);
    observer.observe(document.querySelector("title"), { childList:true, subtree:true, characterData:true });
  }
  toolbar.replaceWith(bar);
  title.after(toolbar);
  html.classList.add("rg-framed");
  const stopLayout = trackLayout(bar, toolbar);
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
  const ignoreControl = event => event.target.closest("button, input, a, select, textarea, [role=tablist], .rg-menu, .rg-reading-info");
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
    const control = event.target.closest("button[data-action]");
    if (control) void invoke(control.dataset.action).then(update);
  };
  toggle.onpointerenter = () => invoke("snap");
  toggle.onpointerleave = () => invoke("leave");
  const events = ["resize", "focus", "blur"];
  for (const type of events) window.addEventListener(type, syncState);
  syncState();
  window.addEventListener("pagehide", () => {
    observer?.disconnect();
    stopLayout();
    for (const type of events) window.removeEventListener(type, syncState);
  }, { once:true });
}
