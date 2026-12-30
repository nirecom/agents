"use strict";
// Child process of decision-cases.js processes(): makes one launch reservation at the moment the barrier file appears
// and prints its word. argv[2]: {issues, go, ready, die}. The env comes pinned from the parent.

const crypto = require("node:crypto");
const fs = require("node:fs");
const P = require("../../lib/pm-state-fixture");

const { issues, go, ready, die } = JSON.parse(process.argv[2]);
const SP = P.load("hooks/lib/session-reservations/spawn.js");
const C = P.load("hooks/lib/session-census.js");
const nap = new Int32Array(new SharedArrayBuffer(4));

fs.writeFileSync(ready, "");
const giveUp = Date.now() + 30000;
while (!fs.existsSync(go)) {
  if (Date.now() > giveUp) throw new Error("the barrier file never came");
  Atomics.wait(nap, 0, 0, 2);
}
const nowMs = Date.now();
const r = SP.reserveSpawn({
  kind: "workflow", issues, name: null, launchId: crypto.randomUUID(), claudeDir: process.env.CLAUDE_CONFIG_DIR, nowMs,
  census: () => C.takeCensusDetail({ budgetMs: 5000, atMs: nowMs, strictList: true }),
});
if (die) process.kill(process.pid, "SIGKILL");
process.stdout.write(r.status === "refused" ? r.reason : r.status);
