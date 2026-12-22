"use strict";
// Preload (`node -r`) of tests/bin/feature-3328-qcd-kpi-trend.js (#3328 S12). No case markers.
// Wraps every child_process launcher: each launch appends its command name to $TEST_SPAWN_LOG, and a gh / git
// launch throws, so `qcd-kpi trend` reaching the network or the repo shows up in the log.
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const LOG = process.env.TEST_SPAWN_LOG;
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  const orig = cp[name];
  cp[name] = function recorded(cmd, ...rest) {
    const base = path.basename(String(cmd).trim().split(/\s+/)[0]).replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
    if (LOG) fs.appendFileSync(LOG, `${base}\n`);
    if (base === "gh" || base === "git") throw new Error(`no-spawn: ${base} must not be launched`);
    return orig.call(this, cmd, ...rest);
  };
}
