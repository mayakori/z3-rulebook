// The launcher is the first member and sole handle owner. Windows enrolls
// descendants at creation, so even a child that immediately spawns is covered.
export function bindLauncher(koffi) {
  const kernel = koffi.load("kernel32.dll");
  const create = kernel.func("void* __stdcall CreateJobObjectW(void*, void*)");
  const limit = kernel.func("int __stdcall SetInformationJobObject(void*, uint32, void*, uint32)");
  const assign = kernel.func("int __stdcall AssignProcessToJobObject(void*, void*)");
  const current = kernel.func("void* __stdcall GetCurrentProcess()");
  const close = kernel.func("int __stdcall CloseHandle(void*)");
  const lastError = kernel.func("uint32 __stdcall GetLastError()");
  const basic = koffi.struct({
    PerProcessUserTimeLimit: "int64",
    PerJobUserTimeLimit: "int64",
    LimitFlags: "uint32",
    MinimumWorkingSetSize: "size_t",
    MaximumWorkingSetSize: "size_t",
    ActiveProcessLimit: "uint32",
    Affinity: "size_t",
    PriorityClass: "uint32",
    SchedulingClass: "uint32",
  });
  const extended = koffi.struct({
    BasicLimitInformation: basic,
    IoInfo: koffi.array("uint64", 6),
    MemoryLimitsAndPeaks: koffi.array("size_t", 4),
  });
  const info = Buffer.alloc(koffi.sizeof(extended));
  const KILL_ON_JOB_CLOSE = 0x2000;
  info.writeUInt32LE(KILL_ON_JOB_CLOSE, koffi.offsetof(basic, "LimitFlags"));
  const job = create(null, null); // unnamed, non-inheritable
  if (!job) throw new Error("JOB_CREATE_FAILED: " + lastError());
  const JobObjectExtendedLimitInformation = 9;
  if (
    !limit(job, JobObjectExtendedLimitInformation, info, info.length) ||
    !assign(job, current())
  ) {
    const code = lastError();
    close(job);
    throw new Error("JOB_BIND_FAILED: " + code);
  }
  // Never close the successful handle from JS. The kernel closes it on exit.

  // dev.cmd may be the process an IDE terminates. Track that exact wrapper
  // by handle, not a PID that another application could later reuse.
  if (process.env.RULEGRAPH_DEV_CMD === "1") {
    delete process.env.RULEGRAPH_DEV_CMD;
    const open = kernel.func("void* __stdcall OpenProcess(uint32, int, uint32)");
    const wait = kernel.func("uint32 __stdcall WaitForSingleObject(void*, uint32)");
    const parent = open(0x00100000, 0, process.ppid); // SYNCHRONIZE
    if (!parent) throw new Error("DEV_CMD_NOT_RUNNING");
    setInterval(() => {
      if (wait(parent, 0) !== 258) process.exit(1); // WAIT_TIMEOUT means still running
    }, 500).unref();
  }
}
