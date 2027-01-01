import { expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { mount, find } from "./fixture.js";

const entry=readFileSync(resolve(import.meta.dirname,"../../src/workspace-page.js"),"utf8");
// Execute the entry point with only import() substituted. A rejected module
// fetch happens before the workspace can register a single event handler.
function launch({failure, type="navigate", dev=true, initialized=false, settings=false}={}) {
  const doc=document.implementation.createHTMLDocument();
  doc.body.innerHTML=`<main id="rg-workbench"><div class="rg-window">
    <button id="choose"></button><section id="welcome"><div class="opening">
      <h1></h1><p></p><button id="start"></button><small></small>
    </div></section><div id="settings-sheet"><button data-close-settings></button></div>
  </div></main>`;
  if (initialized) doc.querySelector("#choose").onclick=vi.fn();
  const location={href:"http://127.0.0.1:1421/workspace.html",reload:vi.fn()};
  const env={location,performance:{getEntriesByType:()=>[{type}]},
    __RULEGRAPH_SETTINGS__:settings,__RULEGRAPH_DEV_TITLE__:dev ? "D02-A" : undefined};
  const settingsClient=vi.fn();
  const load=vi.fn(async path=>{
    if (failure) throw failure;
    if (path==="./workspace.js") doc.querySelector("#choose").onclick=vi.fn();
    return {settingsClient,installShortcutEditor:vi.fn()};
  });
  const done=runInNewContext("(async()=>{"+entry.replaceAll("import(","load(")+"\n})()",
    {window:env,document:doc,URL,load,TypeError});
  return {done,load,doc,settingsClient,reload:location.reload};
}
const fetchError=()=>new TypeError("Failed to fetch dynamically imported module: http://127.0.0.1:1421/workspace.js");

test("D02 initial workspace fetch failure gets one fresh navigation and a usable manual recovery",async()=>{
  const first=launch({failure:fetchError()});
  await first.done;
  expect(first.load.mock.calls).toEqual([["./workspace.js"]]);
  expect(first.reload).toHaveBeenCalledOnce();
  const recovered=launch({type:"reload"});
  await recovered.done;
  expect(recovered.reload).not.toHaveBeenCalled();
  expect(recovered.doc.querySelector("#choose").onclick).toBeTypeOf("function");
  const error=fetchError(), failed=launch({type:"reload",failure:error});
  await expect(failed.done).rejects.toBe(error);
  expect(failed.reload).not.toHaveBeenCalled();
  expect(failed.doc.querySelector("#start").textContent).toContain("다시");
  failed.doc.querySelector("#start").click();
  expect(failed.reload).toHaveBeenCalledOnce();
});

test("D02 workspace startup recovery excludes other modules active work and settings",async()=>{
  for (const options of [
    {dev:false}, {initialized:true}, {settings:true},
    {failure:new TypeError("failed to initialize graph")},
    {failure:new SyntaxError("unexpected token")},
    {failure:new TypeError("Failed to fetch dynamically imported module: http://127.0.0.1:1422/workspace.js")},
    {failure:new TypeError("Failed to fetch dynamically imported module: http://127.0.0.1:1421/palette.js")},
  ]) {
    const failure=options.failure || fetchError();
    const attempt=launch({...options,failure});
    await expect(attempt.done).rejects.toBe(failure);
    expect(attempt.reload).not.toHaveBeenCalled();
  }
  const settings=launch({settings:true});
  await settings.done;
  expect(settings.load.mock.calls).toEqual([["./shortcut-settings.js"],["./settings-window.js"]]);
  expect(settings.settingsClient).toHaveBeenCalledOnce();
});

const ipc = mount("workspace.html", "main");
test("worktree title and native zoom survive a change of Vite port", async () => {
  const task = "F13 단축키 설정";
  vi.stubGlobal("__RULEGRAPH_DEV_TITLE__", task);
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [F13 단축키 설정 · 1421]");
  let folder = "공통 폴더";
  const zoom = "rulegraph.preview.appZoom.v1";
  localStorage.setItem(zoom, "80");
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "dev_zoom") return 130;
    if (cmd === "choose_folder")
      return {
        project: folder,
        folder,
        watching: true,
        revision: 1,
        docs: [],
        warnings: [],
        report: { state: "none", issues: [], checks: {} },
      };
    return null;
  });
  await import("../../src/workspace.js");
  expect(document.title).toBe(task);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 130 }));
  expect(localStorage.getItem(zoom)).toBe("130");
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe(folder));
  expect(document.title).toBe(task);
  folder = "다른 데이터";
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe(folder));
  expect(document.title).toBe(task);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", ctrlKey: true }));
  await vi.waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 140, persist: true }),
  );
  expect(localStorage.getItem(zoom)).toBe("140");
});
