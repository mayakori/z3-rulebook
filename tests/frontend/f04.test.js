import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const layout = document.body.innerHTML;
async function boot(role, restoring = false) {
  vi.resetModules();
  document.body.innerHTML = layout;
  vi.stubGlobal("__RULEGRAPH_INSTALLED__", { role, name: "발전 설비" });
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "session_list" && restoring) {
      restoring = false;
      return { profiles: [], failures: [], restoring: true };
    }
    if (cmd === "session_list") return {
      profiles: [{ profileId: "a", name: "<발전량>", folder: "D:/A" }],
      failures: ["재료 · 데이터 폴더가 없습니다."],
    };
    if (cmd === "refresh_folder") return {
      folder: "A", watching: true, project: "run", revision: 1, docs: [],
      warnings: [], report: { state: "none", message: "결과 없음", issues: [], checks: {} },
    };
    return null;
  });
  await import("../../src/workspace.js");
}

test("F04 active start receives late restore failures without refocus", async () => {
  await boot("start", true);
  await vi.waitFor(() => expect(find("#restore-errors").textContent).toContain("재료"), {
    timeout: 1500,
  });
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["session_list", "session_list"]);
});

test("F04 empty start only fetches recent profiles and restore errors", async () => {
  await boot("start");
  await vi.waitFor(() => expect(find("#welcome").textContent).toContain("저장된 세션 열기"));
  expect(find("#welcome").textContent).toContain("새 세션 만들기");
  expect(find("#welcome").textContent).toContain("재료 · 데이터 폴더가 없습니다.");
  expect(find("[data-profile]").textContent).toContain("<발전량>");
  expect(find("[data-profile]").textContent).toContain("D:/A");
  expect(find("#work").hidden).toBe(true);
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["session_list"]);
  find("#new-session").click();
  find("#session-name").value = "새 작업";
  find("#cancel-session").click();
  expect(ipc).toHaveBeenCalledTimes(1);
  find("[data-profile]").click();
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("open_session", { profileId: "a" }));
  await vi.waitFor(() => expect(find("#start").disabled).toBe(false));
  find("#start").click();
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("open_session", {}));
  await vi.waitFor(() => expect(find("#new-session").disabled).toBe(false));
  find("#new-session").click();
  find("#session-name").value = "재료";
  find("#create-session").click();
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("create_session", { name: "재료" }));
});

test("F04 installed workspace opens a separate session without switching its folder", async () => {
  await boot("session");
  await vi.waitFor(() => expect(find("#work").hidden).toBe(false));
  expect(find("#folder").textContent).toBe("발전 설비");
  expect(find("#count").textContent).toBe("0");
  expect(find("#choose").textContent).toContain("세션 열기");
  find("#choose").click();
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("show_start", {}));
  expect(ipc.mock.calls.some(([cmd]) => cmd === "choose_folder")).toBe(false);
  expect(find("#work").hidden).toBe(false);
  expect(find("#quit-all").textContent).toContain("앱 전체 종료");
  await vi.waitFor(() => expect(find("#quit-all").disabled).toBe(false));
  find("#quit-all").click();
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("quit_all", {}));
});

test("F04 rename only updates the current session title after confirmation", async () => {
  await boot("session");
  await vi.waitFor(() => expect(find("#work").hidden).toBe(false));
  const dialog = find("#rename-session");
  expect(dialog).not.toBeNull();
  dialog.showModal = vi.fn();
  dialog.close = vi.fn();
  find("#rename").click();
  expect(dialog.showModal).toHaveBeenCalledOnce();
  find("#display-name").value = "발전량";
  expect(find("#folder").textContent).toBe("발전 설비");
  find("#save-name").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe("발전량"));
  expect(document.title).toBe("발전량 — Rulegraph");
  expect(ipc).toHaveBeenCalledWith("rename_session", { name: "발전량" });
  expect(find("#work").hidden).toBe(false);
});
