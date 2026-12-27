"use strict";
// The only way the extraction calls gh: counted per phase, ended at a per-call limit and at the phase's
// deadline, and registered (companion-launch.sh) so that a stop from outside reaches it.
// A call that did not succeed says why: gh-call-timeout | gh-failed | call-cap | deadline.

const fs = require("node:fs");
const path = require("node:path");
const proc = require("../../lib/session-sync/proc");
const { toMsys2Posix } = require("../../workflow/lib/workflow-init/spawn-env");
const { STOP_BACKSTOP_MS } = require("./limits");

const LIB = path.join(__dirname, "..", "lib");
const LAUNCH = toMsys2Posix(path.join(LIB, "companion-launch.sh"));
const STOP = toMsys2Posix(path.join(LIB, "companion-stop.sh"));

const PHASES = {
  fixed: { cap: "fixedCalls", deadline: "candidateDeadlineMs" },
  "primary-comments": { cap: "primaryCommentCalls", deadline: "candidateDeadlineMs" },
  search: { cap: "searchCalls", deadline: "searchDeadlineMs" },
  candidates: { cap: "candidateCalls", deadline: "candidateDeadlineMs" },
  "candidate-comments": { cap: "candidateCommentCalls", deadline: "candidateDeadlineMs" },
  wip: { cap: "wipCalls", deadline: "totalDeadlineMs" },
};

// stopRegistered(name, env) -> true when nothing registered under the name is left.
async function stopRegistered(name, env) {
  const r = await proc.run("bash", [STOP, "--name", name], { deadlineMs: STOP_BACKSTOP_MS, env });
  return r.code === 0;
}

// killThrough(stop, name, onLeft) -> the kill of proc.run: the registered stop first, the plain tree kill
// only when that one reports something left.
function killThrough(stop, name, onLeft) {
  return async (child) => {
    if ((await stop(name)) !== false) return;
    if (onLeft) onLeft();
    proc.killTree(child);
  };
}

function createGhClient({ limits, startedAt, env, now = Date.now, run = proc.run, stop, onEvent }) {
  const byPhase = Object.fromEntries(Object.keys(PHASES).map((p) => [p, 0]));
  const stopCall = stop || ((name) => stopRegistered(name, env));
  let seq = 0;
  let external = 0;
  const event = (o) => { if (onEvent) onEvent(o); };

  const remaining = (phase) => startedAt + Math.min(limits[PHASES[phase].deadline], limits.totalDeadlineMs) - now();

  async function call(phase, args, { input } = {}) {
    const left = remaining(phase);
    if (left <= 0) return { ok: false, stdout: "", reason: "deadline" };
    if (byPhase[phase] >= limits[PHASES[phase].cap] || seq + external >= limits.ghTotal) return { ok: false, stdout: "", reason: "call-cap" };
    byPhase[phase]++;
    const name = `gh-${++seq}`;
    const deadlineMs = Math.min(limits.ghCallMs, left);
    const from = now();
    let somethingLeft = false;
    let r;
    try {
      r = await run("bash", [LAUNCH, name, "gh", ...args], {
        deadlineMs, env, input, encoding: "utf8", kill: killThrough(stopCall, name, () => { somethingLeft = true; }),
      });
    } catch {
      r = { code: null, timedOut: false, stdout: "" };
    }
    if (env.COMPANION_PID_DIR && !somethingLeft) fs.rmSync(path.join(env.COMPANION_PID_DIR, `${name}.pid`), { force: true });
    let reason;
    if (r.timedOut) reason = left < limits.ghCallMs ? "deadline" : "gh-call-timeout";
    else if (r.code !== 0) reason = "gh-failed";
    event({ phase, name, ms: now() - from, reason: reason || "ok" });
    return reason ? { ok: false, stdout: r.stdout, reason } : { ok: true, stdout: r.stdout };
  }

  return {
    call,
    remaining,
    addExternal: (n) => { external += n; byPhase.wip += n; },
    counts: () => ({ total: seq + external, byPhase: { ...byPhase } }),
  };
}

module.exports = { createGhClient, stopRegistered, killThrough, LAUNCH };
