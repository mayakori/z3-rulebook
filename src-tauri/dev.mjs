// Vite lives with the launcher so a Rust rebuild doesn't interrupt the server.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer as createProbe } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const deps = createRequire(resolve(root, "tests/frontend/package.json"));
const { createServer } = await import(pathToFileURL(deps.resolve("vite")).href);
const host = "127.0.0.1";

// The Windows named pipe disappears even when the launcher exits abruptly.
export async function lockWorktree(work) {
  const id = createHash("sha256").update(work.toLowerCase()).digest("hex").slice(0, 24);
  const address = process.platform === "win32"
    ? "\\\\.\\pipe\\rulegraph-dev-" + id
    : resolve(work, "launcher.sock");
  const lock = createProbe((socket) => socket.end());
  lock.listen(address);
  try {
    await once(lock, "listening");
    return lock;
  } catch (err) {
    if (err.code === "EADDRINUSE") throw new Error("WORKTREE_IN_USE: " + work);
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

export async function serve(source, work, csp) {
  // Avoid collisions with other worktrees, including localhost bound on IPv6.
  for (let port = 1420; port <= 1519; port++) {
    if (!(await available(port, host)) || !(await available(port, "::1"))) continue;
    const devUrl = "http://" + host + ":" + port;
    const config = devConfig(devUrl, csp);
    const server = await createServer({
      root: source,
      configFile: false,
      envDir: false,
      publicDir: false,
      cacheDir: resolve(work, "vite-" + port),
      clearScreen: false,
      appType: "mpa",
      server: {
        host, port, strictPort: true, cors: false,
        headers: { "Content-Security-Policy": config.app.security.devCsp },
        fs: { strict: true, allow: [source] },
        async hotUpdateEnvironments(server) {
          // Recreate listeners once, including on HTML or CSS changes.
          server.ws.send({ type: "full-reload", path: "*" });
        },
      },
    });
    try {
      await server.listen();
      return { server, devUrl, config };
    } catch (error) {
      await server.close();
      if (!/already in use/.test(error.message)) throw error;
    }
  }
  throw new Error("No free loopback port in 1420..1519");
}

export function devConfig(devUrl, csp) {
  const socket = devUrl.replace("http://", "ws://");
  return {
    build: { devUrl },
    app: { security: { devCsp: csp.replace("connect-src ", "connect-src " + socket + " ") } },
  };
}

async function main() {
  const native = resolve(root, "src-tauri");
  const work = resolve(root, ".harness/dev");
  const profile = resolve(work, "webview");
  await mkdir(profile, { recursive: true });
  const base = JSON.parse(await readFile(resolve(native, "tauri.conf.json"), "utf8"));
  const lock = await lockWorktree(work);
  let session;
  try {
    session = await serve(resolve(root, "src"), work, base.app.security.csp);
    const { devUrl, config } = session;
    const cfg = resolve(work, "tauri-" + new URL(devUrl).port + ".json");
    await writeFile(cfg, JSON.stringify(config, null, 2));
    console.log("[Rulegraph] " + devUrl + "/workspace.html");
    const child = spawn("cargo", ["tauri", "dev", "--config", cfg, "--", "--locked"], {
      cwd: native,
      stdio: "inherit",
      env: {
        ...process.env,
        CARGO_TARGET_DIR: resolve(work, "target"),
        WEBVIEW2_USER_DATA_FOLDER: profile,
      },
    });
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
  } finally {
    lock.close();
    await session?.server.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error("[Rulegraph]", err.message);
    process.exitCode = 1;
  });
}
