export function updates(section, invoke, prefs) {
  const get = key => section.querySelector("[data-" + key + "]");
  const auto = get("auto"), beta = get("beta"), checkButton = get("check");
  const install = get("install"), status = get("status"), help = document.querySelector("#help");
  let next, busy = false;
  auto.checked = prefs.get("auto") !== "off";
  beta.checked = prefs.get("beta") === "on";
  function lock(value) {
    busy = checkButton.disabled = install.disabled = beta.disabled = value;
  }
  function offer(update) {
    next = update;
    install.hidden = !update;
    if (help) {
      help.toggleAttribute("data-available", !!update);
      help.title = update ? "도움말 · 업데이트 가능" : "도움말";
    }
    if (update) {
      section.open = true;
      status.textContent = "새 버전 " + update.version + "\n" + (update.notes || "").slice(0, 2000);
    }
  }
  async function check() {
    if (busy) return;
    lock(true);
    offer(null);
    status.textContent = "공개 릴리스를 확인하고 있습니다.";
    try {
      const result = await invoke("update_check", { beta: beta.checked });
      offer(result);
      if (!result) status.textContent = "설치할 새 버전이 없습니다.";
      prefs.set("last", String(Date.now()));
    } catch (e) {
      status.textContent = String(e);
    } finally { lock(false); }
  }
  checkButton.onclick = check;
  auto.onchange = () => prefs.set("auto", auto.checked ? "on" : "off");
  beta.onchange = () => {
    prefs.set("beta", beta.checked ? "on" : "off");
    offer(null);
    status.textContent = "버전을 다시 확인하세요.";
    prefs.set("last", "0");
  };
  install.onclick = async () => {
    if (busy || !next) return;
    lock(true);
    status.textContent = "설치 파일을 내려받고 서명을 확인하고 있습니다.";
    try {
      await invoke("update_prepare", { beta: beta.checked, version: next.version, signature: next.signature });
      offer(null);
      get("cancel").hidden = false;
      status.textContent = "준비됐습니다. 작업을 저장하고 앱을 종료하면 설치합니다. 트레이 사용 시 메뉴에서 종료하세요.";
    } catch (e) {
      status.textContent = String(e);
      lock(false);
    }
  };
  get("cancel").onclick = async () => {
    try {
      await invoke("update_cancel");
      get("cancel").hidden = true;
      status.textContent = "설치 예약을 취소했습니다.";
      lock(false);
    } catch (e) { status.textContent = String(e); }
  };
  return { check, auto: async () => {
    if (prefs.get("auto") !== "off" && Date.now() - Number(prefs.get("last") || 0) >= 86400000)
      await check();
  }};
}

export async function initUpdates() {
  const invoke = window.__TAURI__.core.invoke;
  const info = await invoke("update_info");
  if (!info?.installed) return;
  const section = document.querySelector("#updates");
  section.hidden = false;
  section.querySelector("[data-current]").textContent = "v" + info.version;
  const prefix = "z3rulebook.updater.";
  const ui = updates(section, invoke, {
    get: key => localStorage.getItem(prefix + key),
    set: (key, value) => localStorage.setItem(prefix + key, value),
  });
  await ui.auto();
}
