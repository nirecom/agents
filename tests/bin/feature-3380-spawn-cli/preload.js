"use strict";
// Loaded through NODE_OPTIONS into the command under test (#3380), one switch per variable:
//   SPAWN_TEST_TTY=1            standard input reads as a terminal
//   SPAWN_TEST_CLOCK_MS=<n>     the wall clock runs n ms ahead
//   SPAWN_TEST_UPTIME_S=<n>     the process looks n seconds old
//   SPAWN_TEST_THROW=<code>     child_process.spawn throws this error code when it is to run `claude --bg`
//   SPAWN_TEST_GONE=1           the claude found by the checks is gone when it is to run: a real ENOENT "error" event
//   SPAWN_TEST_DISK_FULL=1      the settings file of the new session gets its first bytes, then its write throws ENOSPC

if (process.env.SPAWN_TEST_TTY === "1") Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });

const shift = Number(process.env.SPAWN_TEST_CLOCK_MS || 0);
if (shift) {
  const RealDate = Date;
  const now = () => RealDate.now() + shift;
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now()); }
    static now() { return now(); }
  };
}

const age = Number(process.env.SPAWN_TEST_UPTIME_S || 0);
if (age) process.uptime = () => age;

const code = process.env.SPAWN_TEST_THROW;
const gone = process.env.SPAWN_TEST_GONE === "1";
if (code || gone) {
  const childProcess = require("node:child_process");
  const { spawn } = childProcess;
  childProcess.spawn = (file, args, ...rest) => {
    const isLaunch = Array.isArray(args) && args.includes("--bg");
    if (isLaunch && code) throw Object.assign(new Error(`spawn ${code}`), { code, syscall: "spawn" });
    return spawn(isLaunch && gone ? `${file}.gone` : file, args, ...rest);
  };
}

if (process.env.SPAWN_TEST_DISK_FULL === "1") {
  const fs = require("node:fs");
  const { writeFileSync } = fs;
  fs.writeFileSync = (file, data, ...rest) => {
    if (!/[\\/]session-spawn[\\/][^\\/]+\.settings\.json$/.test(String(file))) return writeFileSync(file, data, ...rest);
    writeFileSync(file, String(data).slice(0, 5), ...rest);
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" });
  };
}
