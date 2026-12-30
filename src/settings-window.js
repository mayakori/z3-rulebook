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
  let opening;
  function send(message) {
    channel.postMessage({ ...message, project });
  }
  async function snapshot() {
    await waitForZoom();
    const commands = shortcuts.commands.list().map(({id, title, global}) => ({id, title, global}));
    send({ type:"snapshot", commands, keybindings:shortcuts.keymap().overrides,
      locked, zoom:currentZoom(), feedback });
  }
  channel.onmessage = ({data}) => {
    if (data.type === "ready") {
      open = true;
      return snapshot();
    }
    if (data.project !== project || locked) return;
    if (data.type === "edit" && Array.isArray(data.keybindings)) {
      sequence = data.sequence;
      edit(data.keybindings);
    }
    if (data.type === "retry") return retry();
  };
  window.addEventListener("settings-closed", () => {
    open = false;
    restoreFocus();
  });
  // Reattach if only the workspace reloaded.
  request("state").then(exists => {
    if (exists) {
      open = true;
      void snapshot();
    }
  });
  return {
    bind(data) {
      project = data.project;
      if (open) void snapshot();
    },
    lock(value) {
      locked = value;
      if (open) send({ type:"lock", locked });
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
      const changed = project !== data.project;
      project = data.project;
      if (changed) sequence = 0;
      entries.clear();
      for (const command of data.commands) entries.set(command.id, command);
      shortcuts.applyKeybindings(data.keybindings);
      if (project) bindFolderZoom(project, data.zoom);
      if (!sheet.open) editor.open();
      else editor.refresh();
      status(data.feedback);
      sheet.inert = data.locked;
    } else if (data.project === project) {
      if (data.type === "status" && data.feedback.sequence === sequence) status(data.feedback);
      if (data.type === "lock") {
        editor.stopInput();
        sheet.inert = data.locked;
      }
    }
  };
  send({type:"ready"});
}
