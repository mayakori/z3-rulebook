// Share the existing shortcut markup without loading the workspace, its
// folder watcher or the CLI dispatcher into the settings WebView.
if (window.__RULEGRAPH_SETTINGS__) {
  const root = document.getElementById("rg-workbench");
  const frame = root.querySelector(".rg-window");
  const sheet = document.getElementById("settings-sheet");
  root.classList.add("settings-window");
  frame.replaceChildren(sheet);
  sheet.querySelector("[data-close-settings]").remove();
  const { installShortcutEditor } = await import("./shortcut-settings.js");
  const { settingsClient } = await import("./settings-window.js");
  settingsClient(installShortcutEditor);
} else {
  await import("./workspace.js");
}
