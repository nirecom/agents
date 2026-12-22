"use strict";
// Child driver of tests/hooks/feature-3328-qcd-kpi-spike-inject.js (#3328 S11). No case markers.
// Wraps every child_process launcher so a gh / git launch is recorded (and fails), then calls
// renderQcdKpiBlock(new Date(argv[2]), JSON.parse(argv[3] || "{}")) once and prints {out, spawned} as JSON.
const cp = require("node:child_process");
const path = require("node:path");

const spawned = [];
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  const orig = cp[name];
  cp[name] = function recorded(cmd, ...rest) {
    const first = String(cmd).trim().split(/\s+/)[0];
    const base = path.basename(first).replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
    spawned.push(base);
    if (base === "gh" || base === "git") throw new Error(`probe: ${base} must not be launched`);
    return orig.call(this, cmd, ...rest);
  };
}

const ROOT = path.resolve(__dirname, "..", "..", "..");
const lib = require(path.join(ROOT, "hooks", "lib", "qcd-kpi", "inject.js"));
const out = lib.renderQcdKpiBlock(new Date(process.argv[2]), JSON.parse(process.argv[3] || "{}"));
process.stdout.write(JSON.stringify({ out: out === undefined ? "__undefined__" : out, spawned }));
