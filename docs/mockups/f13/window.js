(() => {
  "use strict";
  const { $, $$, ic, shortcuts, editor } = F13;
  const { commands } = shortcuts;
  const frame = $("#settings-window"), sheet = $("#settings-sheet"), launcher = $("#settings");
  const tabs = $$("[role=tab]"), size = $("#size");
  const zoom = $("#zoom"), stepper = $("#zoom-controls .stepper"), zoomControls = $("#zoom-controls");
  const snapDistance = $("#snap-distance");
  let zoomDraft; // undefined = unchanged, null = incomplete or invalid
  const defaults = { theme: "system", font: "Noto Sans KR", size: 14, zoom: 100, snapDistance: 12 };
  const snapshot = { appearance: { ...defaults }, keys: [] };
  const families = $$("[data-font]");
  const label = (font) => families.find(b => b.dataset.font === font).textContent;
  const stack = (font) => '"' + font + '", "Noto Sans KR", sans-serif';
  const tell = (text) => { $("#event").textContent = text; };
  const pressed = (button, value) => button.setAttribute("aria-pressed", String(value));
  let appearance = { ...defaults }, graphZoom = 1.15, folder = true, failOnce = false;
  let tab = tabs[0], reopen = "last", lastControl, origin, created = 0;
  let dragging = false, canceledDrag = false, appearanceTimer, pendingKeys;
  let appearanceNotice = "";
  const failed = new Set();

  // Store only the last successful mock responses. No WebView, IPC, file or browser storage.
  function report() {
    const here = document.activeElement;
    const captured = $('[data-capturing="true"]');
    const windowName = here.closest("#settings-window") ? "설정" :
      here.closest("#main-window") ? "메인" : here.closest("#detail-window") ? "상세" : "목업";
    $("#windows").textContent = "설정 창 " + Number(sheet.open) + "개 · 생성 " + created + "회";
    $("#focus").textContent = "포커스 " + windowName + (here === launcher ? " 설정 버튼" : "");
    $("#input-state").classList.toggle("active", !!captured);
    $("#input-state").textContent = captured ? "키 캡처 중 · 명령 중지" : "키 캡처 꺼짐";
    const a = snapshot.appearance;
    const theme = $('[data-theme="' + a.theme + '"]').textContent;
    $("#saved").textContent = folder
      ? "저장본 " + [theme, label(a.font), a.size + "px", a.zoom + "%", "스냅 " + a.snapDistance + "px", "단축키 변경 " + snapshot.keys.length + "건"].join(" · ")
      : "저장 대상 없음";
    $("#failure").hidden = !failed.size;
    $("#failure span").textContent = [...failed].join("·") + " 저장 안 됨";
    $("#appearance-retry").hidden = !failed.has("외형");
  }
  function setFail(value) {
    failOnce = value;
    pressed($("#fail"), value);
  }
  function write(part, value) {
    if (!folder || failed.has(part)) return false;
    if (failOnce) {
      setFail(false);
      failed.add(part);
      tell(part + " 저장 실패 · 현재 값 유지");
    } else {
      snapshot[part === "외형" ? "appearance" : "keys"] = structuredClone(value);
    }
    report();
    return !failed.has(part);
  }
  const writer = {
    edit(key, value) { pendingKeys = value; },
    retry() { failed.delete("단축키"); },
    flush() {
      if (pendingKeys && write("단축키", pendingKeys)) pendingKeys = undefined;
      return !failed.has("단축키");
    },
  };
  function showAppearanceStatus(message = appearanceNotice) {
    appearanceNotice = message;
    $("#appearance-status").textContent = failed.has("외형") || zoomDraft === undefined ? message
      : zoomDraft === null ? "배율을 확인하세요" : "배율 적용 대기";
  }
  function saveAppearance() {
    clearTimeout(appearanceTimer);
    appearanceTimer = undefined;
    showAppearanceStatus(write("외형", appearance) ? "저장됨" : "저장하지 못했습니다.");
  }
  function flush() {
    if (appearanceTimer !== undefined) saveAppearance();
    editor.flush();
  }
  function retryAppearance() {
    failed.delete("외형");
    saveAppearance();
    tell("외형 저장 재시도");
  }
  $("#appearance-retry").onclick = retryAppearance;
  $("#retry").onclick = () => {
    if (failed.has("외형")) retryAppearance();
    if (failed.has("단축키")) editor.retry();
    launcher.focus();
  };
  $("#fail").onclick = () => {
    setFail(!failOnce);
    tell(failOnce ? "다음에 변경한 항목의 저장이 한 번 실패합니다." : "실패 시험 해제");
  };
  $("#restart").onclick = () => location.reload();

  // Keep the specimen local until the pointer is released. All three clients
  // share the applied state, including a detail window opened after an edit.
  for (const b of $$("[data-theme]")) {
    for (const mode of b.dataset.theme === "system" ? ["light", "dark"] : [b.dataset.theme]) {
      const tile = document.createElement("span");
      tile.style.colorScheme = mode;
      b.firstElementChild.append(tile);
    }
    b.firstElementChild.insertAdjacentHTML("beforeend", ic("check"));
    b.onclick = () => change("theme", b.dataset.theme);
  }
  for (const b of families) {
    b.style.fontFamily = stack(b.dataset.font);
    b.onclick = () => change("font", b.dataset.font);
  }
  function preview(n, pending = false) {
    size.value = n;
    $("#length").textContent = n + "px";
    $(".sample span").style.fontSize = n + "px";
    $("#drag").textContent = pending ? "놓으면 " + snap(n) + "px로 적용합니다." : "";
  }
  function paint() {
    for (const w of $$(".frame")) {
      w.style.colorScheme = appearance.theme === "system" ? "light dark" : appearance.theme;
      w.style.setProperty("--family", stack(appearance.font));
      w.style.setProperty("--size", appearance.size + "px");
      w.style.setProperty("--app-zoom", appearance.zoom / 100);
    }
    // Inherit the app's settings text size until the user overrides it.
    $("#shortcut-list").style.fontSize = appearance.size === defaults.size ? "" : "var(--size)";
    for (const b of $$("[data-theme]")) pressed(b, b.dataset.theme === appearance.theme);
    for (const b of families) pressed(b, b.dataset.font === appearance.font);
    if (!dragging) preview(appearance.size);
    $("#size-reset").disabled = appearance.size === defaults.size;
    if (zoomDraft === undefined) displayZoom(appearance.zoom);
    if (document.activeElement !== snapDistance) displaySnapDistance(appearance.snapDistance);
    showScale();
  }
  function showScale() {
    const { size, zoom } = appearance;
    $("#main-window .applied").textContent = "앱 " + zoom + "% · 노드 뷰 " + Math.round(graphZoom * 100) + "%";
    $("#detail-window .applied").textContent = "본문 " + size + "px × " + zoom + "% ≈ " + (size * zoom / 100) + "px";
  }
  function change(field, value) {
    const changed = appearance[field] !== value;
    appearance[field] = value;
    paint();
    if (!changed) return;
    tell(field === "zoom"
      ? "앱 " + value + "% · 노드 뷰 " + $(".rg-ratio").textContent
      : "현재 세션에 적용했습니다.");
    if (!folder) return;
    clearTimeout(appearanceTimer);
    if (failed.has("외형")) return;
    showAppearanceStatus("저장 중…");
    appearanceTimer = setTimeout(saveAppearance, 300);
  }
  const snap = n => Math.max(8, Math.min(36, Math.floor(n / 2) * 2));
  function cancelPreview() {
    if (!dragging) return;
    dragging = false;
    // A native range can still send input until the physical pointer is up.
    canceledDrag = true;
    preview(appearance.size);
  }
  function stopInput() {
    editor.stopInput();
    cancelPreview();
    finishZoom();
  }
  size.onpointerdown = (ev) => {
    if (ev.button === 0) {
      canceledDrag = false;
      dragging = true;
      size.setPointerCapture(ev.pointerId);
    }
  };
  size.oninput = () => {
    if (canceledDrag) preview(appearance.size);
    else if (dragging) preview(size.valueAsNumber, true);
    else change("size", snap(size.valueAsNumber));
  };
  size.onpointerup = () => {
    canceledDrag = false;
    if (!dragging) return;
    dragging = false;
    change("size", snap(size.valueAsNumber));
  };
  size.onpointercancel = size.onlostpointercapture = () => {
    cancelPreview();
    canceledDrag = false;
  };
  size.onkeydown = (ev) => {
    if (ev.isComposing || dragging) return;
    canceledDrag = false;
    const by = { ArrowRight: 2, ArrowUp: 2, ArrowLeft: -2, ArrowDown: -2 };
    if (!Object.hasOwn(by, ev.key)) return;
    ev.preventDefault();
    change("size", snap(appearance.size + by[ev.key]));
  };
  size.onwheel = (ev) => {
    if (!ev.deltaY || dragging) return;
    ev.preventDefault();
    change("size", snap(appearance.size - 2 * Math.sign(ev.deltaY)));
  };
  $("#size-reset").onclick = () => {
    change("size", defaults.size);
    size.focus();
  };
  window.addEventListener("blur", cancelPreview);

  // Q22 uses physical pixels. Never multiply by the app or graph zoom.
  function readSnapDistance() {
    const text = snapDistance.value.trim();
    return /^\d{1,3}$/.test(text) && +text >= 1 && +text <= 100 ? +text : null;
  }
  function displaySnapDistance(n) {
    snapDistance.value = n;
    snapDistance.setAttribute("aria-invalid", "false");
    snapDistance.setAttribute("aria-valuenow", n);
    snapDistance.setAttribute("aria-valuetext", n + "px");
    $("#snap-minus").disabled = n === 1;
    $("#snap-plus").disabled = n === 100;
    $("#snap-reset").disabled = n === defaults.snapDistance;
    $("#snap-help").textContent = "창을 옮길 때 " + n + "px 이내면 붙고 " +
      Math.max(33, n) + "px를 넘으면 떨어집니다. 물리 픽셀 기준입니다.";
  }
  function setSnapDistance(n) {
    const value = Math.min(100, Math.max(1, n));
    displaySnapDistance(value);
    if (value !== appearance.snapDistance) change("snapDistance", value);
  }
  function stepDistance(delta) {
    setSnapDistance((readSnapDistance() ?? appearance.snapDistance) + delta);
  }
  snapDistance.onfocus = snapDistance.onclick = () => snapDistance.select();
  snapDistance.oninput = () => {
    const invalid = readSnapDistance() === null;
    snapDistance.setAttribute("aria-invalid", String(invalid));
    $("#snap-help").textContent = invalid ? "1~100 사이의 정수를 입력하세요." : "Enter를 누르거나 입력칸을 벗어나면 적용합니다.";
  };
  snapDistance.onblur = () => setSnapDistance(readSnapDistance() ?? appearance.snapDistance);
  snapDistance.onkeydown = ev => {
    if (ev.isComposing) return;
    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") stepDistance(ev.key === "ArrowUp" ? 1 : -1);
    else if (ev.key === "Home") setSnapDistance(1);
    else if (ev.key === "End") setSnapDistance(100);
    else if (ev.key === "Escape") displaySnapDistance(appearance.snapDistance);
    else if (ev.key === "Enter") setSnapDistance(readSnapDistance() ?? appearance.snapDistance);
    else return;
    ev.preventDefault();
    snapDistance.select();
  };
  $("#snap-minus").onclick = () => stepDistance(-1);
  $("#snap-plus").onclick = () => stepDistance(1);
  $("#snap-reset").onclick = () => setSnapDistance(defaults.snapDistance);
  $("#snap .stepper").addEventListener("wheel", ev => {
    if (!ev.deltaY) return;
    ev.preventDefault();
    stepDistance(-Math.sign(ev.deltaY));
  }, { passive: false });

  // The field owns the draft. Only committed zoom reaches the three views
  // and the appearance writer, even if another setting changes while typing.
  function readZoom() {
    const text = zoom.value.trim().replace(/%$/, "");
    const n = Number(text);
    return /^\d{2,3}$/.test(text) && n >= 50 && n <= 200 && n % 10 === 0 ? n : null;
  }
  function displayZoom(value) {
    showAppearanceStatus();
    const n = value ?? appearance.zoom;
    const pending = n !== appearance.zoom;
    if (value !== null && zoom.value !== String(n)) zoom.value = n;
    zoom.setAttribute("aria-invalid", String(value === null));
    zoom.setAttribute("aria-valuenow", n);
    zoom.setAttribute("aria-valuetext", n + "%" + (pending ? " 적용 대기" : ""));
    stepper.classList.toggle("pending", pending);
    for (const [id, disabled] of [["#zoom-reset", n === 100 && value !== null], ["#minus", n === 50], ["#plus", n === 200]]) {
      const button = $(id);
      // Disabling a focused button would otherwise end the edit at a limit.
      if (disabled && button === document.activeElement) zoom.focus({ preventScroll: true });
      button.disabled = disabled;
    }
  }
  function commitZoom(value) {
    zoomDraft = undefined;
    const anchor = zoomControls.matches(":hover, :focus-within") && !frame.hidden && !$("#appearance-panel").hidden;
    const top = stepper.getBoundingClientRect().top;
    change("zoom", value);
    if (anchor) $(".scroll").scrollTop += (stepper.getBoundingClientRect().top - top) / (value / 100);
  }
  function finishZoom() {
    if (zoomDraft === undefined) return;
    if (zoomDraft === null) previewZoom(appearance.zoom);
    else commitZoom(zoomDraft);
  }
  function previewZoom(value) {
    zoomDraft = value === appearance.zoom ? undefined : value;
    displayZoom(value);
    if (value === null) {
      tell("50~200 사이의 숫자를 10 단위로 입력하세요.");
      return;
    }
    if (value === appearance.zoom) {
      tell("앱 " + value + "% 유지");
      return;
    }
    tell("현재 " + appearance.zoom + "% · 조절기를 벗어나면 " + value + "% 적용");
  }
  zoomControls.addEventListener("pointerleave", finishZoom);
  frame.addEventListener("focusout", ev => {
    if (!zoomControls.contains(ev.relatedTarget)) finishZoom();
  });
  window.addEventListener("blur", finishZoom);
  zoom.onfocus = () => zoom.select();
  zoom.onmousedown = ev => {
    if (ev.button !== 0) return;
    // Keep a second click on an already selected value from placing a caret.
    ev.preventDefault();
    zoom.focus();
    zoom.select();
  };
  zoom.oninput = ev => previewZoom(ev.isComposing ? null : readZoom());
  zoom.onkeydown = ev => {
    if (ev.isComposing) return;
    if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      commands.run(ev.key === "ArrowUp" ? "app.zoomIn" : "app.zoomOut", "settings");
    } else if (ev.key === "Home" || ev.key === "End") {
      previewZoom(ev.key === "Home" ? 50 : 200);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      tab.focus({ preventScroll: true });
      return;
    } else return;
    ev.preventDefault();
    zoom.select();
  };

  // Use the same command IDs, default bindings and conflict order as the workspace.
  shortcuts.setContext(target => ({
    rulesView: folder && !!target.closest("#main-window"),
    settingsView: frame.contains(target),
    dialogOpen: !!target.closest("#editor, .demo, .compare"),
  }));
  for (const [id, title, by, button] of [
    ["app.zoomIn", "앱 확대", 10, "#plus"],
    ["app.zoomOut", "앱 축소", -10, "#minus"],
    ["app.zoomReset", "앱 배율 100%로 복원", 0, "#zoom-reset"],
  ]) {
    commands.register({
      id, title, repeat: true, allowInInput: key => ["ctrl+plus", "ctrl+minus", "ctrl+0"].includes(key),
      accepts: source => source === undefined || source === "settings",
      run(source, ctx) {
        const inSettings = source === "settings" || ctx.settingsView;
        const base = inSettings ? zoomDraft ?? appearance.zoom : appearance.zoom;
        const next = by ? Math.min(200, Math.max(50, base + by)) : 100;
        if (inSettings) previewZoom(next);
        else commitZoom(next);
      },
    });
    $(button).onclick = () => {
      commands.run(id, "settings");
      stepper.scrollIntoView({ block: "nearest" });
    };
  }
  stepper.addEventListener("wheel", (ev) => {
    if (ev.defaultPrevented || !ev.deltaY || dragging) return;
    ev.preventDefault();
    commands.run(ev.deltaY < 0 ? "app.zoomIn" : "app.zoomOut", "settings");
  }, { passive: false });
  commands.register({ id: "settings.open", title: "설정 열기", run: openSettings });
  launcher.onclick = () => commands.run("settings.open");
  function graph(n) {
    graphZoom = Math.min(3, Math.max(0.04, n));
    $("#board").style.setProperty("--rg-z", graphZoom);
    $(".rg-ratio").textContent = Math.round(graphZoom * 100) + "%";
    showScale();
    tell("노드 뷰 " + $(".rg-ratio").textContent + " · 앱 " + appearance.zoom + "%");
  }
  for (const [key, title, act] of [
    ["fit", "화면에 맞추기", () => Math.min(1.5, ($("#board").clientHeight - 56) / $(".rg-vertex").offsetHeight, ($("#board").clientWidth - 24) / $(".rg-vertex").offsetWidth)],
    ["zoomReset", "노드 뷰 100%로 복원", () => 1],
    ["zoomIn", "노드 뷰 확대", () => graphZoom * 1.15],
    ["zoomOut", "노드 뷰 축소", () => graphZoom / 1.15],
  ]) {
    const id = "graph." + key;
    commands.register({ id, title, repeat: true, enabled: ctx => ctx.rulesView, run: () => graph(act()) });
    $('[data-camera="' + key + '"]').onclick = () => commands.run(id);
  }
  $("#board").onwheel = (ev) => {
    ev.preventDefault();
    if (ev.deltaY) graph(graphZoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
  };
  for (const [id, title] of [["node.hide", "선택한 노드를 화면에서 숨기기"], ["verification.toggle", "검증 결과 열기·닫기"]]) {
    commands.register({ id, title, enabled: () => false });
  }
  commands.register({ id: "document.open", title: "상세 창 열기", enabled: ctx => ctx.rulesView, run: openDetail });
  function openDetail() {
    $("#detail-window").hidden = false;
    $("#detail-window article").focus();
    tell("상세 창에 현재 외형을 적용했습니다.");
  }
  $("#open-detail").onclick = () => commands.run("document.open");
  $("#close-detail").onclick = () => {
    $("#detail-window").hidden = true;
    $("#open-detail").focus();
    tell("‘출력 상한’을 누르면 상세 창을 다시 엽니다.");
  };

  // The icon, result count and padding are also part of the search target.
  $(".ks-field").addEventListener("mousedown", ev => {
    if (ev.button !== 0 || ev.target.closest("input, button")) return;
    ev.preventDefault();
    const field = $("#shortcut-name").hidden ? $("#shortcut-key") : $("#shortcut-name");
    // Pointer-down outside the key button releases capture even when focus stays put.
    if (field === document.activeElement && field.id === "shortcut-key") field.click();
    else field.focus();
  });

  // Only the removal control has a tooltip.
  const keyTip = $("#key-tip");
  function hideKeyTip() {
    if (keyTip.matches(":popover-open")) keyTip.hidePopover();
  }
  $("#shortcut-list").addEventListener("pointerover", ev => {
    const button = ev.target.closest("[data-clear-key]");
    if (!button || button.contains(ev.relatedTarget)) return;
    const rect = button.getBoundingClientRect();
    const bounds = frame.getBoundingClientRect();
    keyTip.style.fontSize = 12 * appearance.zoom / 100 + "px";
    keyTip.showPopover();
    const center = rect.left + rect.width / 2;
    const row = button.closest("li").getBoundingClientRect();
    const x = Math.max(row.left + 4, Math.min(center - keyTip.offsetWidth / 2, row.right - keyTip.offsetWidth - 4));
    const gap = 5;
    const above = rect.bottom + gap + keyTip.offsetHeight > Math.min(innerHeight, bounds.bottom);
    keyTip.style.left = x + "px";
    keyTip.style.top = (above ? rect.top - keyTip.offsetHeight - gap : rect.bottom + gap) + "px";
  });
  $("#shortcut-list").addEventListener("pointerout", ev => {
    const button = ev.target.closest("[data-clear-key]");
    if (button && !button.contains(ev.relatedTarget)) hideKeyTip();
  });
  document.addEventListener("pointerdown", hideKeyTip, true);
  document.addEventListener("keydown", hideKeyTip, true);
  document.addEventListener("scroll", hideKeyTip, true);
  window.addEventListener("blur", hideKeyTip);

  function selectTab(next) {
    if (tab !== next) stopInput();
    tab = next;
    for (const b of tabs) {
      b.setAttribute("aria-selected", String(b === tab));
      b.tabIndex = b === tab ? 0 : -1;
    }
    $("#appearance-panel").hidden = tab !== tabs[0];
    $("#editor").hidden = tab !== tabs[1];
    $("#shortcut-panel").hidden = $("#editor").hidden;
    tab.focus({ preventScroll: true });
  }
  for (const b of tabs) {
    b.onclick = () => selectTab(b);
    b.onkeydown = (ev) => {
      if (ev.isComposing || ev.defaultPrevented) return;
      const next = { ArrowUp: tabs[1 - tabs.indexOf(b)], ArrowDown: tabs[1 - tabs.indexOf(b)], Home: tabs[0], End: tabs[1] };
      if (Object.hasOwn(next, ev.key)) {
        ev.preventDefault();
        selectTab(next[ev.key]);
      }
    };
  }
  function openSettings() {
    const fresh = !sheet.open;
    const from = document.activeElement;
    if (!frame.contains(from)) origin = from.closest(".frame") ? from : launcher;
    frame.hidden = false;
    $("#vacant").hidden = true;
    if (fresh) {
      created++;
      sheet.open = true;
      editor.resetSearch();
      $(".scroll").scrollTop = $("#shortcut-panel").scrollTop = 0;
      selectTab(reopen === "first" ? tabs[0] : tab);
      tell("새 설정 창 · " + tab.textContent.trim());
    } else {
      const safe = lastControl?.isConnected && !lastControl.disabled &&
        !lastControl.closest("[hidden], #shortcut-key, [data-bind], [data-add-key], [data-reset-keys]");
      (safe ? lastControl : tab).focus({ preventScroll: true });
      tell("기존 설정 창 · " + tab.textContent.trim() + " 유지");
    }
    report();
  }
  function expand(value) {
    $(".primary").classList.toggle("expanded", value);
    const button = $("#maximize");
    button.title = value ? "이전 크기로 복원" : "최대화";
    button.setAttribute("aria-label", button.title);
    button.innerHTML = ic(value ? "stacked" : "maximum");
  }
  function hideSettings(minimize) {
    stopInput();
    if (!minimize) {
      flush();
      sheet.open = false;
    }
    expand(false);
    frame.hidden = true;
    $("#vacant").hidden = false;
    $("#vacant strong").textContent = minimize ? "설정 창을 최소화했습니다." : "설정 창을 닫았습니다.";
    $("#restore").textContent = minimize ? "설정 복원" : "설정 열기";
    const back = origin?.isConnected && !origin.disabled && !origin.closest("[hidden]") ? origin : launcher;
    back.focus({ preventScroll: true });
    tell(minimize ? "다시 부르면 기존 창을 복원합니다." : "미완성 입력 취소 · 적용한 값 유지");
    report();
  }
  $("#restore").onclick = openSettings;
  $("[data-close-settings]").onclick = () => hideSettings(false);
  $("#minimize").onclick = () => hideSettings(true);
  $("#maximize").onclick = () => expand(!$(".primary").classList.contains("expanded"));
  for (const type of ["pointerdown", "focusin"]) {
    document.addEventListener(type, ev => {
      if (!frame.contains(ev.target)) stopInput();
      if (type !== "focusin") return;
      if (sheet.contains(ev.target)) lastControl = ev.target;
      report();
    }, true);
  }
  new MutationObserver(report).observe($("#editor"), {
    subtree: true, attributes: true, attributeFilter: ["data-capturing"],
  });
  shortcuts.start(window);
  window.addEventListener("keydown", ev => {
    if (ev.key !== "Escape" || ev.isComposing || ev.defaultPrevented || ev.repeat ||
        shortcuts.widgetBlocked(ev)) return;
    if (!frame.contains(ev.target) && !(zoomDraft !== undefined && zoomControls.matches(":hover"))) return;
    if (dragging) cancelPreview();
    else if (zoomDraft !== undefined || ev.target === zoom) {
      previewZoom(appearance.zoom);
      if (zoomControls.contains(ev.target)) tab.focus({ preventScroll: true });
    } else if (ev.target === $("#shortcut-name") && ev.target.value) {
      ev.target.value = "";
      ev.target.dispatchEvent(new Event("input"));
    } else hideSettings(false);
    ev.preventDefault();
  });

  // These controls switch the demonstration, never the user's data folder.
  function switchFolder(next) {
    stopInput();
    flush();
    if (failed.size) {
      tell("저장을 다시 시도한 뒤 폴더를 바꿀 수 있습니다.");
      return;
    }
    folder = next;
    setFail(false);
    $("#fail").disabled = !folder;
    pressed($("#folder-mode"), !folder);
    $("#window-title").textContent = folder ? "설정 — 발전 설비" : "설정 — Rulegraph";
    $("#scope").textContent = folder ? "발전 설비 · 자동 저장" : "이 창에만 적용";
    showAppearanceStatus("");
    $("#project").textContent = folder ? "발전 설비" : "폴더 열기 전";
    $("#board").hidden = $("#open-detail").hidden = $("#detail-window").hidden = !folder;
    $("#choose").hidden = folder;
    appearance = { ...(folder ? snapshot.appearance : defaults) };
    paint();
    editor.bindProject({ project: folder ? "power" : "start", keybindings: folder ? snapshot.keys : [] },
      folder ? writer : null);
    editor.resetSearch();
    if (!frame.hidden) selectTab(tab);
    else launcher.focus();
    report();
    tell(folder ? "발전 설비의 마지막 저장본을 불러왔습니다." : "임시 변경은 폴더를 열면 사라집니다.");
  }
  $("#folder-mode").onclick = () => switchFolder(!folder);
  $("#choose").onclick = () => switchFolder(true);
  function replay() {
    if (!sheet.open || frame.hidden) openSettings();
    selectTab(tabs[1]);
    $("#shortcut-name").focus();
    hideSettings(false);
    launcher.focus();
    openSettings();
    tell("단축키에서 닫음 → " + tab.textContent.trim() + " 탭에 포커스");
  }
  for (const b of $$("[data-reopen]")) b.onclick = () => {
    reopen = b.dataset.reopen;
    for (const other of $$("[data-reopen]")) pressed(other, b === other);
    replay();
  };
  $("#replay").onclick = replay;
  switchFolder(true);
  graph(graphZoom);
  openSettings();
  if (location.hash === "#snap") $("#snap").scrollIntoView({ block: "nearest" });
  // Review link to the existing pair, without changing defaults or bindings.
  if (location.hash === "#shortcuts") {
    selectTab(tabs[1]);
    $('[data-command="node.hide"]').scrollIntoView({ block: "center" });
    tell("‘선택한 노드를 화면에서 숨기기’의 두 조합을 각각 편집할 수 있습니다.");
  }
})();
