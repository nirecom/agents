"use strict";
// tests/lib/spawn-spy-preload.js — a --require preload that logs every child process a node
// process starts (spawn, spawnSync, exec*, execFile*, fork) as one JSON line {fn, cmd, args} to
// $SPAWN_SPY_LOG, then lets the call run unchanged. Used to prove a hook never opens a browser.
// Without SPAWN_SPY_LOG it does nothing.
const fs = require("fs");
const cp = require("child_process");

const LOG = process.env.SPAWN_SPY_LOG;
if (LOG) {
  const record = (fn, cmd, args) => {
    try {
      const list = Array.isArray(args) ? args.map(String) : [];
      fs.appendFileSync(LOG, JSON.stringify({ fn, cmd: String(cmd), args: list }) + "\n");
    } catch (_) { /* the spy never breaks the spawn */ }
  };
  for (const fn of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
    const orig = cp[fn];
    if (typeof orig !== "function") continue;
    cp[fn] = function spied(cmd, args) {
      record(fn, cmd, args);
      return orig.apply(this, arguments);
    };
  }
}
