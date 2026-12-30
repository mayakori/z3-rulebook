import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const html = document.body.innerHTML;
const selected = (folder, project) => ({
  folder, project, revision: 1, docs: [], warnings: [], watching: true,
  report: { state: "none", message: "결과 없음", issues: [], checks: {} },
});

async function boot(restore) {
  vi.resetModules();
  document.body.innerHTML = html;
  vi.stubGlobal("__RULEGRAPH_SESSION_ID__", "a4c2d141-9d48-452b-be3b-ce2ca2a65b51");
  vi.stubGlobal("__RULEGRAPH_RESTORE__", restore);
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "refresh_folder") return selected("발전 설비", "first");
    if (cmd === "choose_folder") return selected("재료", "second");
    throw Error("Unexpected IPC " + cmd);
  });
  await import("../../src/workspace.js");
}

test("F04 ordinary launch keeps original folder controls and no session menu", async () => {
  await boot(undefined);
  expect(find("#welcome").hidden).toBe(false);
  expect(find("#start").textContent).toContain("데이터 폴더 열기");
  expect(find("#choose").textContent).toContain("폴더 열기");
  expect(find("#file-menu, #new-session, #quit-all, #recent-sessions")).toBeNull();
  expect(ipc).not.toHaveBeenCalled();
  find("#start").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe("재료"));
  expect(ipc.mock.calls[0]).toEqual(["choose_folder", {}]);
});

test("F04 restore reads native selection then changes the same window", async () => {
  await boot({ opened: true });
  await vi.waitFor(() => expect(find("#folder").textContent).toBe("발전 설비"));
  expect(find("#choose").textContent).toContain("폴더 변경");
  expect(find("#work").hidden).toBe(false);
  expect(find("#rg-lib [data-list]")).toBeNull();
  expect(find("#rg-lib .hint").textContent).toContain("등록된 노드가 없습니다.");
  expect(find("#elements-tab").textContent).toBe("요소");
  expect(ipc.mock.calls[0]).toEqual(["refresh_folder", { project: "", revision: 0, force: false }]);
  const run = window.__RULEGRAPH_SESSION_ID__;
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe("재료"));
  expect(window.__RULEGRAPH_SESSION_ID__).toBe(run);
  expect(ipc.mock.calls[1]).toEqual(["choose_folder", {}]);
  ipc.mockResolvedValueOnce(null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  expect(find("#folder").textContent).toBe("재료");
});

test("F04 failed restore leaves the original picker available", async () => {
  await boot({ error: "발전 설비 · 데이터 폴더가 없습니다." });
  expect(find("#status").textContent).toContain("발전 설비");
  expect(find("#welcome").hidden).toBe(false);
  expect(ipc).not.toHaveBeenCalled();
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe("재료"));
  expect(find("#status").textContent).toBe("");
});
