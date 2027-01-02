"use strict";
// hooks/lib/session-handover/deps.js — every outside action of a handover in one table (#3334), so that run, downstream,
// post and settle share one contract and a test replaces any of them. bin modules are loaded only when called.

const path = require("path");
const { execFile } = require("child_process");
const { isPidAlive } = require("../claude-sessions");
const { toWindowsPath } = require("../branch-diff");
const { sessions, job } = require("./stop-check");

const BIN_LIB = path.join(__dirname, "..", "..", "..", "bin", "lib");
const bin = (...parts) => require(path.join(BIN_LIB, ...parts));
const STOP_MS = 20 * 1000;
const RESUME_MS = 30 * 1000;

// stop(attachId) -> Promise<{ok, reason}>: ends a background session; its conversation stays resumable.
function stop(attachId) {
  const env = bin("session-spawn", "env").childEnv(process.env);
  const claude = bin("session-spawn", "launch").resolveClaude(env);
  if (!claude) return { ok: false, reason: "no-claude" };
  return new Promise((resolve) => {
    execFile(claude, ["stop", attachId], { env, timeout: STOP_MS, windowsHide: true }, (e) => resolve(e ? { ok: false, reason: "stop-failed" } : { ok: true, reason: null }));
  });
}

// From the main worktree: the worktree of a session may be gone, and the session returns to it by itself.
function resume({ sessionId, prompt, cwd }) {
  const { resolveClaude, resume: start } = bin("session-spawn", "launch");
  const claude = resolveClaude(process.env);
  const folder = claude && bin("session-spawn", "config").mainRootOf(toWindowsPath(cwd));
  if (!folder) return { status: "failed", attachId: null, output: claude ? "no-repository" : "no-claude" };
  return start({ claude, sessionId, prompt, cwd: folder, env: process.env, timeoutMs: RESUME_MS });
}

const retargetWip = ({ to, from, cwd }) => bin("resume-session", "wip-holder-retarget").retargetWipHolders({ downstreamSid: to, upstreamSid: from, cwd });

function withPm(fn) {
  const { withPmLock, PM_LOCK_WAIT_MS } = require("../../pm-session/pm-lock");
  return withPmLock(() => fn(require("../../pm-session/inherit")), { waitMs: PM_LOCK_WAIT_MS });
}

function pmInherit({ to, from, cwd }) {
  try {
    const r = withPm((pm) => pm.inherit(to, `--from ${from}`, Date.now(), { session_id: to, cwd }, {}));
    return r ? { ok: true } : { ok: false, error: "the session-upstream holds no PM" };
  } catch (e) {
    return { ok: false, error: String(e.message).split("\n")[0] };
  }
}

function pmUndo({ to, from }) {
  withPm((pm) => pm.undoInherit({ from: to, to: from }));
  return { ok: true };
}

function pmTransfer({ to, from, cwd }) {
  const r = require("../pm-handover").transfer({
    upstreamSid: from, downstreamSid: to, cwd, mode: "cli", retargetWip: (o) => retargetWip({ to: o.downstreamSid, from: o.upstreamSid, cwd: o.cwd }),
  });
  const failed = [r.wip_holder.failed, r.pm_destinations.failed].some((list) => Array.isArray(list) && list.length > 0);
  return { ok: !failed && !r.cursor && !["failed", "refused", "not-pm-handover"].includes(r.pm_duties.status) };
}

// defaults() -> the real actions. `to` is the session that takes over, `from` the one that hands over.
const defaults = () => ({
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  spawn: (o) => bin("session-spawn", "index").spawnSession(o),
  stop, resume, sessions, job, isPidAlive,
  relay: (o) => require("./relay").start(o),
  adopt: ({ to, from, checkout }) => require("../../workflow-state/inheritance/adopt").adoptState({ downstreamSid: to, upstreamSid: from, handover: { checkout } }),
  nextStep: ({ sid }) => require("./signal").currentStepOf(sid),
  retargetWip, pmInherit, pmUndo, pmTransfer,
  abortUpstream: ({ to }) => {
    const done = require("../../workflow-state/workflow-abort").abortUpstreamsFor(to, "adopt-auto", `adopted by ${to}`);
    // "already-aborted" and the like are no failure: another run has done it.
    return { ok: !done.some((r) => /^error/.test(r.reason || "")) };
  },
  reassignNotes: ({ to, checkout }) => {
    require("../notes-session-owner").reassignNotesSession({ sid: to, worktreePath: checkout });
    return { ok: true };
  },
  watchLines: (sid) => bin("pm-watch", "hint").watchLines(sid),
});

module.exports = { defaults };
