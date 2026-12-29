import { $, ic, e } from "./common.js";
import { invoke } from "./project.js";

// Only the installed main window receives this initialization value.
export const installed = window.__RULEGRAPH_INSTALLED__;

export function installSessions(notice) {
  const start = installed.role === "start";
  const menu = document.createElement("details");
  menu.id = "file-menu";
  menu.innerHTML =
    '<summary class="rg-tool">파일' + ic("down") + '</summary>' +
    '<div><button id="quit-all" class="rg-tool">앱 전체 종료</button></div>';
  $(".rg-worktop").prepend(menu);
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  let busy = false;
  async function request(command, args = {}) {
    menu.open = false;
    if (busy) return;
    busy = true;
    notice();
    const buttons = [$("#choose"), $("#quit-all"), ...document.querySelectorAll("#welcome button")];
    for (const button of buttons) button.disabled = true;
    try {
      await invoke(command, args);
    } catch (reason) {
      notice(String(reason));
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
    }
  }
  $("#quit-all").onclick = () => request("quit_all");
  if (!start) {
    $("#choose span").textContent = "세션 열기";
    $("#choose").title = "새 세션 만들기 또는 저장된 세션 열기";
    $("#choose").onclick = $("#start").onclick = () => request("show_start");
    const open = $("#choose").cloneNode(true);
    open.removeAttribute("id");
    open.onclick = $("#choose").onclick;
    $("#file-menu div").prepend(open);
    $("#welcome").hidden = true;
    return;
  }

  document.title = "세션 열기 — Rulegraph";
  $("#choose").hidden = $(".rg-actions").hidden = $("#help").hidden = true;
  $(".opening h1").textContent = "세션 열기";
  $(".opening p").textContent = "데이터 폴더마다 독립된 창에서 작업합니다.";
  $("#start").innerHTML = ic("folderOpen") + "저장된 세션 열기";
  $("#start").onclick = () => request("open_session");
  $("#start").insertAdjacentHTML("beforebegin",
    '<button id="new-session">' + ic("plus") + '새 세션 만들기</button>');
  $(".opening").insertAdjacentHTML("beforeend",
    '<form id="session-form" hidden>' +
    '<label>세션 이름<input id="session-name" required maxlength="120" autocomplete="off"></label>' +
    '<small>선택한 상위 폴더 안에 이 이름으로 빈 폴더를 만듭니다.</small>' +
    '<button type="button" id="cancel-session">취소</button>' +
    '<button id="create-session">상위 폴더 선택 후 만들기</button></form>' +
    '<section id="restore-errors" role="alert" hidden></section>' +
    '<section id="recent-sessions" hidden></section>');

  const form = $("#session-form");
  const name = $("#session-name");
  $("#new-session").onclick = () => {
    form.hidden = false;
    name.focus();
  };
  $("#cancel-session").onclick = () => {
    form.reset();
    form.hidden = true;
    $("#new-session").focus();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    request("create_session", { name: name.value.trim() });
  };
  let retry;
  async function refresh() {
    clearTimeout(retry);
    try {
      const { profiles, failures, restoring } = await invoke("session_list");
      if (restoring) retry = setTimeout(refresh, 400);
      const errors = $("#restore-errors");
      if (failures.length) {
        errors.hidden = false;
        errors.innerHTML = '<h2>복원하지 못한 세션</h2>' +
          failures.map((failure) => "<p>" + e(failure) + "</p>").join("");
      }
      const recent = $("#recent-sessions");
      recent.hidden = profiles.length === 0;
      recent.innerHTML = "<h2>최근 세션</h2>" + profiles.map((profile) =>
        '<button data-profile="' + e(profile.profileId) + '">' +
        ic("folderOpen") + '<strong>' + e(profile.name) + "</strong><span>" +
        e(profile.folder) + "</span></button>").join("");
    } catch (reason) {
      notice(String(reason));
    }
  }
  $("#recent-sessions").onclick = (event) => {
    const item = event.target.closest("[data-profile]");
    if (item) request("open_session", { profileId: item.dataset.profile });
  };
  window.addEventListener("focus", refresh);
  window.addEventListener("pagehide", () => clearTimeout(retry), { once: true });
  refresh();
}
