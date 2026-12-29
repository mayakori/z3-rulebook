// The graph's zoom and history are separate from this WebView preference.
const storageKey = "rulegraph.preview.appZoom.v1";
const min = 50, max = 200, step = 10;

// Installed windows share only a live project's zoom. The main view owns
// the settings write, including edits initiated in a bound reader.
let bind, wait;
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

function zoomKey(event) {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
  const { key, code } = event;
  // On Korean/US keyboards '+' is Shift + '='. Accept either form.
  if (key === "+" || key === "=" || code === "Equal" || code === "NumpadAdd") return step;
  if (event.shiftKey) return;
  if (key === "-" || code === "Minus" || code === "NumpadSubtract") return -step;
  // With Num Lock off, Numpad0 is Insert (Ctrl+Insert copies text).
  if (key === "0" || code === "Digit0") return 0;
}

export function installAppZoom(root) {
  const dev = Boolean(window.__RULEGRAPH_DEV_SUFFIX__);
  const installed = !dev && root.matches(".workspace, .article");
  let channel, current, saveZoom;
  const badge = document.createElement("span");
  badge.className = "rg-app-zoom";
  badge.setAttribute("role", "status");
  badge.hidden = true;
  root.appendChild(badge);
  let timer;
  function show(message) {
    badge.hidden = false;
    badge.textContent = message;
    clearTimeout(timer);
    timer = setTimeout(() => { badge.hidden = true; }, 1300);
  }

  let percent = 100;
  async function apply(next, local) {
    if (next !== percent) {
      try {
        const request = { percent: next };
        if (dev && local) request.persist = true;
        await window.__TAURI__.core.invoke("set_app_zoom", request);
      } catch {
        show("앱 배율을 변경하지 못했습니다.");
        return;
      }
      percent = next;
    }
    if (local) {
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
    if (receivedZoom) return;
    // Only the main window primes a reused port. A late reader must never
    // broadcast its startup value over a newer change from another window.
    if (saved != null && window.__TAURI__.window.getCurrentWindow().label === "main") {
      try {
        if (localStorage.getItem(storageKey) === previous && previous !== String(saved))
          localStorage.setItem(storageKey, String(saved));
      } catch {
        // Native persistence is independent of browser storage.
      }
    }
    await apply(savedPercent(saved ?? previous), false);
  }
  let pending = restore();
  wait = () => pending;
  bind = (project, zoom, save) => {
    if (!installed || current === project) return;
    current = project;
    saveZoom = save;
    channel?.close();
    if (window.BroadcastChannel) {
      channel = new BroadcastChannel("rulegraph.zoom." + project);
      channel.onmessage = ({ data }) => {
        if (current !== project || data !== savedPercent(data)) return;
        pending = pending.then(() => apply(data, false));
        save?.(data);
      };
    }
    pending = pending.then(() => apply(savedPercent(zoom), false));
  };
  window.addEventListener("pagehide", () => channel?.close(), { once: true });
  window.addEventListener("storage", (event) => {
    if (installed || event.key !== storageKey) return;
    receivedZoom = true;
    pending = pending.then(() => apply(savedPercent(event.newValue), false));
  });
  window.addEventListener("keydown", (event) => {
    const delta = zoomKey(event);
    if (delta === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    pending = pending.then(() =>
      apply(delta === 0 ? 100 : Math.min(max, Math.max(min, percent + delta)), true),
    );
  }, true);
}
