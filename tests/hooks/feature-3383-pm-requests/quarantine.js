"use strict";
// Keeps every start of cron-jobs inside the test (#3383): install(cp) replaces the child_process functions, so a call
// naming cron-jobs is recorded and never started; every other call goes through. It must run before the modules under
// test are loaded. No case markers.
const FNS = ["spawn", "spawnSync", "execFile", "execFileSync", "fork"];

function install(cp) {
  const q = { starts: [], fails: false, reset() { this.starts = []; this.fails = false; } };
  for (const fn of FNS) {
    const real = cp[fn];
    cp[fn] = function guarded(cmd, ...rest) {
      const args = (Array.isArray(rest[0]) ? rest[0] : []).map(String);
      if (![String(cmd), ...args].some((a) => /cron-jobs(\.js)?$/.test(a))) return real.call(this, cmd, ...rest);
      q.starts.push({ fn, cmd: String(cmd), args, opts: rest[1] || {} });
      if (q.fails) throw new Error("injected spawn failure");
      return { pid: 1, status: 0, stdout: "", stderr: "", unref() {}, on() { return this; }, once() { return this; } };
    };
  }
  return q;
}

module.exports = { install };
