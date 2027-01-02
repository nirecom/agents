"use strict";
// Child of ./runner.js (no case markers): `node driver.js <spec.json>` calls main(argv, deps) of
// <root>/bin/lib/cron-jobs/cli.js with every dep that could reach the OS scheduler, the origin or another process
// replaced by a fake. The jobs, the job log and the job env stay real. spec: {root, argv, jobsPath, repoDir, now,
// failEnd, calls}. Exit 70: the module did not load or main threw, never mistaken for a runner exit code.
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");

const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));

// Last line of defence: a dep the code under test ignores must not reach a real scheduler or a real origin.
const SCHEDULER = /(^|[\\/])(schtasks|launchctl|systemctl|crontab)(\.exe)?$|cron-jobs\.(sh|ps1)\b|ScheduledTask/i;
const NETWORK_GIT = /(^|[\\/])git(\.exe)? .*\b(push|fetch|ls-remote)\b/i;
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const real = cp[name];
  cp[name] = function guarded(cmd, args, ...rest) {
    const words = [cmd].concat(Array.isArray(args) ? args : []).map(String);
    if (words.some((w) => SCHEDULER.test(w)) || NETWORK_GIT.test(words.join(" "))) throw new Error(`driver: ${words.join(" ")} is forbidden here`);
    return real.call(this, cmd, args, ...rest);
  };
}

const lib = (name) => require(path.join(spec.root, "bin", "lib", "cron-jobs", name));
const call = (name, value) => (...args) => {
  fs.appendFileSync(spec.calls, `${JSON.stringify({ name, args })}\n`);
  return value;
};

function deps() {
  const started = Date.now();
  let slept = 0;
  const timer = { scheduler: "crontab", name: "cron-jobs", state: "loaded", times: ["3:00", "15:00"], command: null };
  const d = {
    scheduler: {
      list: call("list", { ok: true, timers: [timer], reason: "" }),
      register: call("register", { ok: true, timedOut: false, exitCode: 0, output: "" }),
      release: call("release", { ok: true, leftovers: [], output: "" }),
    },
    decideHost: call("decideHost", { action: "run", reason: "record: fixture", record: null }),
    processRequests: call("processRequests", { processed: 0, remaining: 0 }),
    reconcile: call("reconcile", { code: 0, action: "none", lines: [] }),
    keyGate: () => ({ on: true, off: false, reason: "key: fixture" }),
    now: () => new Date(Date.parse(spec.now) + (Date.now() - started) + slept),
    sleep: async (ms) => { slept += ms; },
    repoDir: spec.repoDir,
  };
  if (spec.jobsPath) d.jobsPath = spec.jobsPath;
  if (spec.failEnd) d.log = Object.assign({}, lib("../../../hooks/lib/cron-jobs/job-log.js"), { appendEnd: () => ({ ok: false, error: "ENOSPC fixture" }) });
  return d;
}

(async () => {
  try {
    process.exitCode = await lib("cli.js").main(spec.argv, deps());
  } catch (e) {
    process.stderr.write(`driver: ${e.stack}\n`);
    process.exitCode = 70;
  }
})();
