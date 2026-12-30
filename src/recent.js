import { $, $$, e, ic, shortcuts } from "./common.js";
import { art } from "./project.js";

const LIMIT = 200;
const blank = () => ({ version: 1, paused: false, items: [] });
export function recordVisit(model, id, at = Date.now()) {
  if (model.paused) return model;
  return { ...model, items: [{ id, at }, ...model.items.filter((v) => v.id !== id)].slice(0, LIMIT) };
}

// Only the main window owns the profile writer. Each open has its own project
// token, including a reopen of the same folder in a different session.
export function installRecent({ current, blocked, notice, showContentDialog }) {
  const panel = $("#recent-panel"),
    rows = $("#recent-rows"),
    tab = $("#recent-tab");
  const menu = $("#recent-menu"),
    confirm = $("#recent-confirm");
  let channel,
    model = blank(),
    readOnly = false;
  let confirmed = new Set();
  function fit() {
    if (!rows.clientWidth || panel.hidden) return;
    const links = $$("[data-visit-id]:enabled");
    links.forEach((b) => b.classList.remove("no-time"));
    const range = document.createRange();
    const tight = links.filter((b) => {
      const label = b.querySelector(".entry-name");
      range.selectNodeContents(label);
      return range.getBoundingClientRect().width > label.getBoundingClientRect().width;
    });
    tight.forEach((b) => b.classList.add("no-time"));
  }
  new ResizeObserver(fit).observe(rows);
  document.fonts?.ready.then(fit);
  function render() {
    const { index, catalog, writer } = current();
    const { items, paused } = model;
    tab.title = `최근 방문 ${items.length}건${paused ? " · 저장 중지" : ""}${readOnly ? "" : " · 우클릭으로 관리"}`;
    $("#recent-pause").textContent = paused ? "저장 재개" : "저장 중지";
    $("#recent-erase").disabled = !items.length;
    $("#recent-status").innerHTML = readOnly
      ? "저장 파일 확인 필요 · 읽기 전용"
      : (paused ? '저장 중지 중 <button id="recent-resume">저장 재개</button>' : "") +
        (writer ? "" : "<small>이번 창에서만 유지</small>");
    const conflicts = new Set(catalog.docs.filter((d) => d.conflict).map((d) => d.id));
    const scroll = rows.scrollTop;
    rows.innerHTML =
      items
        .map(({ id, at }) => {
          const doc = index.byId.get(id);
          const name = doc?.name || id;
          const unavailable = conflicts.has(id) ? "ID 충돌" : doc ? "" : catalog.incompleteScan ? "확인 필요" : "삭제됨";
          const date = new Date(at),
            elapsed = Math.floor((Date.now() - at) / 86400000);
          const time =
            elapsed > 0
              ? elapsed + "일 전"
              : date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
          const info = e(
            [name, doc?.file, unavailable, date.toLocaleString("ko-KR")].filter(Boolean).join(" · "),
          );
          const icon = doc?.kind === "node" ? art(doc) : ic("page");
          return `<div class="rg-lib-row visit-row">
        <button class="rg-lib-item" data-visit-id="${e(id)}" title="${info}" aria-label="${info}" ${unavailable ? "disabled" : ""}>
          ${icon}<span class="entry-name">${e(name)}</span><small>${unavailable || time}</small>
        </button>
        ${readOnly ? "" : `<button class="visit-remove" data-visit-remove="${e(id)}" aria-label="${e(name)} 최근 방문에서 삭제" title="최근 방문에서 삭제">${ic("close")}</button>`}
      </div>`;
        })
        .join("") ||
      '<p class="visit-empty">최근 방문이 없습니다. ' +
        (paused ? "저장을 재개하면 새로 연 문서가 표시됩니다." : "세부 문서를 열면 여기에 표시됩니다.") +
        "</p>";
    fit();
    rows.scrollTop = scroll;
  }
  function update(value) {
    if (readOnly || value === model) return;
    model = value;
    current().writer?.edit("visits", value);
    render();
  }
  function closeMenu(focus = false) {
    menu.hidden = true;
    tab.setAttribute("aria-expanded", "false");
    if (focus) tab.focus({ preventScroll: true });
  }
  function pause() {
    closeMenu(true);
    update({ ...model, paused: !model.paused });
  }
  function openMenu(ev) {
    ev.preventDefault();
    if (readOnly || blocked()) return;
    if (panel.hidden) tab.click();
    menu.hidden = false;
    tab.setAttribute("aria-expanded", "true");
    $("#recent-pause").focus({ preventScroll: true });
  }
  tab.addEventListener("contextmenu", openMenu);
  tab.addEventListener("keydown", ev => {
    if (shortcuts.widgetBlocked(ev)) return;
    if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) openMenu(ev);
  });
  tab.addEventListener("click", () => closeMenu());
  window.addEventListener("blur", () => closeMenu());
  menu.onkeydown = (ev) => {
    if (ev.key === "Escape" || ev.key === "Tab") {
      ev.preventDefault();
      closeMenu(true);
    }
    if (["ArrowUp", "ArrowDown"].includes(ev.key) && !$("#recent-erase").disabled) {
      ev.preventDefault();
      $(ev.target.id === "recent-erase" ? "#recent-pause" : "#recent-erase").focus();
    }
  };
  for (const type of ["pointerdown", "focusin"])
    document.addEventListener(type, (ev) => {
      if (!menu.hidden && !menu.contains(ev.target)) closeMenu();
    });
  $("#recent-pause").onclick = pause;
  $("#recent-status").onclick = (ev) => {
    if (ev.target.id === "recent-resume") pause();
  };
  $("#recent-erase").onclick = () => {
    closeMenu(true);
    // A reader may open or revisit a document during the confirmation.
    // Immutable rows let us erase exactly the visits the user saw.
    confirmed = new Set(model.items);
    $("#recent-dialog-title").textContent = `최근 방문 ${confirmed.size}건을 삭제할까요?`;
    showContentDialog(confirm);
  };
  confirm.onclose = () => { if (!confirm.open) confirmed.clear(); };
  $("#recent-cancel").onclick = () => confirm.close();
  $("#recent-clear").onclick = () => {
    const items = model.items.filter(row => !confirmed.has(row));
    confirm.close();
    update({ ...model, items });
    tab.focus();
  };
  rows.onclick = (ev) => {
    if (blocked()) return;
    const button = ev.target.closest("button");
    if (!button) return;
    const { visitId, visitRemove } = button.dataset;
    if (visitRemove) {
      const i = model.items.findIndex((v) => v.id === visitRemove);
      update({ ...model, items: model.items.filter((v) => v.id !== visitRemove) });
      const next = rows.children[Math.min(i, model.items.length - 1)];
      (next?.querySelector("button:enabled") || tab).focus({ preventScroll: true });
      return;
    }
    const doc = current().index.byId.get(visitId);
    if (!doc || button.disabled) return;
    void shortcuts.commands.run("document.open", { id: visitId, node: doc.kind === "node" });
  };
  function bind(data, reset) {
    if (reset) {
      channel?.close();
      closeMenu();
      if (confirm.open) confirm.close();
      model = data.personal?.visits || blank();
      readOnly = !!data.personal?.visitsReadOnly;
      if (typeof BroadcastChannel !== "undefined") {
        const key = data.project;
        channel = new BroadcastChannel("rulegraph.visits." + key);
        channel.onmessage = ({ data: message }) => {
          const { catalog, index } = current();
          if (catalog?.project !== key || !index.byId.has(message?.id) || message.type !== "visit")
            return;
          if (readOnly) return notice("최근 방문 파일을 확인하세요.");
          update(recordVisit(model, message.id));
        };
      }
    }
    render();
  }
  window.addEventListener("pagehide", () => channel?.close(), { once: true });
  return { bind };
}
