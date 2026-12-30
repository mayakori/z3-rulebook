import { $, $$ } from "./common.js";

// One controller owns tab selection. Personal records stay in their own modules.
export function installLibraryTabs(changed) {
  const tabs = $$("#library-tabs [role=tab]");
  const library = $("#library");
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
