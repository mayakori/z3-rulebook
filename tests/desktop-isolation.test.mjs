// A real launcher + Vite, with a windowless Node stand-in for cargo and the app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { launch, lockWorktree, serve } from "../src-tauri/dev.mjs";
import testEnvironment from "./ci/native/environment.cjs";

test("restored pages belong to their native processes regardless of arrival order", async () => {
  const { ownedPages } = await import("./ci/native/webview.cjs");
  await mkdir(resolve(import.meta.dirname, "../.harness"), { recursive: true });
  const dir = await mkdtemp(resolve(import.meta.dirname, "../.harness/owners-"));
  try {
    const host = "11111111-1111-4111-8111-111111111111";
    const child = "22222222-2222-4222-8222-222222222222";
    const persist = (sessionId, pid) =>
      writeFile(resolve(dir, sessionId + ".json"), JSON.stringify({ sessionId, pid }));
    const lookup = (pages, owners) => ownedPages(pages, owners, dir, async page => page);
    await persist(child, 42);
    assert.equal(await lookup([child], [41]), undefined);
    assert.equal(await lookup([child, host], [41, 42]), undefined);
    await persist(host, 41);
    assert.deepEqual(await lookup([child, host], [41]), [{ page:host, id:host }]);
    assert.deepEqual(await lookup([child, host], [41, 42]), [
      { page:host, id:host }, { page:child, id:child },
    ]);
    assert.equal(await lookup([child, child], [41, 42]), undefined);
    assert.equal(await lookup(["../bad"], [41]), undefined);
    await persist(child, 41);
    assert.equal(await lookup([child, host], [41, 42]), undefined);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("WebView startup rejects stalled or late results and keeps monitoring creation errors", async () => {
  const { waitForView } = await import("./ci/native/webview.cjs");
  let calls = 0;
  const stalled = () => { calls++; return new Promise(() => {}); };
  await assert.rejects(waitForView("hung", stalled, 60, 5, () => {}), /hung after/);
  assert.equal(calls, 1);
  await assert.rejects(waitForView("late", async () => {
    await sleep(80);
    return true;
  }, 35, 5, () => {}), /late after/);
  let checks = 0;
  await assert.rejects(waitForView("marker", stalled, 1000, 5, () => {
    if (++checks === 2) throw Error("WebView creation failed");
  }), /WebView creation failed/);
  assert.equal(calls, 2);
  let ready = false;
  assert.equal(await waitForView("ready", () => {
    if (ready) return 42;
    ready = true;
    return false;
  }, 1000, 5, () => {}), 42);
});

test("WebView creation diagnostics identify the failing host without raw messages", async () => {
  const { checkWebview } = await import("./ci/native/webview.cjs");
  await mkdir(resolve(import.meta.dirname, "../.harness"), { recursive: true });
  const dir = await mkdtemp(resolve(import.meta.dirname, "../.harness/webview-"));
  try {
    checkWebview(dir);
    const file = resolve(dir, "webview-error.json");
    await writeFile(file, JSON.stringify({pid:123, hresult:"0x80070057", extra:"private"}));
    assert.throws(() => checkWebview(dir), {message:"WebView creation failed (PID 123, HRESULT 0x80070057)"});
    await writeFile(file, JSON.stringify({pid:321, hresult:"private"}));
    assert.throws(() => checkWebview(dir), {message:"WebView creation failed (PID 321, HRESULT unknown)"});
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("a lost restored HWND cannot hide the first failure or strand the CDP driver", async () => {
  const { withInstalledHosts, spawnInstalled } = await import("./ci/native/lifetime.cjs");
  let references = 0;
  const start = (exe, args, options) => {
    assert.equal(exe, "sample.exe");
    assert.deepEqual(args, []);
    assert.equal(options.stdio, "ignore");
    assert.equal(options.windowsHide, true);
    references++;
    return { pid: 71, unref() { references--; } };
  };
  assert.equal(spawnInstalled(start, "sample.exe", "base", {}).pid, 71);
  assert.equal(references, 0);
  const calls = [];
  const host = (id) => ({
    processHandle: id,
    browser: { isConnected: () => true, close: async () => calls.push("cdp" + id) },
  });
  await assert.rejects(withInstalledHosts(
    async (tracked) => {
      tracked.push(host(1), host(2));
      throw Error("two restored windows timed out");
    },
    ({ processHandle }) => {
      if (processHandle === 1) throw Error("desktop name inaccessible");
      calls.push("window" + processHandle);
    },
    (handle) => calls.push("handle" + handle),
  ), /two restored windows timed out.*desktop name inaccessible/);
  assert.deepEqual(calls.sort(), ["cdp1", "cdp2", "handle1", "handle2", "window2"]);
  await assert.rejects(withInstalledHosts(
    async (tracked) => tracked.push(host(3)),
    () => { throw Error("unverified owner"); },
    () => {},
  ), /unverified owner/);
});

test("server shutdown distinguishes port reuse from the original instance", async () => {
  const { serverRelease } = await import("./ci/native/lifetime.cjs");
  const id = "156a7cd7-5057-43d8-b7a3-99dfbdc8818e";
  const peer = "a66ce7da-4cb1-44c1-8d3c-5946ad183de1";
  const fail = (code) => async () => {
    throw Object.assign(new Error("fetch failed"), { cause: { code } });
  };
  assert.equal(await serverRelease(id, fail("ECONNREFUSED")), "closed");
  assert.equal(await serverRelease(id, async () => peer), "reused");
  await assert.rejects(serverRelease(id, async () => id));
  await assert.rejects(serverRelease(id, async () => "not a Rulegraph server"));
  await assert.rejects(serverRelease(undefined, async () => peer));
  await assert.rejects(serverRelease(id, fail("ETIMEDOUT")));
  await assert.rejects(serverRelease(id, fail("ECONNRESET")));
});

test("a new server's response time is separate from original process release", async () => {
  const { releaseEvidence } = await import("./ci/native/lifetime.cjs");
  const id = "156a7cd7-5057-43d8-b7a3-99dfbdc8818e";
  let clock = 10800;
  const check = (remaining) => releaseEvidence(remaining, 1000, id, async () => {
    clock += 400;
    return "a66ce7da-4cb1-44c1-8d3c-5946ad183de1";
  }, () => clock);
  assert.deepEqual(await check([]), { elapsed: 9800, server: "reused", serverCheckMs: 400 });
  assert.deepEqual(await check([[8, "node.exe"]]), {
    elapsed: 10200, server: "unverified", serverCheckMs: 0,
  });
  assert.equal((await check([])).elapsed, 10200);
});

test("isolated drive checks require every visible type to be known", async () => {
  const { remoteDriveCount } = await import("./ci/native/lifetime.cjs");
  assert.equal(remoteDriveCount(0, () => 3), null);
  for (const unknown of [0, 1, 7]) {
    assert.equal(remoteDriveCount(5, (root) => root === "C:\\" ? unknown : 3), null);
  }
  assert.equal(remoteDriveCount(5, () => 3), 0);
  assert.equal(remoteDriveCount(4 | (1 << 25), (root) => root === "Z:\\" ? 4 : 3), 1);
});

test("an exited generation is distinguished from two live app images", async () => {
  const { currentImage } = await import("./ci/native/lifetime.cjs");
  const first = { Id: 1, HasExited: true };
  const second = { Id: 2, HasExited: false };
  assert.deepEqual(
    currentImage([first, second], (id) => id === 2),
    second,
  );
  assert.throws(() => currentImage([first, second], () => true));
  assert.throws(() => currentImage([{ ...first, HasExited: false }, second], () => true));
  assert.throws(() => currentImage([{ Id: 1 }, second], () => false));
});

test("a missing profile is excused only after that WebView process exits", async () => {
  const { profiles } = await import("./ci/native/lifetime.cjs");
  const ok = { pid: 1, profile: true, readable: true };
  const gone = { pid: 2, profile: false, readable: false };
  assert.deepEqual(
    profiles([ok, gone], (pid) => pid === 1),
    [ok],
  );
  assert.throws(() => profiles([ok, gone], () => true));
  assert.throws(() => profiles([ok, { ...gone, readable: true }], () => false));
  assert.throws(() => profiles([gone], () => false));
});

test("app startup waits share one deadline independent of interaction timeouts", async () => {
  const { left } = await import("./ci/native/lifetime.cjs");
  assert.equal(left(1000, 30000, 17600), 13400);
  assert.equal(left(1000, 30000, 30999), 1);
  assert.throws(() => left(1000, 30000, 31000));
});

test("reader ownership survives a temporary title change", async () => {
  const { default: readers } = await import("./ci/native/reader-handles.cjs");
  const list = [
    { h: 1, cls: "Tauri Window", title: "main" },
    { h: 2, cls: "Tauri Window", title: "", visible: false },
    { h: 3, cls: "Tauri Window", title: "출력 상한 — Rulegraph", visible: true },
    { h: 4, cls: "Chrome_WidgetWin_0", title: "" },
  ];
  assert.deepEqual(
    readers(list, 1, String).map((w) => w.h),
    [2, 3],
  );
});

test("a listener retained below the board is counted", async () => {
  const { default: counts } = await import("./ci/native/listeners.cjs");
  const cdp = {
    async send(method, params) {
      if (method === "Runtime.evaluate") return { result: { objectId: params.expression } };
      if (method === "DOMDebugger.getEventListeners") {
        const nested = params.objectId === "document" && params.depth === -1;
        const event = { type: "click", scriptId: "12", lineNumber: 1, columnNumber: 7, useCapture: false };
        return { listeners: nested ? [event, event] : [] };
      }
      assert.equal(method, "Runtime.releaseObject");
    },
  };
  assert.deepEqual(Object.values(await counts(cdp)), [2]);
});

test("a recycled parent PID cannot claim an older process or its descendants", async () => {
  const { default: ownedProcesses } = await import("./ci/native/ownership.cjs");
  const root = { pid: 10, parent: 1, created: "133000000000000000" };
  const webview = { pid: 20, parent: 10, created: "133000000000000090" };
  const current = { pid: 30, parent: 20, created: webview.created };
  // An unrelated process outlived the original owner of PID 20. Its child
  // may itself be newer than the test. Neither belongs to the new owner.
  const old = { pid: 40, parent: 20, created: "133000000000000080" };
  const orphan = { pid: 50, parent: 40, created: "133000000000000140" };
  const snapshot = [orphan, old, current, webview, root];
  assert.deepEqual(
    ownedProcesses(snapshot, 10)
      .map((p) => p.pid)
      .sort(),
    [10, 20, 30],
  );
  assert.throws(() => ownedProcesses([root, { ...webview, created: null }], 10));
  assert.throws(() => ownedProcesses([webview], 10));
});

test("test marker paths cannot be inherited across applications", () => {
  const parent = { RULEGRAPH_CI_HOLD: "private", rulegraph_ci_data_root: "untrusted", KEEP: "ok" };
  const fresh = testEnvironment(parent, "data");
  assert.deepEqual(fresh, { RULEGRAPH_CI_DATA_ROOT: "data", KEEP: "ok" });
  const controlled = testEnvironment(parent, "data", "under-test");
  assert.equal(controlled.RULEGRAPH_CI_HOLD, "under-test");
  assert.equal(parent.RULEGRAPH_CI_HOLD, "private");
});

const root = resolve(import.meta.dirname, "..");
const launcher = new URL("../src-tauri/dev.mjs", import.meta.url).href;
const base = await readFile(resolve(root, "src-tauri/tauri.conf.json"), "utf8");
const fakeCargo = `
  const { spawn } = require("node:child_process");
  const { readFileSync, existsSync } = require("node:fs");
  setTimeout(() => process.exit(1), 45000).unref();
  const config = JSON.parse(readFileSync(process.argv[4]));
  const { CARGO_TARGET_DIR, GAMERULES_DATA_DIR, WEBVIEW2_USER_DATA_FOLDER, TEMP, GAMERULES_DEV_TITLE } = process.env;
  function boot() {
    const app = spawn(process.execPath, ["-e",
      "process.stdin.once('data', message => process.exit(message.toString()==='close' ? 0 : 7)); setTimeout(() => process.exit(1), 50000)"
    ], { windowsHide: true });
    const watch = setInterval(() => {
      if (!app.stdin.writableEnded && existsSync("finish")) {
        const request = readFileSync("finish", "utf8");
        if (request) app.stdin.end(request);
      }
    }, 50);
    app.once("exit", (code, signal) => {
      clearInterval(watch);
      if (existsSync("finish")) process.exit(signal ? 1 : code ?? 1);
      boot();
    });
    process.stdout.write("READY " + JSON.stringify({
      config, cargo: process.pid, app: app.pid, title: GAMERULES_DEV_TITLE,
      runner: process.env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER,
      target: CARGO_TARGET_DIR, data: GAMERULES_DATA_DIR, profile: WEBVIEW2_USER_DATA_FOLDER, temp: TEMP,
    }) + "\\n");
  }
  boot();
`;

async function until(check) {
  const deadline = Date.now() + 15000;
  do {
    if (await check()) return;
    await sleep(50);
  } while (Date.now() < deadline);
  assert.fail("Timeout: " + check.toString());
}
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === "ESRCH") return false;
    throw err;
  }
}

async function project(t) {
  const parent = resolve(root, ".harness");
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(resolve(parent, "dev 격리-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6 }));
  return dir;
}

async function start(path, title, wrapper = false) {
  await mkdir(resolve(path, "src-tauri"), { recursive: true });
  await mkdir(resolve(path, "src"), { recursive: true });
  await writeFile(resolve(path, "src-tauri/tauri.conf.json"), base);
  await writeFile(resolve(path, "src-tauri/tauri"), fakeCargo);
  await writeFile(resolve(path, "src/index.html"), title);
  const cwd = resolve(path, "src-tauri");
  await copyFile(resolve(root, "src-tauri/dev.cmd"), resolve(cwd, "dev.cmd"));
  const script =
    "import {launch} from " +
    JSON.stringify(launcher) +
    "; process.exitCode = await launch(" +
    JSON.stringify(path) +
    ', process.argv.slice(2).join(" "), process.execPath)';
  await writeFile(resolve(cwd, "dev.mjs"), script);
  const child = spawn(
    wrapper ? "cmd.exe" : process.execPath,
    wrapper ? ["/d", "/c", "dev.cmd", title] : ["dev.mjs", title],
    { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const boots = [];
  child.stdout.setEncoding("utf8").on("data", (s) => {
    output += s;
    boots.splice(0, boots.length, ...[...output.matchAll(/^READY (.+)\n/gm)].map((m) => JSON.parse(m[1])));
  });
  let error = "";
  child.stderr.setEncoding("utf8").on("data", (s) => {
    error += s;
  });
  const exited = once(child, "exit");
  const stop = async () => {
    if (child.exitCode == null && child.signalCode == null) child.kill("SIGKILL");
    await exited;
  };
  const ready = async (n) => {
    await until(() => {
      if (child.exitCode != null || child.signalCode != null)
        assert.fail("launcher stopped: " + error + output);
      return boots.length >= n;
    });
    return boots[n - 1];
  };
  return { stop, ready, exited };
}

test(
  "separate jobs, profiles and servers survive a sibling rebuild or forced exit",
  { skip: process.platform !== "win32", timeout: 50000 },
  async (t) => {
    const parent = await project(t);
    const left = resolve(parent, "A"),
      right = resolve(parent, "B");
    const trees = [];
    try {
      const a = await start(left, "D02 작업 A");
      trees.push(a);
      const b = await start(right, "D02 작업 B");
      trees.push(b);
      const [one, two] = await Promise.all([a.ready(1), b.ready(1)]);
      const url = (tree) => tree.config.build.devUrl;
      assert.notEqual(url(one), url(two));
      assert.notEqual(one.config.identifier, two.config.identifier);
      for (const [tree, path, title] of [
        [one, left, "D02 작업 A"],
        [two, right, "D02 작업 B"],
      ]) {
        const work = resolve(path, ".harness/dev");
        assert.equal(tree.target, resolve(work, "target"));
        assert.equal(tree.profile, resolve(work, "webview"));
        assert.equal(tree.data, resolve(work, "appdata"));
        assert.equal(tree.temp, resolve(work, "tmp"));
        assert.equal(tree.title, title);
        assert.ok(new URL(url(tree)).port, "Vite port is still available through devUrl");
        assert.ok((await (await fetch(url(tree))).text()).includes(title));
        assert.equal(await readFile(resolve(path, "src-tauri/tauri.conf.json"), "utf8"), base);
        await assert.rejects(lockWorktree(work), /WORKTREE_IN_USE/);
      }
      process.kill(one.app, "SIGKILL"); // Only the stand-in restarts.
      const next = await a.ready(2);
      assert.equal(next.cargo, one.cargo);
      assert.notEqual(next.app, one.app);
      assert.equal(url(next), url(one));
      await a.stop();
      await until(() => !alive(one.cargo) && !alive(next.app));
      await assert.rejects(fetch(url(one)));
      assert.ok(alive(two.cargo) && alive(two.app));
      assert.ok((await fetch(url(two))).ok);
      const again = await start(left, "restart", true);
      trees.push(again);
      const reopened = await again.ready(1);
      assert.equal(reopened.config.identifier, one.config.identifier);
      assert.equal(reopened.profile, one.profile);
      await again.stop();
      await b.stop();
      await until(() => [two.cargo, two.app, reopened.cargo, reopened.app].every((p) => !alive(p)));
    } finally {
      await Promise.all(trees.map((tree) => tree.stop()));
    }
  },
);

test(
  "normal app exit releases the launcher, server and worktree lock",
  {
    skip: process.platform !== "win32",
    timeout: 30000,
  },
  async (t) => {
    const path = await project(t);
    const controller = await start(path, "정상 종료");
    try {
      const first = await controller.ready(1);
      await writeFile(resolve(path, "src-tauri/finish"), "close");
      const [code, signal] = await Promise.race([
        controller.exited,
        sleep(10000, undefined, { ref: false }).then(() => assert.fail("exit timeout")),
      ]);
      assert.deepEqual([code, signal], [0, null]);
      assert.ok(!alive(first.cargo) && !alive(first.app));
      await assert.rejects(fetch(first.config.build.devUrl));
      const lock = await lockWorktree(resolve(path, ".harness/dev"));
      lock.close();
    } finally {
      await controller.stop();
    }
  },
);

test(
  "failed app exit is not treated as a clean shutdown",
  {
    skip: process.platform !== "win32",
    timeout: 30000,
  },
  async (t) => {
    const path = await project(t);
    const controller = await start(path, "종료 실패");
    try {
      const first = await controller.ready(1);
      await writeFile(resolve(path, "src-tauri/finish"), "error");
      const [code, signal] = await controller.exited;
      assert.deepEqual([code, signal], [7, null]);
      assert.ok(!alive(first.cargo) && !alive(first.app));
      await assert.rejects(fetch(first.config.build.devUrl));
    } finally {
      await controller.stop();
    }
  },
);

test(
  "cargo can replace its output while a launched generation is running",
  {
    skip: process.platform !== "win32",
    timeout: 30000,
  },
  async (t) => {
    const path = await project(t);
    const controller = await start(path, "실행 파일 격리");
    try {
      const { target, runner } = await controller.ready(1);
      const exe = resolve(target, "debug/rulegraph-preview.exe");
      await mkdir(resolve(target, "debug"), { recursive: true });
      await copyFile(process.execPath, exe);
      const args = [
        exe,
        "-e",
        "console.log(process.execPath);process.stdin.once('data',()=>process.exit(7));setTimeout(()=>process.exit(9),8000)",
      ];
      const child = spawn(
        runner ? process.execPath : exe,
        runner ? ["dev-runner.mjs", ...args] : args.slice(1),
        {
          cwd: resolve(root, "src-tauri"),
          windowsHide: true,
          env: { ...process.env, CARGO_TARGET_DIR: target },
        },
      );
      const exited = once(child, "exit");
      let image;
      try {
        image = (await once(child.stdout, "data"))[0].toString().trim();
        await rm(exe);
        assert.notEqual(image, exe);
        assert.equal(runner, "node dev-runner.mjs");
        await writeFile(exe, "next generation", { flag: "wx" });
      } finally {
        child.stdin.end("exit");
        await exited;
      }
      assert.deepEqual(await exited, [7, null]);
      assert.equal(await readFile(exe, "utf8"), "next generation");
      await assert.rejects(readFile(image), { code: "ENOENT" });
    } finally {
      await controller.stop();
    }
  },
);

test("a busy range never connects to someone else's Vite", async (t) => {
  const work = await project(t);
  const src = resolve(work, "src");
  await mkdir(src);
  const csp = JSON.parse(base).app.security.csp;
  const session = await serve(src, work, csp);
  const port = Number(new URL(session.devUrl).port);
  try {
    await assert.rejects(serve(src, work, csp, port, port), /NO_FREE_PORT/);
  } finally {
    await session.server.close();
  }
});

test("a redirected worktree root cannot write another checkout's state", async (t) => {
  const path = await project(t);
  const foreign = resolve(path, "other");
  await mkdir(foreign);
  await symlink(foreign, resolve(path, ".harness"), "junction");
  await assert.rejects(launch(path, "invalid", process.execPath), /INVALID_DEV_PATH/);
  await assert.rejects(readFile(resolve(foreign, "dev")), { code: "ENOENT" });
});
