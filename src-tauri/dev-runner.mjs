// Windows keeps a mapped image locked. Never map Cargo's replaceable output.
// Cargo invokes this runner only for this checkout's development app.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const app = "rulegraph-preview.exe";

async function runRoot(target) {
  const root = resolve(target, "../run");
  await mkdir(root, { recursive: true });
  if ((await lstat(root)).isSymbolicLink() || (await realpath(root)) !== root)
    throw new Error("INVALID_DEV_PATH: " + root);
  return root;
}

async function discard(dir) {
  // Never walk or recursively delete a generation. A previous image may
  // still be locked briefly while Windows finishes tearing down its process.
  try {
    const entry = await lstat(dir);
    if (!entry.isDirectory() || entry.isSymbolicLink()) return;
    await unlink(join(dir, app)).catch((err) => {
      if (err.code !== "ENOENT") throw err;
    });
    await rmdir(dir);
  } catch (err) {
    if (!["ENOENT", "ENOTEMPTY", "EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
  }
}

export async function cleanGenerations(target) {
  const root = await runRoot(target);
  for (const name of await readdir(root)) {
    if (/^build-[0-9a-f-]{36}$/.test(name)) await discard(join(root, name));
  }
}

async function main([output, ...args]) {
  const target = process.env.CARGO_TARGET_DIR;
  if (
    !target ||
    !output ||
    basename(output) !== app ||
    !resolve(output).startsWith(resolve(target) + "\\") ||
    basename(target) !== "target" ||
    basename(resolve(target, "..")) !== "dev"
  ) {
    throw new Error("Unexpected Cargo dev runner target");
  }
  await cleanGenerations(target);
  const dir = join(await runRoot(target), "build-" + randomUUID());
  await mkdir(dir);
  const image = join(dir, app);
  try {
    await copyFile(output, image, constants.COPYFILE_EXCL);
    const child = spawn(image, args, { stdio: "inherit" });
    const [code] = await once(child, "exit");
    process.exitCode = code ?? 1;
  } finally {
    await discard(dir);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((err) => {
    console.error("[Z3 Rulebook] dev image:", err.message);
    process.exitCode = 1;
  });
}
