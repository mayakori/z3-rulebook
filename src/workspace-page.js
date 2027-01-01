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
  try {
    await import("./workspace.js");
    if (!window.__RULEGRAPH_DEV_TITLE__) {
      import("./updates.js").then(({ initUpdates }) => initUpdates())
        .catch(() => { /* A missing updater must not prevent opening a workspace. */ });
    }
  } catch (error) {
    const choose = document.getElementById("choose");
    const url = new URL("./workspace.js", window.location.href);
    if (!window.__RULEGRAPH_DEV_TITLE__ || !choose || choose.onclick ||
        !(error instanceof TypeError) ||
        error.message !== "Failed to fetch dynamically imported module: " + url.href) {
      throw error;
    }

    // WebView2 can retain a failed import for the lifetime of this document.
    // Only the initial development navigation may start a fresh document.
    const navigation = window.performance.getEntriesByType("navigation")[0];
    if (navigation?.type === "navigate") {
      window.location.reload();
    } else {
      choose.disabled = true;
      document.querySelector("#welcome h1").textContent = "작업 화면을 불러오지 못했습니다";
      document.querySelector("#welcome p").textContent = "개발 서버 연결을 확인한 뒤 다시 시도하세요.";
      document.querySelector("#welcome small").hidden = true;
      const retry = document.getElementById("start");
      retry.textContent = "다시 불러오기";
      retry.onclick = () => window.location.reload();
      throw error;
    }
  }
}
