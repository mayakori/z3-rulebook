const fs = require("node:fs"),
  path = require("node:path"),
  util = require("node:util");
const [op, tag, dir] = process.argv.slice(2);
if (
  !["cd", "shared", "rebuild", "kill", "open", "detail", "dpi", "report", "heap", "installed", "f05", "f07", "f08", "f13", "f14", "f15", "f16", "f09b", "f18", "q14", "q15"].includes(op) ||
  !/^RGTest-[a-f0-9]{12}$/.test(tag) ||
  !path.basename(process.cwd()).startsWith("win-dev-")
)
  throw Error("Private desktop required");
const ffi = require(path.join(process.cwd(), "A/tests/frontend/node_modules/koffi"));
const us = ffi.load("user32.dll"),
  kernel = ffi.load("kernel32.dll");
const tid = kernel.func("uint32 __stdcall GetCurrentThreadId()");
const d = us.func("void* __stdcall GetThreadDesktop(uint32)");
const info = us.func("int __stdcall GetUserObjectInformationW(void*,int,void*,uint32,void*)");
const wndThread = us.func("uint32 __stdcall GetWindowThreadProcessId(void*,_Out_ uint32*)");
const active = us.func("void* __stdcall OpenInputDesktop(uint32,int,uint32)");
const close = us.func("int __stdcall CloseDesktop(void*)");
function name(handle) {
  const buf = Buffer.alloc(512);
  if (!handle || !info(handle, 2, buf, buf.length, null)) throw Error("desktop name inaccessible");
  return buf.toString("utf16le").split("\0")[0];
}
function checkDesktop(role, h, pid = process.pid, extra = {}) {
  const result = [0],
    thread = h ? wndThread(h, result) : tid();
  const obj = name(d(thread)),
    inp = active(0, 0, 1);
  let user;
  try {
    user = name(inp);
  } finally {
    if (inp) close(inp);
  }
  const row = { time: new Date().toISOString(), role, pid, desktop: obj, inputDesktop: user, ...extra };
  fs.appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(row) + "\n");
  if (obj !== tag || user === tag || (h && result[0] !== pid))
    throw Error("desktop/owner mismatch: " + role);
}
console.log = (...a) => fs.appendFileSync(path.join(dir, "driver.log"), util.format(...a) + "\n");
process.on("uncaughtExceptionMonitor", (e) => console.log(e.stack));
global.checkDesktop = checkDesktop;
global.runFolder = dir;
// Check the driver's own drive namespace before opening any native picker.
// No user paths or drive letters go into evidence.
const { remoteDriveCount } = require("./lifetime.cjs");
const drives = kernel.func("uint32 __stdcall GetLogicalDrives()")();
const driveType = kernel.func("uint32 __stdcall GetDriveTypeW(str16)");
const remoteDrives = remoteDriveCount(drives, driveType);
checkDesktop("automation", null, process.pid, { remoteDrives });
if (remoteDrives === 0) {
  process.env.RULEGRAPH_CI_WEBVIEW_LOG = dir;
  require("./" + op + ".cjs");
} else console.log("BLOCKED: local-only drive namespace unavailable");
