// F16 keeps appearance in memory, independent of source text and editor state.
const appearance = (() => {
  const workbench = $("#rg-workbench");
  const sheet = $("#settings-sheet"), opener = $("#open-settings");
  const themeChoice = $("#document-theme"), highlightChoice = $("#default-highlight");
  const modeButtons = $$("[data-theme]",sheet);
  const defaults = {mode:"system",documentTheme:"rulegraph",palette:"indigo",highlight:"theme"};
  const palettes = {indigo:"인디고 · 민트",teal:"청록 · 살구",violet:"보라 · 레몬"};
  const colors = ["빨강","주황","노랑","초록","파랑","보라","민트","살구","레몬"];
  const fileInput = $("#theme-file"), feedback = $("#theme-message");
  const system = matchMedia("(prefers-color-scheme: dark)");
  let settings = {...defaults}, activeSheet, focusBefore;
  for (const [key,theme] of documentThemes) themeChoice.add(new Option(theme.name,key));
  for (const group of $$(".palette-options")) {
    for (const [key,name] of Object.entries(palettes)) {
      const button = document.createElement("button");
      button.dataset.palette = key;
      button.textContent = name;
      if (key === defaults.palette) button.title = name+" (기본값)";
      button.onclick = () => selectPalette(key);
      group.append(button);
    }
  }
  highlightChoice.add(new Option("테마 기본색","theme"));
  colors.forEach((name,i) => highlightChoice.add(new Option(name,String(i))));
  for (const button of modeButtons) {
    const mode = button.dataset.theme;
    const swatch = $(".swatch",button);
    for (const side of mode === "system" ? ["light","dark"] : [mode]) {
      const tile = document.createElement("span");
      tile.style.colorScheme = side;
      swatch.append(tile);
    }
    swatch.insertAdjacentHTML("beforeend",ic("check"));
    button.onclick = () => apply({mode});
  }
  function darkMode() {
    return settings.mode === "system" ? system.matches : settings.mode === "dark";
  }
  function sync() {
    const dark = darkMode();
    const local = settings.documentTheme === "rulegraph";
    for (const surface of $$(".document-theme,.theme-sample")) {
      if (surface.matches(".document-theme")) {
        surface.classList.toggle("theme-dark",dark);
        surface.classList.toggle("theme-light",!dark);
      }
      surface.classList.add("obsidian-theme");
      if (local) surface.dataset.palette = settings.palette;
      else delete surface.dataset.palette;
    }
    $("#palette-settings").hidden = !local;
    for (const b of $$(".palette-options button")) {
      b.setAttribute("aria-pressed",String(local && settings.palette===b.dataset.palette));
    }
    $("#compare-topaz").setAttribute("aria-pressed",String(settings.documentTheme==="blue-topaz"));
    $("#compare-mode").textContent = dark ? "라이트 보기" : "다크 보기";
  }
  function selectPalette(palette = settings.palette) {
    feedback.hidden = true;
    apply({documentTheme:"rulegraph",palette,highlight:"theme"});
  }
  function apply(update) {
    // Keep the visible Markdown line in place if the new font changes line wrapping.
    const positions = $$(".reading").map(pane=>{
      const top=pane.getBoundingClientRect().top;
      const row=$$("[data-k]",pane).findLast(n=>n.getBoundingClientRect().top<=top);
      return {pane,row,y:row?.getBoundingClientRect().top};
    });
    settings = {...settings,...update};
    const theme = documentThemes.get(settings.documentTheme) || documentThemes.get(defaults.documentTheme);
    document.documentElement.style.colorScheme = settings.mode === "system" ? "light dark" : settings.mode;
    if (activeSheet !== theme.sheet) {
      const others = document.adoptedStyleSheets.filter(item=>item !== activeSheet);
      activeSheet = theme.sheet;
      document.adoptedStyleSheets = activeSheet ? [...others,activeSheet] : others;
    }
    sync();
    const num = settings.highlight;
    workbench.toggleAttribute("data-highlight-override",num !== "theme");
    if (num === "theme") workbench.style.removeProperty("--doc-highlight-override");
    else workbench.style.setProperty("--doc-highlight-override",`var(--marker-${num})`);
    themeChoice.value = settings.documentTheme;
    highlightChoice.value = num;
    for (const b of modeButtons) b.setAttribute("aria-pressed",String(b.dataset.theme === settings.mode));
    const themeColors = settings.documentTheme === "rulegraph" ? palettes[settings.palette] : "테마 기본색";
    $("#theme-status").textContent = `${theme.name} · ${num === "theme" ? themeColors : colors[num]} · 목업에만 적용`;
    for (const {pane,row,y} of positions) {
      paneWidth.documentSize(pane.closest(".reader"));
      if (row) pane.scrollTop += row.getBoundingClientRect().top-y;
      const editor = editors.get($(".md",pane));
      editor?.requestMeasure();
    }
    if (positions.length) requestAnimationFrame(paint);
  }
  async function importFile() {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = "";
    feedback.hidden = false;
    feedback.textContent = "테마를 불러오는 중…";
    $("#import-theme").disabled = true;
    try {
      if (!/\.css$/i.test(file.name)) throw Error();
      const css = await file.text();
      const imported = obsidianSheet(css);
      const id = "file-"+documentThemes.size;
      const base = file.name.replace(/\.css$/i,"");
      const title = css.match(/\/\*\s*@settings\s+name:[ \t]*([^\r\n*]{1,80})/i)?.[1].trim();
      const name = /^theme$/i.test(base) ? (title || "theme.css") : base;
      let label = name, i = 1;
      const names = [...documentThemes.values()].map(t=>t.name);
      while (names.includes(label)) label = name+" ("+(++i)+")";
      documentThemes.set(id,{name:label,sheet:imported});
      themeChoice.add(new Option(label,id));
      apply({documentTheme:id});
      feedback.textContent = file.name+" · 새로고침 전까지 사용합니다.";
      feedback.classList.remove("warn");
    } catch {
      feedback.textContent = "적용할 스타일을 찾지 못했습니다. 테마 CSS 파일을 확인하세요.";
      feedback.classList.add("warn");
    } finally {
      $("#import-theme").disabled = false;
    }
  }
  function open() {
    if (!sheet.open) {
      focusBefore = document.activeElement;
      sheet.show();
      opener.setAttribute("aria-expanded","true");
    }
    themeChoice.focus({preventScroll:true});
  }
  function reset() { feedback.hidden=true; apply(defaults); }
  function flip() { apply({mode:darkMode() ? "light" : "dark"}); }
  function selectTopaz() {
    feedback.hidden = true;
    apply({documentTheme:"blue-topaz",highlight:"theme"});
  }
  $("#compare-mode").onclick = flip;
  $("#compare-topaz").onclick = selectTopaz;
  system.addEventListener("change",()=>{ if (settings.mode === "system") apply({}); });
  $("#import-theme").onclick = ()=>fileInput.click();
  fileInput.onchange = importFile;
  opener.onclick = open;
  $("#close-settings").onclick = () => sheet.close();
  sheet.onclose = () => {
    opener.setAttribute("aria-expanded","false");
    (focusBefore?.isConnected ? focusBefore : opener).focus({preventScroll:true});
  };
  themeChoice.onchange = () => { feedback.hidden=true; apply({documentTheme:themeChoice.value}); };
  highlightChoice.onchange = () => apply({highlight:highlightChoice.value});
  $("#restore-appearance").onclick = reset;
  sheet.addEventListener("click",ev=>ev.stopPropagation());
  window.addEventListener("keydown",ev=>{
    if (ev.isComposing || ev.defaultPrevented) return;
    if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey && ev.code === "Comma") {
      ev.preventDefault();
      open();
    } else if (ev.key === "Escape" && sheet.open && sheet.contains(ev.target)) {
      ev.preventDefault();
      sheet.close();
    }
  },true);
  reset();
  return {reset,flip,open,sync,selectPalette,selectTopaz};
})();
