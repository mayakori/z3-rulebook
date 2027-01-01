import { $, e, ic, shortcuts } from "./common.js";
import { DEFAULT_KEYBINDINGS, buildRows, computeOverrides, readKeybindings } from "./keymap.js";
import { combinations, caps, heldModifiers, keyboardMap, keyGroups, matches } from "./shortcut-map.js";
import { settingsHost } from "./settings-window.js";
import { installSettingsUI } from "./settings-ui.js";
import { changeZoom } from "./app-zoom.js";

const holdMs = 900;

// The settings dialog owns only the debounce and feedback. F03 owns the
// writer, its queue, recovery and the location of the personal files.
function saveFeedback(publish) {
  const status = $("#shortcut-status"), retry = $("#shortcut-retry");
  let writer, timer, revision = 0, dirty = false;
  function show(text, failed = false) {
    status.textContent = text;
    retry.hidden = !failed;
    publish?.(text, failed);
  }
  function attach(next) {
    revision++;
    writer = next;
    dirty = false;
    show(writer ? "" : "이 창에만 적용");
  }
  async function send(retrying = false) {
    const pending = timer !== undefined;
    clearTimeout(timer);
    timer = undefined;
    const owner = writer, token = ++revision;
    show("저장 중…");
    let ok = false;
    try {
      if (!retrying || pending) owner.edit("keybindings", shortcuts.keymap().overrides);
      if (retrying) await owner.retry();
      ok = await owner.flush();
    } catch {
      // The active keymap stays in memory for a retry.
    }
    if (token !== revision) return;
    dirty = !ok;
    show(ok ? "저장됨" : "저장하지 못했습니다.", !ok);
  }
  // The footer and this tab retry the same F03 queue. Only claim a
  // shortcut save when the pending changes actually include shortcuts.
  const retryWrites = () => dirty ? send(true) : writer?.retry();
  retry.onclick = retryWrites;
  attach(null);
  return {
    attach,
    retry: retryWrites,
    dirty: () => dirty,
    change() {
      if (!writer) return;
      dirty = true;
      revision++;
      show("저장 중…");
      clearTimeout(timer);
      timer = setTimeout(send, 300);
    },
    flush() {
      if (timer !== undefined) return send();
    },
  };
}

function resetButton(button, reset) {
  let timer;
  function stop() {
    clearTimeout(timer);
    timer = undefined;
    button.classList.remove("holding");
  }
  function start(ev) {
    ev.preventDefault();
    if (timer !== undefined || ev.repeat) return;
    button.classList.add("holding");
    timer = setTimeout(() => {
      stop();
      reset();
    }, holdMs);
  }
  button.style.setProperty("--hold", holdMs + "ms");
  button.onpointerdown = (ev) => { if (ev.button === 0) start(ev); };
  button.onpointerleave = button.onpointerup = button.onpointercancel = button.onblur = stop;
  button.onkeydown = (ev) => {
    if (!ev.isComposing && [" ", "Enter"].includes(ev.key)) start(ev);
  };
  button.onkeyup = (ev) => {
    if ([" ", "Enter"].includes(ev.key)) stop();
  };
  return stop;
}

export function installShortcutEditor(commands, changed) {
  const sheet = $("#settings-sheet");
  const list = $("#shortcut-list"), name = $("#shortcut-name"), keyField = $("#shortcut-key");
  const conflicts = $("#shortcut-conflicts");
  let rows, bindings, groups, overrides;
  let mode, query, capture, release, held = "", initial;

  const map = keyboardMap($("#shortcut-map"), (spec) => {
    stopCapture();
    selectMode("key");
    selectKey(spec);
  });

  function refresh() {
    const snapshot = shortcuts.keymap();
    overrides = snapshot.overrides;
    bindings = new Map(snapshot.effective.map((b) => [b.command, b]));
    groups = keyGroups(snapshot.effective, commands);
    rows = buildRows(commands.list(), snapshot.effective);
    list.innerHTML = rows.map((row) =>
      combinations.row(row, commands.get(row.id), bindings.get(row.id)?.aliases || [], groups),
    ).join("");
    const collisions = [...groups.values()].filter((g) => g.titles.length > 1);
    conflicts.hidden = !collisions.length;
    conflicts.innerHTML = collisions.length
      ? '<div>' + ic("warn") + "<b>키 충돌 " + collisions.length +
        "건</b> 같은 조합에서는 마지막 명령이 우선합니다.</div>" +
        collisions.map(({ spec, titles }) =>
          "<div>" + caps(spec) + "<span>" + titles.map(e).join(" · ") + "</span></div>",
        ).join("") : "";
    filter();
  }

  function filter() {
    const term = name.value.trim().toLowerCase();
    let count = 0;
    rows.forEach((row, index) => {
      const visible = mode === "name" ? (row.title + " " + row.id).toLowerCase().includes(term)
        : [row.key, ...(bindings.get(row.id)?.aliases || [])].some((key) => matches(key, query));
      list.children[index].hidden = !visible;
      if (visible) count++;
    });
    $("#shortcut-empty").hidden = count !== 0;
    $("#shortcut-count").textContent = count + "개";
    map(groups, query, initial);
  }

  function editCombination(button, spec) {
    const id = button.closest("[data-command]").dataset.command;
    const result = combinations.edit(bindings.get(id), button, spec);
    stopCapture();
    if (result.change) apply(id, result.change, result.focus);
    else {
      button.closest("li").querySelectorAll("[data-bind]")[result.focus].focus();
      if (result.duplicate) $("#shortcut-hint").textContent = "이 명령에 이미 지정된 조합입니다.";
    }
  }

  function apply(id, change, focus = 0) {
    stopCapture();
    const desired = new Map(rows.map((r) => [r.id, { key: r.key, global: r.global, aliases: bindings.get(r.id)?.aliases }]));
    const registered = new Set(desired.keys());
    if (!id) desired.clear();
    else if (!change) desired.delete(id);
    else desired.set(id, { ...desired.get(id), ...change });
    shortcuts.applyKeybindings(computeOverrides(desired, DEFAULT_KEYBINDINGS, overrides, registered));
    changed(shortcuts.keymap().overrides);
    refresh();
    const item = list.children[rows.findIndex((r) => r.id === id)];
    if (id) {
      const control = item && !item.hidden
        ? item.querySelectorAll("[data-bind]")[focus] || item.querySelector("[data-add-key]")
        : sheet.querySelector("[aria-pressed=true][data-mode]");
      control.focus({ preventScroll: true });
    }
  }

  function selectKey(spec) {
    initial = false;
    query = spec;
    keyField.innerHTML = query ? caps(query) : "키 조합을 누르세요";
    $("#shortcut-clear").hidden = !query;
    filter();
  }
  function selectMode(next) {
    mode = next;
    for (const button of sheet.querySelectorAll("[data-mode]"))
      button.setAttribute("aria-pressed", String(button.dataset.mode === next));
    name.hidden = next !== "name";
    keyField.hidden = next !== "key";
    $("#shortcut-clear").hidden = name.hidden ? !query : true;
  }

  function stopCapture() {
    if (!capture) return;
    release();
    window.removeEventListener("keyup", keyUp);
    if (capture !== keyField) {
      capture.innerHTML = capture.dataset.before;
      delete capture.dataset.before;
    }
    capture.dataset.capturing = "false";
    capture = null;
    held = "";
  }
  function displayMods(event) {
    held = heldModifiers(event);
    capture.innerHTML = held ? caps(held) + "<i>…</i>" : "키 입력 대기…";
  }
  function keyUp(event) {
    if (event.isComposing) return;
    if (capture !== keyField) displayMods(event);
    else if (query && query === held) {
      held = heldModifiers(event);
      selectKey(held);
    }
  }
  function startCapture(el) {
    if (capture === el) return;
    stopCapture();
    $("#shortcut-hint").textContent = "조합 클릭으로 변경 · × 제거";
    capture = el;
    el.dataset.capturing = "true";
    if (el !== keyField) {
      el.dataset.before = el.innerHTML;
      el.textContent = "키 입력 대기…";
    }
    window.addEventListener("keyup", keyUp);
    release = shortcuts.capture((spec, ev) => {
      if (ev.key === "Escape") {
        if (el === keyField && query) selectKey("");
        else {
          stopCapture();
          if (el === keyField) $('[data-mode="key"]').focus();
        }
      } else if (el === keyField) {
        held = spec ? "" : heldModifiers(ev);
        selectKey(spec || held);
      } else if (spec) {
        editCombination(el, spec);
      } else displayMods(ev);
    });
  }

  name.oninput = filter;
  keyField.onfocus = keyField.onclick = () => startCapture(keyField);
  keyField.onblur = () => { if (capture === keyField) stopCapture(); };
  $("#shortcut-clear").onclick = () => { selectKey(""); keyField.focus(); };
  for (const button of sheet.querySelectorAll("[data-mode]")) {
    button.onclick = () => {
      stopCapture();
      selectMode(button.dataset.mode);
      name.value = "";
      selectKey("");
      if (mode === "name") name.focus();
      else { keyField.focus(); startCapture(keyField); }
    };
  }
  list.onclick = (ev) => {
    const button = ev.target.closest("button:enabled");
    if (!button) return;
    const id = button.closest("[data-command]").dataset.command;
    if (button.matches("[data-bind], [data-add-key]")) {
      if (capture === button) stopCapture();
      else { button.focus(); startCapture(button); }
    } else if (button.hasAttribute("data-clear-key")) editCombination(button, null);
    else if (button.hasAttribute("data-restore-key")) apply(id);
    else if (button.hasAttribute("data-global")) apply(id, { global: button.getAttribute("aria-checked") !== "true" });
  };
  const stopHold = resetButton($("[data-reset-keys]"), () => apply());
  function stopInput() {
    stopCapture();
    stopHold();
  }
  // Keyboard focus can also leave the editor for the caption controls.
  document.addEventListener("focusin", (ev) => {
    if (capture && ev.target !== capture) stopCapture();
  });
  document.addEventListener("pointerdown", (ev) => {
    if (capture && !capture.contains(ev.target)) stopCapture();
  });
  window.addEventListener("blur", () => {
    stopInput();
    // WebView2 restores focus to the last active element on reactivation.
    if (document.activeElement === keyField) $('[data-mode="key"]').focus({preventScroll:true});
  });
  window.addEventListener("pagehide", stopInput, { once: true });
  return {
    stopInput,
    refresh() { stopInput(); refresh(); },
    open() {
      initial = true;
      query = name.value = "";
      keyField.textContent = "키 조합을 누르세요";
      selectMode("name");
      refresh();
      if (!sheet.open) {
        if (window.__RULEGRAPH_SETTINGS__) sheet.show();
        else sheet.showModal();
      }
      list.scrollTop = 0;
    },
  };
}

export function installShortcutSettings(closeMenu, reportError, keysChanged, importSettings) {
  const sheet = $("#settings-sheet"), launcher = $("#settings");
  const { commands } = shortcuts;
  let project, received, origin, boundWriter;
  const restoreFocus = () => {
    ui?.stopInput();
    save.flush();
    if (sheet.open) return;
    // A separate settings window can stay open while the user returns to
    // the board or list. A delayed close must not undo that focus change.
    if (host && document.activeElement !== document.body && document.activeElement !== origin) return;
    const available = origin?.isConnected && origin !== document.body && !origin.disabled &&
      !origin.closest("[hidden], [inert]");
    (available ? origin : launcher).focus({ preventScroll: true });
  };
  const host = window.__RULEGRAPH_CAPTION__ && settingsHost({
    restoreFocus, reportError, importSettings,
    edit(keys) {
      shortcuts.applyKeybindings(keys);
      keysChanged?.();
      save.change();
    },
    retry: () => save.retry(),
  });
  const save = saveFeedback(host?.status);
  // The HTML preview can still show the very same editor in its dialog.
  const editor = host ? null : installShortcutEditor(commands, save.change);
  let preview = {tab:"general"};
  const ui = editor && installSettingsUI(editor, message => {
    if (message.type === "zoom") void changeZoom(message.percent).catch(() => {});
    else if (message.type === "tab") preview.tab = message.tab;
    else if (message.type === "appearance") preview.appearance = message.appearance;
    else if (message.type === "document-theme") {
      preview.documentTheme = message.documentTheme;
      boundWriter?.edit("documentTheme", message.documentTheme);
    }
  });
  if (host) launcher.removeAttribute("aria-controls");
  if (editor) {
    sheet.onclose = restoreFocus;
    sheet.querySelector("[data-close-settings]").onclick = () => sheet.close();
  }
  commands.register({
    id: "settings.open", title: "설정 열기",
    enabled: (ctx) => !ctx.dialogOpen,
    run() {
      closeMenu(!!document.activeElement?.closest("#review"));
      origin = document.activeElement;
      return host ? host.open() : ui.show(preview, true);
    },
  });
  launcher.onclick = () => commands.run("settings.open");

  return {
    bindProject(data, writer) {
      const changed = project !== data.project || boundWriter !== writer;
      const incoming = JSON.stringify(data.keybindings);
      if (changed) {
        save.flush();
        boundWriter = writer;
        save.attach(writer);
      } else {
        if (save.dirty() || !Object.hasOwn(data, "keybindings") || received === incoming) return;
        // A document refresh can echo a completed write with JSON fields
        // reordered. Keep the focused control and any ongoing key capture.
        if (JSON.stringify(readKeybindings(data.keybindings)) === JSON.stringify(shortcuts.keymap().overrides)) {
          received = incoming;
          return;
        }
      }
      // Never carry a previous folder's edits into a different project.
      if (project !== undefined || Object.hasOwn(data, "keybindings")) {
        shortcuts.applyKeybindings(data.keybindings);
        keysChanged?.();
      }
      project = data.project;
      received = incoming;
      host?.bind(data, writer);
      if (changed) preview = {tab:preview.tab, folder:data.folder, appearance:data.personal?.appearance,
        documentTheme:data.personal?.documentTheme};
      if (sheet.open) editor?.refresh();
    },
    isOpen: () => host ? host.isOpen() : sheet.open,
    close: () => host ? host.close() : sheet.close(),
    lock: (locked) => host?.lock(locked),
    async flush() {
      await Promise.all([save.flush(), host?.flush()]);
    },
    retry: () => host ? host.retry() : save.retry(),
  };
}
