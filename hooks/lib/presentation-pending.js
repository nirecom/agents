"use strict";
// hooks/lib/presentation-pending.js — the one judgment of "which approval does this session wait
// for now, and may it be presented?", shared by every Stop hook. Reads only: no write, no network.

const V = require("./presentation-version");
const { memberForStep, memberRow } = require("./presentation-members");

const NONE = Object.freeze({ kind: "none" });
// The caller still has to judge the message and write its output after this judgment.
const YIELD_BUDGET_MS = 3000;

// isSuspended(sid) -> the workflow is switched off or aborted: no approval is asked for or checked.
function isSuspended(sid) {
  return require("./session-markers").isWorkflowOff(sid) ||
    require("../workflow-state/workflow-abort").isWorkflowAborted(sid);
}

function timeLeft(deadline) {
  const left = deadline ? deadline - Date.now() : Infinity;
  if (left <= 0) throw new Error("the time budget ran out");
  return left;
}

function gateOf(step, deadline) {
  const { NEXT_STEP_GATE_PROBE_TIMEOUT_MS } = require("../../bin/workflow/lib/next-step/gate-line");
  return require("./confirm-gate/plan-gate").planGateState(step, {
    timeoutMs: Math.min(NEXT_STEP_GATE_PROBE_TIMEOUT_MS, timeLeft(deadline)),
  });
}

// A delivery with no PR dialog to wait for.
function prExcluded(state, profile) {
  const steps = state.steps;
  return profile.deliveryPath === "direct" || profile.deliverableType === "wf-meta" ||
    (steps.push_branch && steps.push_branch.decision === "bootstrap") ||
    require("../workflow-state/session-profile").releaseApprovalChannelOf(state, profile) === "web-merge" ||
    require("../workflow-state/effective-state/delivery-boundary").isDeliveryBoundaryReset(steps.user_verification) ||
    (steps.merge_to_main && steps.merge_to_main.status === "complete");
}

// approvedOther({sid, deadline, state}, step) -> whether the settled plan step was approved on another version.
function approvedOther({ sid, deadline, state }, step) {
  const { evaluateCompletionApproval } = require("../workflow-state/completion-approval");
  const differs = (gate) => evaluateCompletionApproval(sid, step, state, { gate }).code === "artifact-hash-mismatch";
  if (!differs("ON")) return false;
  const gate = gateOf(step, deadline);
  return gate !== "OFF" && differs(gate);
}

// awaitedStep(ctx) -> the first step not settled, or a plan step settled by an approval of another version.
function awaitedStep(ctx) {
  const { isSettledStatus } = require("../workflow-state/state-io");
  const { effectiveStatus } = require("../workflow-state/effective-state");
  for (const step of require("../workflow-state/step-table").stepNames()) {
    const entry = ctx.state.steps[step];
    if (!isSettledStatus(effectiveStatus(step, (entry && entry.status) || "pending", ctx.profile))) return step;
    const member = memberForStep(step);
    const isPlan = member && memberRow(member).kind === "plan";
    if (isPlan && entry && entry.status === "complete" && approvedOther(ctx, step)) return step;
  }
  return null;
}

function planPending({ sid, cwd, deadline }, step, member) {
  const gate = gateOf(step, deadline);
  if (gate === "OFF") return NONE;
  const file = V.approvalArtifactPath(sid, member);
  if (!file || !require("fs").existsSync(file)) return NONE;
  const base = { member, step, gate, version: V.currentVersion(sid, member, { cwd, deadline }) };
  // Read through the module object so a preload that replaces the export is honored.
  const { state: readiness, audit } = require("./presentation-readiness").stageReadiness(sid, step, { gate });
  if (readiness === "unknown") return { kind: "unknown", ...base, why: "its pre-confirm audit could not be judged" };
  const unsettled = readiness === "not-ready" && !!audit && !!audit.j && audit.j.state === "unsettled";
  if (readiness !== "ready" && !unsettled) return NONE;
  if (!base.version) return { kind: "unknown", ...base, why: "the plan file could not be read" };
  return { kind: "pending", ready: !unsettled, ...base };
}

function prPending({ sid, cwd, deadline, state, profile }, step, member) {
  if (prExcluded(state, profile)) return NONE;
  const base = { member, step, gate: "ON", version: V.currentVersion(sid, member, { cwd, deadline }) };
  if (!base.version) return { kind: "unknown", ...base, why: "the PR branch on origin could not be read" };
  const { action } = require("../workflow-gate/user-verified-audit").judgeUserVerifiedAudit(sid, V.dirOf(cwd));
  if (action === "hold") return NONE;
  if (action === "error" || action === "unreadable") return { kind: "unknown", ...base, why: "the release audit could not be judged" };
  return { kind: "pending", ready: action !== "arm" && action !== "pm-wait", ...base };
}

// pendingPresentation(sid, {cwd, deadline}?) -> {kind: "none" | "pending" | "unknown", ready, member, step,
// version, stage, gate, why}. ready: the audit is settled, so the present version may be approved once shown;
// stage is the member's presentation-state read.
function pendingPresentation(sid, opts) {
  let found = {};
  try {
    if (isSuspended(sid)) return NONE;
    const SIO = require("../workflow-state/state-io");
    if (SIO.readRawState(sid) === null) return NONE;
    const state = SIO.readState(sid);
    if (!state || !state.steps) return { kind: "unknown", why: "the workflow state could not be read" };
    const { cwd, deadline } = opts || {};
    const profile = require("../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir: V.dirOf(cwd) });
    const ctx = { sid, cwd, deadline, state, profile };
    const step = awaitedStep(ctx);
    const member = step ? memberForStep(step) : null;
    if (!member) return NONE;
    found = { member, step };
    const judged = (memberRow(member).kind === "plan" ? planPending : prPending)(ctx, step, member);
    if (judged.kind === "none") return NONE;
    timeLeft(deadline);
    return { ...judged, stage: require("./presentation-state").readState(sid, member) };
  } catch (e) {
    return { kind: "unknown", ...found, why: String((e && e.message) || e) };
  }
}

// yieldsToPresentation(sid, cwd) -> whether another Stop guard leaves this turn to the approval.
function yieldsToPresentation(sid, cwd) {
  return pendingPresentation(sid, { cwd, deadline: Date.now() + YIELD_BUDGET_MS }).kind === "pending";
}

module.exports = { isSuspended, pendingPresentation, yieldsToPresentation };
