// The graph's zoom and history are separate from this WebView preference.
const storageKey = "rulegraph.preview.appZoom.v1";
const min = 50, max = 200, step = 10;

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
        await window.__TAURI__.core.invoke("set_app_zoom", { percent: next });
      } catch {
        show("앱 배율을 변경하지 못했습니다.");
        return;
      }
      percent = next;
    }
    if (local) {
      show(`앱 배율 ${percent}%`);
      try {
        localStorage.setItem(storageKey, String(percent));
      } catch {
        // The current window still zooms in a read-only profile.
      }
    }
  }

  // Sequence rapid key presses using the last successfully applied value.
  let pending = Promise.resolve();
  try {
    pending = apply(savedPercent(localStorage.getItem(storageKey)), false);
  } catch {
    // Start at 100% if storage is unavailable.
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey) return;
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
