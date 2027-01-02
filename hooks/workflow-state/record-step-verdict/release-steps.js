"use strict";
// Declared completion of the release steps push_branch / merge_to_main (#2527 3-2b, 3-3).
// A declaration (MARK_STEP, --advance, --mark) completes them only on the same
// evidence navigation reads, so a freely emittable sentinel cannot claim a push
// or a delivery that did not happen. A forge or git failure is no evidence.
// checkReleaseCompletion → null (not a release completion) | { ok:false, ... }
//   | { ok:true, settleKind, extraFields } — settleKind set only for merge_to_main.

const { TWO_EXITS_TEXT, isWorkflowEnded } = require("../../lib/workflow-exits");

const CLOSE_MARKS = ["pre_final_report_gate", "final_report"];
const CLOSE_CLI = "session-close-complete.js";
const RELEASE_STEPS = ["push_branch", "merge_to_main"];
const RELEASE_GATES = ["sentinel", "advance", "mark"];

function refuse(step, why) {
  return {
    ok: false, code: 2, kind: "no-release-evidence", detail: why,
    message: `record-step-verdict: ${step} NOT recorded — ${why}. Run the step's skill ` +
      `(${step === "push_branch" ? "/commit-push" : step === "final_report" ? "/session-close" : "/merge-to-main"}) instead of declaring it complete.`,
  };
}

// #3382: the two marks of the close are written only by its closing CLI (close-marks.js).
function refuseCloseMark(sessionId, step) {
  const why = `only bin/${CLOSE_CLI} records it, after the report was shown and the close is finished`;
  return {
    ok: false, code: 2, kind: "no-release-evidence", detail: why,
    message: `record-step-verdict: ${step} NOT recorded — ${why}. Run /session-close; it ends with ` +
      `node "$AGENTS_MAIN_ROOT/bin/${CLOSE_CLI}" --session ${sessionId}. ${TWO_EXITS_TEXT}`,
  };
}

const refuseUnreleasedPart = (step, why) => ({
  ok: false, code: 2, kind: "no-release-evidence", detail: why, message: `record-step-verdict: ${step} NOT recorded — ${why}.`,
});

function readRecorded(sessionId) {
  try { return require("../state-io").readState(sessionId); } catch (_) { return null; }
}

// Bootstrap delivery (an empty remote, pushed by bootstrap-complete.sh): the
// default branch now exists on origin and HEAD is exactly its tip. Declared
// gate only — navigation evidence keeps no bootstrap branch (detail 3-3).
function isBootstrapDelivered(repoDir) {
  const { spawnSync } = require("../../lib/limited-child-process");
  const { getProtectedBranches } = require("../../lib/merge-detect");
  const rev = (ref) => {
    const r = spawnSync("git", ["-C", repoDir, "rev-parse", "--verify", "-q", ref], { encoding: "utf8", timeout: 5000 });
    return r && !r.error && r.status === 0 ? (r.stdout || "").trim() : null;
  };
  const head = rev("HEAD");
  if (!head) return false;
  return getProtectedBranches().some((b) => rev("refs/remotes/origin/" + b) === head);
}

// The first recorded fact that shows the workflow is unfinished, else null. merge_to_main
// completes only on evidence, so it stands for the whole delivery; a deliverable type
// without it needs every required step before final_report settled. A complete merge_to_main
// already closed the cycle (cycle-state.js TERMINAL_STEPS), so a pending later step moves no round range.
function unfinishedBeforeFinalReport(sessionId, opts) {
  const state = readRecorded(sessionId);
  const steps = (state && state.steps) || {};
  const { stepNames, isStepRequired } = require("../step-table");
  const { resolveSessionProfile } = require("../session-profile");
  const profile = resolveSessionProfile(state, sessionId, { repoDir: (opts && opts.repoDir) || null });
  const prior = stepNames().filter((s) => !CLOSE_MARKS.includes(s) && isStepRequired(profile, s));
  const needed = prior.indexOf("merge_to_main") !== -1 ? ["merge_to_main"] : prior;
  const { isSettledStatus } = require("../state-io");
  return needed.find((s) => !isSettledStatus(steps[s] && steps[s].status)) || null;
}

// resolveTrusted: the advance gate's H2 repo resolver (never opts.repoDir there).
function checkReleaseCompletion(sessionId, step, status, gate, opts, resolveTrusted) {
  if (CLOSE_MARKS.includes(step) && ["complete", "skipped"].includes(status)) {
    const state = readRecorded(sessionId);
    const { hasUnreleasedParts, unreleasedMessage } = require("../release-parts");
    if (hasUnreleasedParts(state)) return refuseUnreleasedPart(step, unreleasedMessage(state));
  }
  if (CLOSE_MARKS.includes(step) && ["complete", "skipped"].includes(status) && RELEASE_GATES.includes(gate) &&
      !isWorkflowEnded(sessionId)) return refuseCloseMark(sessionId, step);
  // #3143: final_report closes the cycle (the next cycle_boundary opens a fresh round range;
  // reentry counts never restart, #3249), so it can never be declared mid-workflow.
  if (step === "final_report" && status === "complete" && RELEASE_GATES.indexOf(gate) !== -1) {
    const open = unfinishedBeforeFinalReport(sessionId, opts);
    return open ? refuse(step, `${open} is not settled, so the workflow is not finished`) : null;
  }
  if (status !== "complete" || RELEASE_STEPS.indexOf(step) === -1 || RELEASE_GATES.indexOf(gate) === -1) {
    return null;
  }
  const repoDir = gate === "advance" ? resolveTrusted() : (opts && opts.repoDir) || null;
  if (!repoDir) return refuse(step, "no repository to read the evidence from");
  const state = readRecorded(sessionId);
  const { hasCompletionEvidence } = require("../evidence-resolver");
  let evidence = false;
  try { evidence = hasCompletionEvidence(step, sessionId, { repoDir, state }) === true; } catch (_) { evidence = false; }
  const steps = (state && state.steps) || {};
  if (step === "push_branch") {
    if (evidence) return { ok: true, extraFields: {} };
    const { isRemoteDefaultBranchAbsent } = require("../../workflow-gate/gh-detect");
    if (isRemoteDefaultBranchAbsent(repoDir)) return { ok: true, extraFields: { decision: "bootstrap" } };
    return refuse(step, "no pull request (OPEN or MERGED) exists for the current branch");
  }
  const bootstrap = steps.push_branch && steps.push_branch.decision === "bootstrap";
  if (!evidence && !(bootstrap && isBootstrapDelivered(repoDir))) {
    return refuse(step, "the delivery is not observable (PR not MERGED, or the default branch is not pushed clean)");
  }
  const { resolveSessionProfile } = require("../session-profile");
  const profile = resolveSessionProfile(state, sessionId, { repoDir });
  const { isReleaseApprovalSatisfied } = require("../release-approval");
  if (!isReleaseApprovalSatisfied(state, sessionId, { repoDir, profile })) {
    return refuse(step, "user_verification (release approval) is not recorded for this session");
  }
  const { deliveryKindFor } = require("../delivery-settle");
  const path = profile.deliveryPath;
  return { ok: true, extraFields: {}, settleKind: bootstrap ? "post-push" : deliveryKindFor(path) };
}

module.exports = { checkReleaseCompletion, unfinishedBeforeFinalReport, RELEASE_STEPS, CLOSE_MARKS, CLOSE_CLI };
