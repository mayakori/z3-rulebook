// Keep Vite inside the launcher. The port and worktree lock survive Rust rebuilds.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer as createProbe } from "node:net";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bindLauncher } from "./win-job.mjs";
import { cleanGenerations } from "./dev-runner.mjs";

const root = resolve(import.meta.dirname, "..");
const deps = createRequire(resolve(root, "tests/frontend/package.json"));
const host = "127.0.0.1";
const windows = process.platform === "win32";

function worktreeKey(work) {
  const name = windows ? work.toLowerCase() : work;
  return createHash("sha256").update(name).digest("hex").slice(0, 24);
}

// Refuse a junction that would silently share another checkout's writable state.
async function directory(parent, name) {
  const path = resolve(parent, name);
  await mkdir(path, { recursive: true });
  if ((await lstat(path)).isSymbolicLink() || (await realpath(path)) !== path)
    throw new Error("INVALID_DEV_PATH: " + path);
  return path;
}

export async function lockWorktree(work) {
  const path = await realpath(work);
  const address = windows
    ? "\\\\.\\pipe\\rulegraph-dev-" + worktreeKey(path)
    : resolve(path, "launcher.sock");
  const lock = createProbe((socket) => socket.end());
  lock.listen(address);
  try {
    await once(lock, "listening");
    return lock;
  } catch (err) {
    if (err.code === "EADDRINUSE") throw new Error("WORKTREE_IN_USE: " + path);
    throw err;
  }
}

function available(port, address) {
  return new Promise((done) => {
    const probe = createProbe();
    probe.once("error", (err) => done(["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(err.code)));
    probe.listen(port, address, () => probe.close(() => done(true)));
  });
}

export function devConfig(devUrl, csp, work) {
  const socket = devUrl.replace("http://", "ws://");
  return {
    identifier: "local.gamerules.rulegraph.dev.w" + worktreeKey(work),
    build: { devUrl },
    app: { security: { devCsp: csp.replace("connect-src ", "connect-src " + socket + " ") } },
  };
}

export async function serve(source, work, csp, start = 1420, end = 1519) {
  const { createServer } = await import(pathToFileURL(deps.resolve("vite")).href);
  const nonce = randomUUID();
  const checkPath = "/__rulegraph_dev_ready";
  for (let port = start; port <= end; port++) {
    if (!(await available(port, host)) || !(await available(port, "::1"))) continue;
    const devUrl = "http://" + host + ":" + port;
    const config = devConfig(devUrl, csp, work);
    const server = await createServer({
      root: source,
      configFile: false,
      envDir: false,
      publicDir: false,
      cacheDir: await directory(work, "vite-" + port),
      clearScreen: false,
      appType: "mpa",
      plugins: [
        {
          name: "rulegraph-launch-check",
          configureServer(vite) {
            vite.middlewares.use((req, res, next) => {
              if (req.url !== checkPath) return next();
              res.setHeader("Cache-Control", "no-store");
              res.end(nonce);
            });
          },
        },
      ],
      server: {
        host,
        port,
        strictPort: true,
        cors: false,
        headers: { "Content-Security-Policy": config.app.security.devCsp },
        fs: { strict: true, allow: [source] },
        async hotUpdateEnvironments(server) {
          server.ws.send({ type: "full-reload", path: "*" });
        },
      },
    });
    try {
      await server.listen();
      const res = await fetch(devUrl + checkPath, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok && (await res.text()) === nonce) return { server, devUrl, config };
      throw new Error("DEV_SERVER_MISMATCH: " + devUrl);
    } catch (error) {
      await server.close();
      if (error.code !== "EADDRINUSE" && !/already in use/.test(error.message)) throw error;
    }
  }
  throw new Error("NO_FREE_PORT: " + start + ".." + end);
}

async function run(command, args, options) {
  const child = spawn(command, args, { stdio: "inherit", windowsHide: true, ...options });
  const [code] = await once(child, "exit");
  return code ?? 1;
}

async function dependencies() {
  // Only the lock owner can install into this checkout's node_modules.
  const folder = resolve(root, "tests/frontend");
  const packages = windows ? ["vite", "koffi"] : ["vite"];
  if (packages.every((name) => existsSync(resolve(folder, "node_modules", name, "package.json")))) return;
  const args = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
  const code = windows
    ? await run("cmd.exe", ["/d", "/c", "npm.cmd", ...args], { cwd: folder })
    : await run("npm", args, { cwd: folder });
  if (code) throw new Error("DEV_DEPENDENCIES_FAILED: " + code);
}

export async function launch(checkout, title, cargo = "cargo") {
  const project = await realpath(checkout);
  const native = resolve(project, "src-tauri");
  const work = await directory(await directory(project, ".harness"), "dev");
  const lock = await lockWorktree(work);
  let session;
  try {
    await dependencies();
    if (windows) bindLauncher(deps("koffi"));
    const profile = await directory(work, "webview");
    const data = await directory(work, "appdata");
    for (const dir of ["config", "data", "cache"]) await directory(data, dir);
    const target = await directory(work, "target");
    if (windows) await cleanGenerations(target);
    const temp = await directory(work, "tmp");
    const base = JSON.parse(await readFile(resolve(native, "tauri.conf.json"), "utf8"));
    session = await serve(resolve(project, "src"), work, base.app.security.csp);
    const { devUrl, config } = session;
    const port = new URL(devUrl).port;
    const cfg = resolve(work, "tauri-" + port + ".json");
    const pending = cfg + "." + randomUUID() + ".tmp";
    await writeFile(pending, JSON.stringify(config, null, 2), { flag: "wx" });
    await rename(pending, cfg);
    const label = (title?.trim() || basename(project)) + " · " + port;
    console.log("[Rulegraph] " + label + " " + devUrl + "/workspace.html");
    return await run(cargo, ["tauri", "dev", "--config", cfg, "--", "--locked"], {
      cwd: native,
      env: {
        ...process.env,
        CARGO_TARGET_DIR: target,
        ...(windows
          ? {
              CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER: "node dev-runner.mjs",
              CARGO_TARGET_AARCH64_PC_WINDOWS_MSVC_RUNNER: "node dev-runner.mjs",
              CARGO_TARGET_I686_PC_WINDOWS_MSVC_RUNNER: "node dev-runner.mjs",
            }
          : {}),
        WEBVIEW2_USER_DATA_FOLDER: profile,
        GAMERULES_DATA_DIR: data,
        GAMERULES_DEV_TITLE: label,
        TEMP: temp,
        TMP: temp,
        TMPDIR: temp,
      },
    });
  } finally {
    try {
      await session?.server.close();
      if (session && windows) await cleanGenerations(resolve(work, "target"));
    } finally {
      lock.close();
    }
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  fileURLToPath(import.meta.url) === realpathSync(process.argv[1])
) {
  launch(root, process.argv.slice(2).join(" "))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error("[Rulegraph]", err.message);
      process.exitCode = 1;
    });
}
