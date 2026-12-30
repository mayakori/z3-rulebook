import { $, $$, ic, shortcuts } from "./common.js";
import { defaults, stack, appearanceOf, paintAppearance } from "./appearance.js";
import { currentZoom, setZoomEditor } from "./app-zoom.js";

export function installSettingsUI(editor, send) {
  const frame = $("#settings-sheet");
  const sheet = frame;
  const tabs = $$("#settings-sheet [role=tab]"), size = $("#size");
  const zoom = $("#zoom"), stepper = $("#zoom-controls .stepper"), zoomControls = $("#zoom-controls");
  const snapDistance = $("#snap-distance");
  let zoomDraft, appearance = {...defaults}, percent = currentZoom();
  let tab = tabs[0], dragging = false, canceledDrag = false;
  let notice = "";
  const families = $$("[data-font]");
  const pressed = (button, value) => button.setAttribute("aria-pressed", String(value));
  function showAppearanceStatus() {
    $("#appearance-status").textContent = !$("#appearance-retry").hidden || zoomDraft === undefined
      ? notice : zoomDraft === null ? "배율을 확인하세요" : "배율 적용 대기";
  }
  function feedback({text, failed}) {
    notice = text;
    $("#appearance-retry").hidden = !failed;
    showAppearanceStatus();
  }
  $("#appearance-retry").onclick = () => send({type:"retry"});
  function change(field, value) {
    if (appearance[field] === value) {
      if (field === "size") preview(value);
      return;
    }
    appearance = {...appearance, [field]:value};
    paint();
    send({type:"appearance", appearance});
  }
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
    paintAppearance(appearance);
    $("#shortcut-list").style.fontSize = appearance.size === defaults.size ? "" : "var(--size)";
    for (const b of $$("[data-theme]")) pressed(b, b.dataset.theme === appearance.theme);
    for (const b of families) pressed(b, b.dataset.font === appearance.font);
    if (!dragging) preview(appearance.size);
    $("#size-reset").disabled = appearance.size === defaults.size;
    if (zoomDraft === undefined) displayZoom(percent);
    if (document.activeElement !== snapDistance) displaySnapDistance(appearance.snapDistance);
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
      if (ev.pointerId !== undefined) size.setPointerCapture(ev.pointerId);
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
    const n = value ?? percent;
    const pending = n !== percent;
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

  function finishZoom() {
    const next = zoomDraft;
    zoomDraft = undefined;
    displayZoom(next ?? percent);
    if (next != null && next !== percent) {
      percent = next;
      displayZoom(percent);
      send({type:"zoom", percent});
    }
  }
  function previewZoom(value) {
    zoomDraft = value === percent ? undefined : value;
    displayZoom(value);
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
      step(ev.key === "ArrowUp" ? 10 : -10);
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

  function step(delta) {
    const n = zoomDraft ?? percent;
    previewZoom(delta ? Math.max(50, Math.min(200, n + delta)) : 100);
  }
  if (window.__RULEGRAPH_SETTINGS__) {
    setZoomEditor(step);
    shortcuts.setContext(target => ({dialogOpen: !!target.closest("#editor")}));
  }
  $("#plus").onclick = () => step(10);
  $("#minus").onclick = () => step(-10);
  $("#zoom-reset").onclick = () => step(0);
  stepper.addEventListener("wheel", event => {
    if (!event.deltaY || dragging || event.defaultPrevented) return;
    event.preventDefault();
    step(event.deltaY < 0 ? 10 : -10);
  }, {passive:false});
  window.addEventListener("app-zoom-changed", event => {
    percent = event.detail;
    zoomDraft = undefined;
    displayZoom(percent);
  });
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
    if (keyTip.hidePopover && keyTip.matches(":popover-open")) keyTip.hidePopover();
  }
  $("#shortcut-list").addEventListener("pointerover", ev => {
    const button = ev.target.closest("[data-clear-key]");
    if (!button || button.contains(ev.relatedTarget)) return;
    const rect = button.getBoundingClientRect();
    const bounds = frame.getBoundingClientRect();
    keyTip.style.fontSize = "12px";
    if (!keyTip.showPopover) return;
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

  function selectTab(next, publish = true) {
    if (tab !== next) stopInput();
    tab = next;
    if (publish) send({type:"tab", tab: tab === tabs[1] ? "shortcut" : "appearance"});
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
  window.addEventListener("keydown", ev => {
    if (ev.key !== "Escape" || ev.isComposing || ev.defaultPrevented || ev.repeat ||
        shortcuts.widgetBlocked(ev)) return;
    if (!frame.contains(ev.target) && !(zoomDraft !== undefined && zoomControls.matches(":hover"))) return;
    if (dragging) cancelPreview();
    else if (zoomDraft !== undefined || ev.target === zoom) {
      previewZoom(percent);
      if (zoomControls.contains(ev.target)) tab.focus({ preventScroll: true });
    } else if (ev.target === $("#shortcut-name") && ev.target.value) {
      ev.target.value = "";
      ev.target.dispatchEvent(new Event("input"));
    } else return;
    ev.preventDefault();
  });

  return {
    feedback,
    stopInput,
    show(data, fresh) {
      appearance = appearanceOf(data.appearance);
      percent = data.zoom ?? currentZoom();
      $("#scope").textContent = data.writable ? (data.folder || "") + " · 자동 저장" : "이 창에만 적용";
      if (fresh) {
        zoomDraft = undefined;
        if (window.__RULEGRAPH_SETTINGS__) sheet.dataset.independent = "true";
        editor.open();
        selectTab(data.tab === "shortcut" ? tabs[1] : tabs[0], false);
        $(".appearance-scroll").scrollTop = $("#shortcut-panel").scrollTop = 0;
      }
      paint();
    },
    zoom(value) {
      percent = value;
      zoomDraft = undefined;
      displayZoom(value);
    },
  };
}
