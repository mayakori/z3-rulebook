import { shortcuts } from "./common.js";

// Both the workbench and the preview use the toolbar's inline disclosure.
// Its contents remain ordinary buttons and disclosures, with no focus trap.
export function issueDropdown(toggle, panel, prepare) {
  const controls = () =>
    [...panel.querySelectorAll("button:enabled, summary")].filter((el) => {
      const container = el.matches("summary")
        ? el.parentElement.parentElement
        : el;
      return (
        !el.closest("[hidden]") && !container.closest("details:not([open])")
      );
    });

  function close(restore = false) {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (restore) toggle.focus({ preventScroll: true });
  }

  function open(focus = false) {
    if (toggle.disabled) return;
    if (panel.hidden) {
      prepare();
      panel.hidden = false;
      panel.scrollTop = 0;
      toggle.setAttribute("aria-expanded", "true");
    }
    if (focus) {
      const first = controls();
      (
        first.find((el) => el.matches(".rg-issue")) ||
        first[0] ||
        panel
      ).focus();
    }
  }

  function outside(ev) {
    if (
      !panel.hidden &&
      !panel.contains(ev.target) &&
      !toggle.contains(ev.target)
    )
      close();
  }
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("focusin", outside);
  window.addEventListener("blur", () => close());
  document.addEventListener("keydown", (ev) => {
    if (shortcuts.widgetBlocked(ev)) return;
    if (!panel.hidden && ev.key === "Escape") {
      ev.preventDefault();
      close(true);
    } else if (ev.target === toggle && ev.key === "ArrowDown") {
      ev.preventDefault();
      open(true);
    } else if (
      !panel.hidden &&
      panel.contains(ev.target) &&
      ["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)
    ) {
      ev.preventDefault();
      const rows = controls();
      const offset =
        rows.indexOf(ev.target) + (ev.key === "ArrowDown" ? 1 : -1);
      const i =
        ev.key === "Home"
          ? 0
          : ev.key === "End"
            ? rows.length - 1
            : Math.max(0, Math.min(offset, rows.length - 1));
      rows[i]?.focus();
    }
  });
  return { close, open };
}
