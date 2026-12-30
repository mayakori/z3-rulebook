import { $, shortcuts } from "./common.js";
import { bindFolderZoom, changeZoom, currentZoom, waitForZoom, retryZoomSave, zoomSaveFailed } from "./app-zoom.js";
import { appearanceOf, paintAppearance } from "./appearance.js";
import { documentThemeOf } from "./reader-theme.js";
import { installSettingsUI } from "./settings-ui.js";

// Same-origin WebViews may share a WebView2 profile. Namespace the live
// channel by application session and every edit by the open folder token.
function connect() {
  const channel = new BroadcastChannel("rulegraph.settings." + window.__RULEGRAPH_SESSION_ID__);
  window.addEventListener("pagehide", () => channel.close(), { once:true });
  return channel;
}

export function settingsHost({ edit, retry, restoreFocus, reportError }) {
  const channel = connect();
  async function request(action) {
    const args = { action };
    if (action === "open") {
      await waitForZoom();
      args.appZoom = currentZoom();
    }
    return window.__TAURI__.core.invoke("settings_window", args);
  }
  let project = null, open = false, locked = false, feedback, sequence = 0;
  let opening, closing, folder, folderZoom, connected = false, pendingLock;
  let documentTheme = documentThemeOf();
  const pendingAppearance = new Set();
  let appearance = appearanceOf(), writer, timer, appearanceStatus, version = 0, dirty = false;
  const tabKey = "rulegraph.settings.tab." + window.__RULEGRAPH_SESSION_ID__;
  let tab = "appearance";
  try { if (sessionStorage.getItem(tabKey) === "shortcut") tab = "shortcut"; } catch {}
  function send(message) {
    channel.postMessage({ ...message, project });
  }
  const publish = () => send({type:"live", appearance, documentTheme, keybindings:shortcuts.keymap().overrides});
  let saveStatus = {text:"", failed:false}, snapFailed = false, snapRequest = 0;
  function updateStatus() {
    const error = [
      snapFailed && "창 스냅 거리를 적용하지 못했습니다.",
      zoomSaveFailed && "앱 배율을 저장하지 못했습니다.",
    ].filter(Boolean).join(" · ");
    reportError?.(error);
    appearanceStatus = error ? {
      text: saveStatus.failed ? error + " · " + saveStatus.text : error, failed:true,
    } : saveStatus;
    if (open) send({type:"appearance-status", appearanceStatus});
  }
  window.addEventListener("app-zoom-save", updateStatus);
  window.addEventListener("app-zoom-changed", ({detail:percent}) => {
    if (connected && !locked) send({type:"zoom-value", percent});
  });
  function show(text, failed = false) {
    saveStatus = {text, failed};
    updateStatus();
  }
  async function applySnap() {
    const token = ++snapRequest;
    let failed = false;
    try {
      await window.__TAURI__.core.invoke("set_snap_distance", {distance:appearance.snapDistance});
    } catch { failed = true; }
    if (token !== snapRequest || snapFailed === failed) return;
    snapFailed = failed;
    updateStatus();
  }
  // Native state outlives a workspace WebView reload.
  void applySnap();
  function apply(value, rebind = false) {
    const previous = appearance.snapDistance;
    appearance = appearanceOf(value);
    paintAppearance(appearance);
    publish();
    if (rebind || previous !== appearance.snapDistance) void applySnap();
  }
  async function flush() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const token = version;
    let ok = false;
    try {
      for (const field of pendingAppearance)
        writer.edit(field, field === "appearance" ? appearance : documentTheme);
      pendingAppearance.clear();
      ok = await writer.flush();
    } catch { /* retain the edited state for a retry */ }
    if (token !== version) return;
    dirty = !ok;
    show(ok ? "저장됨" : "저장하지 못했습니다.", !ok);
  }
  async function retryAll() {
    const token = version;
    await Promise.all([flush(), retryZoomSave(), snapFailed && applySnap()]);
    if (token !== version) return;
    await retry();
    if (token === version && dirty && await writer.flush() && token === version) {
      dirty = false;
      show("저장됨");
    }
  }
  async function snapshot() {
    await waitForZoom();
    const commands = shortcuts.commands.list().map(({id, title, global}) => ({id, title, global}));
    send({ type:"snapshot", commands, keybindings:shortcuts.keymap().overrides,
      appearance, documentTheme, appearanceStatus, writable:!!writer, tab, folder, locked,
      zoom:currentZoom(), folderZoom, feedback, sequence });
  }
  channel.onmessage = ({data}) => {
    if (data.type === "ready") {
      connected = open = true;
      return snapshot();
    }
    // Messages from one sender are ordered. Consume edits sent just before
    // the editor became inert, then let the owner flush the old project.
    if (data.type === "locked" && data.project === project) {
      pendingLock?.finish(true);
      return;
    }
    if (data.project !== project || (locked && !pendingLock)) return;
    if (data.type === "reader-ready") return publish();
    if (data.type === "reader-open-settings" && project && !locked)
      return shortcuts.commands.run("settings.open");
    if (data.type === "tab") {
      tab = data.tab === "shortcut" ? "shortcut" : "appearance";
      try { sessionStorage.setItem(tabKey, tab); } catch {}
    }
    if (data.type === "appearance" || data.type === "document-theme") {
      if (data.type === "document-theme") {
        documentTheme = documentThemeOf(data.documentTheme);
        publish();
      } else apply(data.appearance);
      if (!writer) return;
      pendingAppearance.add(data.type === "appearance" ? "appearance" : "documentTheme");
      version++;
      dirty = true;
      show("저장 중…");
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    }
    if (data.type === "zoom-step") {
      // Serialize all shortcuts on the main WebView's queue so multiple
      // callers never calculate a new percentage from a stale echo.
      if (locked || ![-10,0,10].includes(data.delta)) return;
      const id=data.delta===0 ? "app.zoomReset" : data.delta>0 ? "app.zoomIn" : "app.zoomOut";
      const owner=project;
      return shortcuts.commands.run(id).then(()=>{
        if (owner===project && connected) send({type:"zoom-value",percent:currentZoom()});
      });
    }
    if (data.type === "zoom") {
      const owner = project;
      return changeZoom(data.percent).catch(() => {
        if (project === owner) send({type:"zoom-error",percent:currentZoom()});
      });
    }
    if (data.type === "edit" && Array.isArray(data.keybindings)) {
      sequence = data.sequence;
      edit(data.keybindings);
      publish();
    }
    if (data.type === "retry") return retryAll();
  };
  function didClose() {
    connected = open = false;
    void flush();
    pendingLock?.finish(true);
    restoreFocus();
  }
  window.addEventListener("settings-closed", didClose);
  async function closeWindow() {
    // close() queues the native request. Do not answer dialog.close or
    // reuse the old label until the window has actually been destroyed.
    const closed = Promise.withResolvers();
    window.addEventListener("settings-closed", closed.resolve, { once:true });
    let timeout;
    try {
      await request("close");
      timeout = setTimeout(closed.resolve, 3000);
      await closed.promise;
      if (open) {
        if (await request("state")) throw Error("APPLY_UNCONFIRMED");
        didClose();
      }
    } finally {
      clearTimeout(timeout);
      window.removeEventListener("settings-closed", closed.resolve);
    }
  }
  // Reattach if only the workspace reloaded.
  request("state").then(exists => {
    if (exists) {
      connected = open = true;
      void snapshot();
    }
  });
  return {
    bind(data, nextWriter) {
      const changed = data.project !== project || writer !== nextWriter;
      if (changed) {
        void flush();
        version++;
        dirty = false;
        pendingAppearance.clear();
        writer = nextWriter;
        snapFailed = false;
        saveStatus = {text:"", failed:false};
      }
      project = data.project;
      folder = data.folder;
      folderZoom = data.personal?.appZoom != null;
      if (changed) updateStatus();
      if (changed || (!dirty && data.personal?.documentTheme))
        documentTheme = documentThemeOf(data.personal?.documentTheme);
      if (changed || (!dirty && data.personal?.appearance)) apply(data.personal?.appearance, changed);
      else publish();
      if (open) void snapshot();
    },
    flush,
    retry: retryAll,
    lock(value) {
      if (value === locked) return pendingLock?.done;
      locked = value;
      if (!connected) return;
      send({ type:"lock", locked });
      if (!locked) return;
      const {promise,resolve} = Promise.withResolvers();
      const timer = setTimeout(() => pendingLock?.finish(false), 3000);
      pendingLock = {
        done: promise,
        finish(ok) {
          clearTimeout(timer);
          pendingLock = undefined;
          resolve(ok);
        },
      };
      return promise;
    },
    status(text, failed) {
      feedback = {text, failed, sequence};
      if (open) send({ type:"status", feedback });
    },
    isOpen: () => open,
    async open() {
      if (closing) await closing;
      opening ??= request("open").finally(() => { opening = undefined; });
      open = await opening;
    },
    close() {
      closing ??= closeWindow().finally(() => { closing = undefined; });
      return closing;
    },
  };
}

export function settingsClient(installEditor) {
  const channel = connect();
  const sheet = $("#settings-sheet");
  const lockEditor = locked => {
    // Folder changes suspend editing. The native controls must keep working.
    sheet.querySelector(".settings-layout").inert = locked;
  };
  const entries = new Map();
  let project, sequence = 0;
  const send = message => channel.postMessage({ ...message, project });
  const editor = installEditor({get:id => entries.get(id), list:() => [...entries.values()]},
    keybindings => {
      send({type:"edit", keybindings, sequence:++sequence});
    });
  const ui = installSettingsUI(editor, send);
  $("#shortcut-retry").onclick = () => send({type:"retry"});
  function status(feedback) {
    if (!feedback) return;
    $("#shortcut-status").textContent = feedback.text;
    $("#shortcut-retry").hidden = !feedback.failed;
  }
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !event.repeat) {
      event.preventDefault();
      void window.__TAURI__.core.invoke("caption_action", {action:"close"});
    }
  });
  channel.onmessage = ({data}) => {
    if (data.type === "snapshot") {
      const fresh = !sheet.open || project !== data.project;
      if (fresh) ui.stopInput();
      project = data.project;
      sequence = data.sequence;
      $("#settings-title").textContent = data.folder ? "설정 — " + data.folder : "설정";
      document.title = "설정 — " + (data.folder || "Rulegraph") + (window.__RULEGRAPH_DEV_SUFFIX__ || "");
      entries.clear();
      for (const command of data.commands) entries.set(command.id, command);
      shortcuts.applyKeybindings(data.keybindings);
      if (project && data.folderZoom) bindFolderZoom(project, data.zoom);
      ui.show(data, fresh);
      if (!fresh) editor.refresh();
      ui.feedback(data.appearanceStatus ?? {text:"",failed:false});
      status(data.feedback);
      lockEditor(data.locked);
    } else if (data.project === project) {
      if (data.type === "appearance-status") ui.feedback(data.appearanceStatus);
      if (data.type === "zoom-value") ui.zoom(data.percent);
      if (data.type === "zoom-error") {
        ui.zoom(data.percent);
        ui.feedback({text:"앱 배율을 변경하지 못했습니다.",failed:false});
      }
      if (data.type === "status" && data.feedback.sequence === sequence) status(data.feedback);
      if (data.type === "lock") {
        ui.stopInput();
        lockEditor(data.locked);
        if (data.locked) send({type:"locked"});
      }
    }
  };
  send({type:"ready"});
}
