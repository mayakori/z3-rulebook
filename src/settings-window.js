import { $, shortcuts } from "./common.js";
import { bindFolderZoom, currentZoom, waitForZoom } from "./app-zoom.js";

// Same-origin WebViews may share a WebView2 profile. Namespace the live
// channel by application session and every edit by the open folder token.
function connect() {
  const channel = new BroadcastChannel("rulegraph.settings." + window.__RULEGRAPH_SESSION_ID__);
  window.addEventListener("pagehide", () => channel.close(), { once:true });
  return channel;
}

export function settingsHost({ edit, retry, restoreFocus }) {
  const channel = connect();
  const request = action => window.__TAURI__.core.invoke("settings_window", { action });
  let project = null, open = false, locked = false, feedback, sequence = 0;
  let opening, folder, folderZoom, connected = false, pendingLock;
  function send(message) {
    channel.postMessage({ ...message, project });
  }
  async function snapshot() {
    await waitForZoom();
    const commands = shortcuts.commands.list().map(({id, title, global}) => ({id, title, global}));
    send({ type:"snapshot", commands, keybindings:shortcuts.keymap().overrides,
      folder, locked, zoom:folderZoom ? currentZoom() : null, feedback, sequence });
  }
  channel.onmessage = ({data}) => {
    if (data.type === "ready") {
      connected = open = true;
      return snapshot();
    }
    // Messages from one sender are ordered. Consume edits sent just before
    // the editor became inert, then let the owner flush the old project.
    if (data.type === "locked") {
      pendingLock?.finish(true);
      return;
    }
    if (data.project !== project || (locked && !pendingLock)) return;
    if (data.type === "edit" && Array.isArray(data.keybindings)) {
      sequence = data.sequence;
      edit(data.keybindings);
    }
    if (data.type === "retry") return retry();
  };
  window.addEventListener("settings-closed", () => {
    connected = open = false;
    pendingLock?.finish(true);
    restoreFocus();
  });
  // Reattach if only the workspace reloaded.
  request("state").then(exists => {
    if (exists) {
      connected = open = true;
      void snapshot();
    }
  });
  return {
    bind(data) {
      project = data.project;
      folder = data.folder;
      folderZoom = data.personal?.appZoom != null;
      if (open) void snapshot();
    },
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
      opening ??= request("open").finally(() => { opening = undefined; });
      open = await opening;
    },
    async close() {
      open = await request("close");
    },
  };
}

export function settingsClient(installEditor) {
  const channel = connect();
  const sheet = $("#settings-sheet");
  const lockEditor = locked => {
    // Folder changes suspend editing. The native controls must keep working.
    sheet.querySelector(".strip").inert = locked;
    $("#shortcut-panel").inert = locked;
  };
  const entries = new Map();
  let project, sequence = 0;
  const send = message => channel.postMessage({ ...message, project });
  const editor = installEditor({get:id => entries.get(id), list:() => [...entries.values()]},
    keybindings => {
      send({type:"edit", keybindings, sequence:++sequence});
    });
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
      project = data.project;
      sequence = data.sequence;
      $("#settings-title").textContent = data.folder ? "설정 — " + data.folder : "설정";
      document.title = "설정 — " + (data.folder || "Rulegraph") + (window.__RULEGRAPH_DEV_SUFFIX__ || "");
      entries.clear();
      for (const command of data.commands) entries.set(command.id, command);
      shortcuts.applyKeybindings(data.keybindings);
      if (project) bindFolderZoom(project, data.zoom);
      if (!sheet.open) editor.open();
      else editor.refresh();
      status(data.feedback);
      lockEditor(data.locked);
    } else if (data.project === project) {
      if (data.type === "status" && data.feedback.sequence === sequence) status(data.feedback);
      if (data.type === "lock") {
        editor.stopInput();
        lockEditor(data.locked);
        if (data.locked) send({type:"locked"});
      }
    }
  };
  send({type:"ready"});
}
