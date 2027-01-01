import { setZoomEditor } from "./app-zoom.js";

// Only typed session values cross windows. File ownership stays with F03.
export const defaults = Object.freeze({
  theme: "system", font: "Noto Sans KR", size: 14, snapDistance: 12,
});
export const stack = font => font === defaults.font
  ? '"Noto Sans KR", "Malgun Gothic", sans-serif'
  : '"' + font + '", "Noto Sans KR", sans-serif';

export function appearanceOf(raw) {
  return {
    ...(raw?.tray === true && {tray:true}),
    ...(raw?.snapping === false && {snapping:false}),
    theme: ["light", "dark"].includes(raw?.theme) ? raw.theme : defaults.theme,
    font: ["Malgun Gothic", "Gulim", "Segoe UI"].includes(raw?.font) ? raw.font : defaults.font,
    size: Number.isInteger(raw?.size) && raw.size >= 8 && raw.size <= 36 && raw.size % 2 === 0
      ? raw.size : defaults.size,
    snapDistance: Number.isInteger(raw?.snapDistance) && raw.snapDistance >= 1 && raw.snapDistance <= 100
      ? raw.snapDistance : defaults.snapDistance,
  };
}

export function paintAppearance(value) {
  const html = document.documentElement;
  const root = document.getElementById("rg-workbench");
  html.style.colorScheme = value.theme === "system" ? "light dark" : value.theme;
  root.style.setProperty("--font", stack(value.font));
  root.style.setProperty("--body-size", value.size + "px");
  root.toggleAttribute("data-text-size", value.size !== defaults.size);
}

// Reader snapshots contain the current session state, including unsaved edits.
// Ignore late responses for a previous project even when the folder name matches.
export function readerAppearance(shortcuts) {
  const session = window.__RULEGRAPH_SESSION_ID__;
  if (!session) return () => false;
  const channel = new BroadcastChannel("rulegraph.settings." + session);
  let project, live = false;
  setZoomEditor(delta => channel.postMessage({type:"zoom-step",project,delta}));
  // Readers share the active keymap. Only the main view may open a window.
  shortcuts.commands.register({
    id: "settings.open", title: "설정 열기",
    allowInInput:key=>key==="ctrl+,",
    enabled: () => !!project,
    run: () => channel.postMessage({ type:"reader-open-settings", project }),
  });
  channel.onmessage = ({data}) => {
    if (data.type !== "live" || data.project !== project) return;
    live = true;
    paintAppearance(appearanceOf(data.appearance));
    window.dispatchEvent(new CustomEvent("reader-appearance",{detail:data.documentTheme}));
    shortcuts.applyKeybindings(data.keybindings);
  };
  window.addEventListener("pagehide", () => channel.close(), {once:true});
  return data => {
    if (project !== data.project) {
      project = data.project;
      live = false;
      paintAppearance(appearanceOf(data.appearance));
    }
    channel.postMessage({type:"reader-ready", project});
    return live;
  };
}
