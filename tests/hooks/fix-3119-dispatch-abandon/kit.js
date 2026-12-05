"use strict";
// Tests: hooks/workflow-state/dispatch-abandon.js
// Tags: TL2, hooks, run-tests, dispatch-outcome, fixture, scope:issue-specific
// Shared kit for the #3119 settlement cases: dispatch markers that carry an owner record
// (dead, alive, pre-boot), markers dispatched after a settlement (mtime in the future), and the
// file-state probes (.abandoned / .ingested). The real hook runs in a child (K.poke).

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const F = require("../../lib/run-tests-outcome-fixture");
const K = require("../fix-3063-split-dispatch/kit");

const marker = (sid, stem) => path.join(F.controlDir(sid), `${stem}.dispatched`);
const abandoned = (sid, stem) => fs.existsSync(path.join(F.controlDir(sid), `${stem}.abandoned`));
const readAbandoned = (sid, stem) => JSON.parse(fs.readFileSync(path.join(F.controlDir(sid), `${stem}.abandoned`), "utf8"));

let deadPidCache = null;
function deadPid() {
  if (deadPidCache === null) deadPidCache = spawnSync(process.execPath, ["-e", ""], { timeout: 30000 }).pid;
  return deadPidCache;
}
function selfStart() {
  return F.mod("hooks/lib/process-start-time.js").selfStartTimeMs();
}
const future = (s) => new Date(Date.now() + s * 1000).toISOString();

// owner(kind) — the JSON a dispatcher writes into <stem>.dispatched.
//   dead:    a pid that has exited, and an uptime far above this boot's (dead either way).
//   alive:   this test process, its real start time, inside the deadline.
//   preboot: this (live) test process, recorded before the current boot: dead with no probe.
function owner(kind) {
  const base = { at: new Date().toISOString(), host: os.hostname(), platform: process.platform, deadline_at: future(600) };
  const up = os.uptime() * 1000;
  if (kind === "dead") return Object.assign(base, { pid: deadPid(), start_ms: 1, uptime_ms: up + 1e9 });
  if (kind === "preboot") return Object.assign(base, { pid: process.pid, start_ms: selfStart(), uptime_ms: up + 1e9 });
  return Object.assign(base, { pid: process.pid, start_ms: selfStart(), uptime_ms: up });
}

// setOwner(sid, stem, o) — rewrite the marker body; the dispatch-order mtime is kept.
function setOwner(sid, stem, o) {
  const p = marker(sid, stem);
  const t = fs.statSync(p).mtime;
  fs.writeFileSync(p, `${JSON.stringify(o)}\n`);
  fs.utimesSync(p, t, t);
}

// place(sid, o) — K.place plus o.owner (a kind for owner()) and o.afterSettle (the marker
// mtime moves past now, so the dispatch is newer than any .abandoned written so far).
function place(sid, o) {
  const stem = K.place(sid, o);
  if (o.owner) setOwner(sid, stem, owner(o.owner));
  if (o.afterSettle) {
    const t = Math.floor(Date.now() / 1000) + 60 + Number(o.seq);
    fs.utimesSync(marker(sid, stem), t, t);
  }
  return stem;
}

const settlement = () => F.mod("hooks/workflow-state/dispatch-settlement.js");
const unsettledStems = (sid) => (settlement().listUnsettled({ sessionId: sid }).unsettled || []).map((u) => u.stem);
const outcomeMod = () => F.mod("hooks/workflow-run-tests/dispatch-outcome.js");

// applyInProcess(sid, startTimeOf) — the file route in this process, with an injected start-time probe.
function applyInProcess(sid, startTimeOf) {
  return outcomeMod().applyDispatchOutcome({ sessionId: sid, triggerCommand: "git status", isTest: false }, { startTimeOf });
}

// commitChange(cwd) — a tree change, so input_version moves on.
function commitChange(cwd) {
  F.writeFiles(cwd, { "README.md": `changed ${Date.now()}\n` });
  F.git(cwd, ["add", "-A"]);
  F.git(cwd, ["commit", "-q", "-m", "change"]);
}

module.exports = {
  K, marker, abandoned, readAbandoned, owner, setOwner, place, settlement, unsettledStems,
  outcomeMod, applyInProcess, commitChange,
};
