import { $, $$ } from "./common.js";

// The two primary tabs stay readable. Only replace Recent with its named
// clock icon when the three full labels would actually clip.
export function fitLibraryTabs(strip) {
  strip.classList.remove("compact-recent");
  const labels = strip.querySelectorAll("[role=tab] span");
  if ([...labels].some((label) => label.scrollWidth > label.clientWidth))
    strip.classList.add("compact-recent");
}

// One controller owns tab selection. Personal records stay in their own modules.
export function installLibraryTabs(changed) {
  const tabs = $$("#library-tabs [role=tab]");
  const library = $("#library");
  const strip = $("#library-tabs");
  const fit = () => fitLibraryTabs(strip);
  const observer = new ResizeObserver(fit);
  observer.observe(strip);
  document.fonts?.ready.then(fit);
  window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
  function show(selected, reset = false) {
    for (const tab of tabs) {
      const active = selected === tab;
      tab.tabIndex = active ? 0 : -1;
      tab.setAttribute("aria-selected", String(active));
      const panel = document.getElementById(tab.getAttribute("aria-controls"));
      if (panel.id !== "rg-lib") panel.hidden = !active;
    }
    library.classList.toggle("show-favorites", selected.id === "favorites-tab");
    library.classList.toggle("show-recent", selected.id === "recent-tab");
    if (!reset) {
      changed(selected.id);
      selected.focus({ preventScroll: true });
    }
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => show(tab);
    tab.onkeydown = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const n = tabs.length;
      const to = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[event.key];
      if (tabs[to]) {
        event.preventDefault();
        show(tabs[to]);
      }
    };
  });
  return { reset: () => show(tabs[0], true) };
}
