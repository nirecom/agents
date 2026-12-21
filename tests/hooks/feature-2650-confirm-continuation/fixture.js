"use strict";
// Shared #2650 fixture: sessions sitting at one plan stage, with the child env of their gate flags.
// Used by ./gate-driver.js, ../TL3-hook-stop-confirm-plan-guard/continuation.sh,
// ../feature-2729-confirm-file-only/, ../feature-2853-pre-confirm-audit/ and ../feature-2961-plan-presentation-turn/.
// Requires WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR pinned by the calling test.
const fs = require("fs");
const path = require("path");
const F = require("../feature-2277-plan-approval-gate/fixture");
const CE = require("../../lib/confirm-env-fixture");
const PCAS = require("../../lib/pre-confirm-audit-settle");

const ROOT = F.ROOT;
const STEP = { intent: "clarify_intent", outline: "outline", detail: "detail" };
const ARTIFACTS = Object.keys(STEP);
const PROBE_FAULT_PRELOAD = path.join(__dirname, "probe-fault-preload.js");
// Inside the pinned state dir, so the calling test's cleanup removes it.
const TDIR = path.join(F.STATE_DIR, "cc-transcripts");
fs.mkdirSync(TDIR, { recursive: true });
const CFG_BASE = path.join(F.STATE_DIR, "cc-cfg");

let seq = 0;
const hex = (n, w) => String(n).padStart(w, "0");
// uuidSid(prefix4) -> a UUID-shaped session id (plan-link accepts only UUIDs).
function uuidSid(tag) {
  seq += 1;
  return `2650${hex(tag || 0, 4)}-${hex(seq, 4)}-4aaa-8bbb-${hex(process.pid % 1e12, 12)}`;
}

const echoOf = (stage) => `echo "<<WORKFLOW_CONFIRM_${stage.toUpperCase()}: approve the ${stage} plan>>"`;

// sessionAt(stage, opts) -> {sid, stage, step, plan, fwd, line}: a session whose current
// step is the stage's step, every earlier gated stage approved, every plan up to the stage on disk.
// opts.approved: also record an approval of the stage itself at the current sha.
// opts.audit: false leaves the stage's pre-confirm audit unsettled. By default (#2961) the audit is
// settled CONTINUE on the written plan, so the turn that writes it is a plan presentation turn; a
// case whose subject is the audit itself (audit-wait, arm, cap) or a mid-turn passes audit: false.
function sessionAt(stage, opts) {
  const o = opts || {};
  const sid = uuidSid(o.tag);
  const steps = { workflow_init: "complete", clarify_intent: "pending" };
  const approvals = [];
  F.writePlan(sid, "intent", o.body && stage === "intent" ? o.body : undefined);
  if (stage !== "intent") {
    Object.assign(steps, { clarify_intent: "complete", research: "complete", outline: "pending" });
    approvals.push({ step: "clarify_intent" });
    F.writePlan(sid, "outline", o.body && stage === "outline" ? o.body : undefined);
  }
  if (stage === "detail") {
    Object.assign(steps, { outline: "complete", detail: "pending" });
    approvals.push({ step: "outline" });
    F.writePlan(sid, "detail", o.body);
  }
  if (o.approved) approvals.push({ step: STEP[stage] });
  F.writeState(sid, steps, approvals);
  if (o.audit !== false) PCAS.trySettle(sid, stage, "CONTINUE");
  return Object.assign({ sid, stage, step: STEP[stage] }, linesFor(sid, stage));
}

// linesFor(sid, stage) -> the plan path and its plan line without a URL.
function linesFor(sid, stage) {
  const plan = path.resolve(F.planPath(sid, stage));
  const fwd = plan.replace(/\\/g, "/");
  return { plan, fwd, line: `${stage}: \`${fwd}\` (no URL: plan-sync-off)` };
}

function stateDirOf(sid) {
  return require(path.join(ROOT, "hooks/workflow-state")).getSessionStateDir(sid);
}
const turnMarkersLeft = (sid) => {
  try { return fs.readdirSync(stateDirOf(sid)).filter((n) => n.startsWith(`${sid}.confirm-plan-turn-`)).length; } catch (_) { return 0; }
};

// tryRequire(rel) -> the module, or {__missing: message} when it does not load yet.
function tryRequire(rel) {
  try { return require(path.join(ROOT, rel)); } catch (e) { return { __missing: (e && (e.code || e.message)) || "load failed" }; }
}

// gateEnv(over) -> a child-env overlay. #2726/#2729: the plan-stage CONFIRM_* flags are read from
// $AGENTS_MAIN_ROOT/.env only, so they go into a per-call .env (CE root) and are unset in the env
// (undefined values are dropped by spawn). `over` overrides single keys; other keys pass through.
function gateEnv(over) {
  const o = over || {};
  const flags = { CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on" };
  const rest = { PLAN_LANG: "english", PLAN_SYNC_REMOTE_URL: "" };
  for (const [k, v] of Object.entries(o)) (CE.PLAN_KEYS.includes(k) ? flags : rest)[k] = v;
  const root = CE.confirmEnvRoot(CFG_BASE, Object.assign({}, flags, { PLAN_LANG: rest.PLAN_LANG }));
  const unset = Object.fromEntries(CE.PLAN_KEYS.map((k) => [k, undefined]));
  return Object.assign(unset, rest, { AGENTS_MAIN_ROOT: root });
}

// Forward slashes: NODE_OPTIONS treats a backslash inside double quotes as an escape.
const nodeOptions = (preloads) => preloads.map((p) => `--require "${p.replace(/\\/g, "/")}"`).join(" ");

// probeFaultEnv(env, mode) -> env whose node children fail the CONFIRM probe in-process
// (mode: "exception" | "unreadable", see probe-fault-preload.js). Replaces any NODE_OPTIONS.
function probeFaultEnv(env, mode) {
  env.CC_PROBE_FAULT = mode || "exception";
  env.NODE_OPTIONS = nodeOptions([PROBE_FAULT_PRELOAD]);
  return env;
}

const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };

module.exports = {
  F, CE, ROOT, STEP, ARTIFACTS, TDIR, uuidSid, echoOf, sessionAt, linesFor, stateDirOf, turnMarkersLeft,
  tryRequire, gateEnv, nodeOptions, probeFaultEnv, show, check: F.check,
};
