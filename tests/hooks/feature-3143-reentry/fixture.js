"use strict";
// Shared fixture for tests/hooks/feature-3143-*.js (#3143 step reentry). Not a test on its own.
// The caller runs harness isolate() BEFORE requiring this file, so the state, plans and supervisor
// dirs resolve into the caller's temp root. States are written at the stream level through the #2852
// fixture; a past reset here also carries the step_reentry events the reset handler now writes.

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const { confirmEnvRoot, childEnvWith, withConfirmEnv } = require("../../lib/confirm-env-fixture");
const F = require("../feature-2852-reset-allowance/fixture");

// env(prefix) -> { BASE, REPO, CFG_OFF, cfg(vars), cleanup } — a temp root with a fixture repo, an
// empty transcript dir and a gh stub that always fails, so no case reaches a forge or a transcript.
function env(prefix) {
  const BASE = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  const dirs = { REPO: "repo", NO_TRANSCRIPTS: "transcripts", GH_STUB: "gh-stub", GH_CONFIG: "gh-config" };
  const out = { BASE };
  for (const [k, leaf] of Object.entries(dirs)) {
    out[k] = path.join(BASE, leaf);
    fs.mkdirSync(out[k]);
  }
  gitInit(out.REPO);
  fs.writeFileSync(path.join(out.GH_STUB, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(out.GH_STUB, "gh.cmd"), "@exit /b 1\r\n");
  out.CFG_OFF = confirmEnvRoot(BASE, F.ALL_OFF);
  out.cfg = (vars) => confirmEnvRoot(BASE, Object.assign({}, F.ALL_OFF, vars));
  out.cleanup = () => fs.rmSync(BASE, { recursive: true, force: true });
  return out;
}

// childEnv(E, cfg) — the env of a spawned hook / bin: pinned dirs inherited, session id removed.
function childEnv(E, cfg) {
  const e = childEnvWith(cfg || E.CFG_OFF);
  for (const k of ["CLAUDE_CODE_SESSION_ID", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDECODE", "NODE_OPTIONS", "WORKFLOW_DECISION_TIME_LIMIT_MS"]) delete e[k];
  e.CLAUDE_TRANSCRIPT_BASE_DIR = E.NO_TRANSCRIPTS;
  e.CLAUDE_PROJECT_DIR = E.REPO;
  e.GH_CONFIG_DIR = E.GH_CONFIG;
  const key = Object.keys(e).find((k) => k.toUpperCase() === "PATH") || "PATH";
  e[key] = E.GH_STUB + path.delimiter + (e[key] || "");
  return e;
}

let fxReset = 0;
// reentryEv(step, cause, trigger) — one step_reentry as the stream holds it.
const reentryEv = (step, cause, trigger) => ({
  kind: "step_reentry", step, cause, trigger_id: trigger, provenance: "declared", origin: "fixture-3143",
});
const approvalEv = (step) => ({ kind: "reentry_approval", step, reason: "fixture approval", provenance: "declared", origin: "fixture-3143" });

// history(current, targets) — F.history, where each past reset also carries one step_reentry per
// step that reentered (#3038 reentersOnReset: raw complete, or pending with a review row in the
// current window). Here that is the steps in [target, current): complete, while the later pending
// steps have no review row.
function history(current, targets) {
  const ev = F.completeRange("workflow_init", current);
  for (const to of targets || []) {
    fxReset += 1;
    ev.push(...F.resetEvents(to, `fixture reset ${fxReset} to ${to}`));
    for (let i = F.idx(to); i < F.idx(current); i++) ev.push(reentryEv(F.STEPS[i], "reset", `reset:fixture-${fxReset}`));
    if (F.idx(to) < F.idx(current)) ev.push(...F.completeRange(to, current));
  }
  return ev;
}

let n = 0;
// session(tag, current, targets, opts) — a fresh seeded session id.
function session(tag, current, targets, opts) {
  const sid = `f3143-${tag}-${++n}`;
  F.seed(sid, history(current, targets), Object.assign({}, opts || {}));
  return sid;
}

// reviewRow(sid, format, reentry) — one review-rounds row stamped now, so it sits in the step's
// current window (#3038 S3-1: a pending step with such a row reenters on a reset).
let rowN = 0;
function reviewRow(sid, format, reentry) {
  const p = F.mod("bin/lib/codex-review-loop/review-rounds-store.js").files(sid, format, { forWrite: true }).record;
  rowN += 1;
  fs.appendFileSync(p, JSON.stringify({
    schema_version: 2, format, reentry, reentry_cause: reentry ? "reset" : "", round: 1, state_sid: sid, event_seq: 1,
    fingerprint: null, fingerprint_changed: null, verdict: "NEEDS_REVISION", exit: 0, source: "codex",
    run_id: `3143${rowN.toString(16).padStart(12, "0")}`, writer_sid: sid, at: new Date().toISOString(),
  }) + "\n");
}

const events = (sid) => F.raw(sid).events;
const ofKind = (sid, kind, step) => events(sid).filter((e) => e.kind === kind && (step === undefined || e.step === step));
const reentries = (sid, step) => ofKind(sid, "step_reentry", step);
const asks = (sid) => ofKind(sid, "reentry_ask");
// lastSeq(sid, pred) — the seq of the last event matching pred (0 when none).
const lastSeq = (sid, pred) => events(sid).filter(pred).reduce((m, e) => Math.max(m, e.seq), 0);
const statusOf = (sid, step) => (F.read(sid).steps[step] || {}).status;

// reentry(name) — an export of the new reentry module; a missing one fails the case by name.
const reentry = (name) => F.need("hooks/workflow-state/reentry", name);

// resetCmd(step, reason) — the canonical RESET_FROM echo.
const resetCmd = (step, reason) => `echo "<<WORKFLOW_RESET_FROM_${step}: ${reason || "fixture reset"}>>"`;

// runHandler(E, file, sid, cmd, toolUseId) -> { handled, messages, unapplied, fatal } — one
// workflow-mark handler run in-process, the way hooks/workflow-mark.js builds its ctx.
function runHandler(E, file, sid, cmd, toolUseId) {
  const h = F.need(file, "handle");
  const out = { messages: [], unapplied: [], fatal: [] };
  const ctx = {
    cmd, sessionId: sid, repoCwd: E.REPO, toolCwd: E.REPO,
    pushMessage: (m) => out.messages.push(String(m)),
    pushUnapplied: (m) => out.unapplied.push(String(m)),
    signalFatal: (m) => out.fatal.push(String(m)),
  };
  if (toolUseId !== undefined) ctx.toolUseId = toolUseId;
  out.handled = withConfirmEnv(E.CFG_OFF, () => h(ctx));
  return out;
}
const resetHandler = (E, sid, step, toolUseId, reason) =>
  runHandler(E, "hooks/workflow-mark/reset-handler.js", sid, resetCmd(step, reason), toolUseId);

// runGate(E, sid, input, opts) -> { decision, reason } — one PreToolUse call of the RESET_FROM gate.
const GATE = path.join(F.ROOT, "hooks", "gate-reset-from-sentinel.js");
function runGate(E, sid, input, opts) {
  const o = opts || {};
  const e = childEnv(E, o.cfg);
  e.WORKFLOW_SESSION_ID = sid;
  const body = JSON.stringify(Object.assign({ session_id: sid, cwd: E.REPO, hook_event_name: "PreToolUse" }, input));
  const done = spawnSync(process.execPath, [GATE], { input: body, env: e, cwd: E.REPO, encoding: "utf8", timeout: 30000 });
  const lines = String(done.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  let out = null;
  try { out = lines.length === 0 ? {} : JSON.parse(lines[lines.length - 1]); } catch { out = null; }
  assert.ok(!done.error && done.status === 0 && out !== null,
    `gate did not answer: status=${done.status} stdout=${done.stdout} stderr=${done.stderr}`);
  if (out.decision === "block") return { decision: "deny", reason: String(out.reason || "") };
  const h = out.hookSpecificOutput;
  if (!h || !h.permissionDecision) return { decision: "none", reason: "" };
  return { decision: h.permissionDecision, reason: String(h.permissionDecisionReason || "") };
}
const bash = (command, toolUseId) => Object.assign({ tool_name: "Bash", tool_input: { command } },
  toolUseId === undefined ? {} : { tool_use_id: toolUseId });

// runNextStep(E, sid, cfg, extra) -> { status, stdout, stderr, kv } — one bin/workflow/next-step run.
function runNextStep(E, sid, cfg, extra) {
  const r = spawnSync(process.execPath, [path.join(F.ROOT, "bin", "workflow", "next-step")].concat(extra || [], ["--session", sid]),
    { cwd: E.REPO, env: childEnv(E, cfg), encoding: "utf8", timeout: 60000 });
  assert.ok(!r.error, `next-step did not run: ${r.error && r.error.message}`);
  const kv = {};
  for (const line of String(r.stdout).split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
  }
  return { status: r.status, stdout: String(r.stdout), stderr: String(r.stderr), kv };
}

module.exports = {
  F, env, childEnv, reentryEv, approvalEv, history, session, reviewRow, events, ofKind, reentries, asks,
  lastSeq, statusOf, reentry, resetCmd, runHandler, resetHandler, runGate, bash, runNextStep,
};
