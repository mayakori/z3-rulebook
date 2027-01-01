import { fadingNotice } from "./fading-notice.js";

// The graph's zoom and history are separate from this WebView preference.
const storageKey = "rulegraph.preview.appZoom.v1";
const min = 50, max = 200, step = 10;

// Installed windows share only a live project's zoom. The main view owns
// the settings write, including edits initiated in a bound reader.
let bind, wait, retrySave;
export let zoomSaveFailed = false;
export function retryZoomSave() { return retrySave?.(); }
let setPercent, readPercent;
let stageZoom;
export function setZoomEditor(handler) { stageZoom = handler; }
export function currentZoom() { return readPercent?.() ?? 100; }
export async function changeZoom(percent) {
  if (savedPercent(percent) !== percent || !setPercent) throw Error("INVALID_REQUEST");
  await setPercent(percent);
  if (currentZoom() !== percent) throw Error("APPLY_UNCONFIRMED");
}
export function bindFolderZoom(project, zoom, save) {
  if (zoom != null) bind?.(project, zoom, save);
}
export function waitForZoom() {
  return wait?.();
}

function savedPercent(value) {
  const n = Number(value);
  return n >= min && n <= max && n % step === 0 ? n : 100;
}

export function installAppZoom(root, commands) {
  const dev = Boolean(window.__RULEGRAPH_DEV_SUFFIX__);
  const devOwner = dev && window.__TAURI__.window.getCurrentWindow().label === "main";
  const installed = !dev && root.matches(".workspace, .article");
  const live = installed && window.__RULEGRAPH_SESSION_ID__ &&
    "session." + window.__RULEGRAPH_SESSION_ID__;
  const owner = live && root.matches(".workspace") && !window.__RULEGRAPH_SETTINGS__;
  let channel, current, saveZoom;
  const badge = document.createElement("span");
  badge.className = "rg-app-zoom";
  badge.setAttribute("role", "status");
  badge.hidden = true;
  root.appendChild(badge);
  const feedback = fadingNotice(badge);
  let disposed = false;
  function show(message) {
    if (disposed) return;
    badge.textContent = message;
    feedback.show(1300);
  }

  let percent = 100;
  readPercent = () => percent;
  setPercent = (value) => {
    pending = pending.then(() => apply(value, true));
    return pending;
  };
  function saved(ok) {
    if (disposed || zoomSaveFailed === !ok) return;
    zoomSaveFailed = !ok;
    window.dispatchEvent(new Event("app-zoom-save"));
  }
  async function persistDevZoom() {
    if (disposed) return;
    try {
      await window.__TAURI__.core.invoke("save_dev_zoom", {percent});
      saved(true);
    } catch { saved(false); }
  }
  retrySave = () => {
    if (devOwner && zoomSaveFailed)
      pending = pending.then(() => zoomSaveFailed && persistDevZoom());
    return pending;
  };
  async function apply(next, local) {
    if (disposed) return;
    if (next !== percent) {
      try {
        const request = { percent: next };
        if (devOwner && local) request.persist = true;
        const persisted = await window.__TAURI__.core.invoke("set_app_zoom", request);
        if (request.persist) saved(persisted !== false);
      } catch {
        show("앱 배율을 변경하지 못했습니다.");
        return;
      }
      percent = next;
      document.documentElement.style.setProperty("--app-zoom", String(percent / 100));
      window.dispatchEvent(new CustomEvent("app-zoom-changed", { detail: percent }));
      window.dispatchEvent(new Event("app-zoom"));
    }
    if (local && !disposed) {
      show(`앱 배율 ${percent}%`);
      if (installed) {
        saveZoom?.(percent);
        channel?.postMessage(percent);
        return;
      }
      try {
        localStorage.setItem(storageKey, String(percent));
      } catch {
        // The current window still zooms in a read-only profile.
      }
    }
  }

  // Sequence rapid key presses using the last successfully applied value.
  let receivedZoom = false;
  async function restore() {
    if (installed) return;
    // Browser storage is scoped to the port. The worktree survives a port change.
    let previous;
    try {
      previous = localStorage.getItem(storageKey);
    } catch {
      // A window can still use the native value without browser storage.
    }
    const saved = dev ? await window.__TAURI__.core.invoke("dev_zoom").catch(() => null) : null;
    if (receivedZoom || disposed) return;
    // Only the main window primes a reused port. A late reader must never
    // broadcast its startup value over a newer change from another window.
    if (saved != null && devOwner) {
      try {
        if (localStorage.getItem(storageKey) === previous && previous !== String(saved))
          localStorage.setItem(storageKey, String(saved));
      } catch {
        // Native persistence is independent of browser storage.
      }
    }
    const value = dev && !devOwner ? previous ?? saved : saved ?? previous;
    await apply(savedPercent(value), false);
  }
  let pending = restore();
  wait = () => pending;
  bind = (project, zoom, save) => {
    if (!installed || disposed) return;
    if (current === project) {
      // A personal.apply reload replaces the main writer without changing the token.
      if (save) {
        saveZoom = save;
        pending = pending.then(async () => {
          if (current !== project || disposed) return;
          await apply(savedPercent(zoom), false);
          channel?.postMessage(percent);
        });
      }
      return;
    }
    current = project;
    saveZoom = save;
    channel?.close();
    if (window.BroadcastChannel) {
      channel = new BroadcastChannel("rulegraph.zoom." + project);
      channel.onmessage = ({ data }) => {
        if (data === "request" && owner && current === live)
          return pending.then(() => {
            if (!disposed && current === live) channel.postMessage(percent);
          });
        if (disposed || current !== project || data !== savedPercent(data)) return;
        pending = pending.then(() => apply(data, false));
        saveZoom?.(data);
      };
    }
    pending = pending.then(() => apply(savedPercent(zoom), false));
  };
  // An installed session without a writable profile still has live zoom.
  // A later profile binding replaces this channel with the project channel.
  if (live) {
    bind(live, 100);
    if (!owner) channel?.postMessage("request");
  }
  function receive(event) {
    if (installed || event.key !== storageKey) return;
    receivedZoom = true;
    const next = savedPercent(event.newValue);
    pending = pending.then(async () => {
      await apply(next, false);
      // A reader sends its local change through storage. Only main owns the file.
      if (devOwner && percent === next) await persistDevZoom();
    });
  }
  window.addEventListener("storage", receive);
  function change(delta) {
    pending = pending.then(() =>
      apply(delta === 0 ? 100 : Math.min(max, Math.max(min, percent + delta)), true),
    );
    return pending;
  }
  const adjust = delta => stageZoom ? stageZoom(delta) : change(delta);
  // Capture before the canvas, font slider and zoom field consume the wheel.
  function wheel(event) {
    if (!event.ctrlKey || !event.deltaY || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.altKey || event.metaKey || event.shiftKey || root.querySelector(".settings-layout")?.inert) return;
    void adjust(event.deltaY < 0 ? step : -step);
  }
  window.addEventListener("wheel", wheel, {capture:true, passive:false});
  const unregister = [
    ["app.zoomIn", "앱 확대", step],
    ["app.zoomOut", "앱 축소", -step],
    ["app.zoomReset", "앱 배율 100%로 복원", 0],
  ].map(([id, title, delta]) => commands?.register({
    id, title, repeat: true,
    allowInInput: (key) => ["ctrl+plus", "ctrl+minus", "ctrl+0"].includes(key),
    run: () => adjust(delta),
  }));
  return () => {
    disposed = true;
    channel?.close();
    for (const remove of unregister) remove?.();
    window.removeEventListener("storage", receive);
    window.removeEventListener("wheel", wheel, true);
    feedback.hide();
    badge.remove();
  };
}
