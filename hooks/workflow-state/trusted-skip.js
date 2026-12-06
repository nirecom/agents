"use strict";
// hooks/workflow-state/trusted-skip.js — is a gated step's skip backed by a trusted ground (#3038)?
// A RESET_FROM past a skipped outline / detail / clarify_intent must not demand an approval the skip
// never needed: a trusted skip passes the prior-gate check and stays skipped. The ground is searched
// in the step's own events after its latest skip (s0) and before the first later progress (p), so a
// ground recorded only after the later steps moved on does not count. Reads the event stream only.

const { validateSkipReason } = require("../workflow-mark/skip-reason");

// s0 must carry this origin for a declared clarify_intent skip (WORKFLOW_CLARIFY_INTENT_NOT_NEEDED).
const CLARIFY_DECLARED_ORIGIN = "mark-step";
// The reset batch re-asserts prior steps and rewrites later ones; none of that is progress.
const RESET_ORIGIN = "reset-sentinel";

// isProgress(e, after) — e moves a step later than index `after` forward (complete or skipped).
// A pending (rollback) and every event a reset batch writes are not progress.
function isProgress(e, after, steps) {
  if (!e || e.kind !== "step_status" || steps.indexOf(e.step) <= after) return false;
  if (e.origin === RESET_ORIGIN) return false;
  return e.status === "complete" || e.status === "skipped";
}

const latest = (list) => (list.length ? list[list.length - 1] : null);
const annotations = (events, step, key, from, to) => events.filter((e) => e && e.kind === "step_annotation"
  && e.step === step && e.key === key && e.seq > from && e.seq < to);

// isTrustedSkip(events, step) -> {trusted, kind, why}. kind: recorded-verdict | clarify-declared |
// confirmed-speculative | null.
function isTrustedSkip(events, step) {
  const { VALID_STEPS } = require("./state-io/core");
  const { RECORDED_VERDICT_PREFIX } = require("./record-step-verdict");
  const list = Array.isArray(events) ? events : [];
  const no = (why) => ({ trusted: false, kind: null, why });
  const s0 = latest(list.filter((e) => e && e.kind === "step_status" && e.step === step));
  if (!s0 || s0.status !== "skipped") return no(`${step} is not skipped`);
  const at = VALID_STEPS.indexOf(step);
  const progress = list.find((e) => e.seq > s0.seq && isProgress(e, at, VALID_STEPS));
  const p = progress ? progress.seq : Infinity;
  const reason = latest(annotations(list, step, "skip_reason", s0.seq, p));
  const reasonText = reason && typeof reason.value === "string" ? reason.value : "";

  if (step === "clarify_intent") {
    if (s0.origin !== CLARIFY_DECLARED_ORIGIN) return no(`the clarify_intent skip was not declared (origin ${s0.origin})`);
    if (!reason || !validateSkipReason(reasonText).ok) return no("the clarify_intent skip has no valid declared reason");
    return { trusted: true, kind: "clarify-declared", why: "declared through WORKFLOW_CLARIFY_INTENT_NOT_NEEDED" };
  }
  if (reasonText.trim().startsWith(RECORDED_VERDICT_PREFIX)) {
    return { trusted: true, kind: "recorded-verdict", why: "the skip carries a recorded skip verdict" };
  }
  const verdict = latest(annotations(list, step, "skip_verdict", s0.seq, Infinity));
  const v = verdict && verdict.value && typeof verdict.value === "object" ? verdict.value.verdict : null;
  if (!verdict) return no(`the ${step} skip is speculative and has no skip verdict`);
  if (v !== "confirm") return no(`the latest skip verdict of ${step} is ${v || "unreadable"}, not confirm`);
  if (verdict.seq > p) return no(`the ${step} skip verdict was confirmed only after later steps progressed`);
  return { trusted: true, kind: "confirmed-speculative", why: "the speculative skip was confirmed before later steps progressed" };
}

// untrustedSkipExits(sid, step, state) -> the exits that really hold for an untrusted skip (or a
// table-skip) of a gated step: RESET_FROM_<step> always; the CONFIRM_<STAGE>=off waiver only where
// the row allows it; the WORKFLOW_CONFIRM_<STAGE> sentinel only when the plan artifact's sha computes
// (the same owner resolution confirm-approval-handler uses).
function untrustedSkipExits(sid, step, state) {
  const { rowFor } = require("./plan-step-table");
  const row = rowFor(step);
  const exits = [`re-open the step: echo "<<WORKFLOW_RESET_FROM_${step}: {reason}>>"`];
  if (!row) return exits;
  if (row.offWaivable) exits.push(`set ${row.confirmFlag}=off in the config file to waive the gate`);
  try {
    const { resolvePlanArtifactOwner } = require("./plan-artifact-owner");
    const { computeArtifactSha } = require("./completion-approval");
    const owner = resolvePlanArtifactOwner(sid, row.suffix, state);
    if (owner && computeArtifactSha(owner.ownerSid, step)) {
      exits.push(`approve the ${row.suffix} plan: echo "<<${row.sentinel}: {summary}>>"`);
    }
  } catch { /* no computable artifact: the confirm sentinel is no exit */ }
  return exits;
}

module.exports = { isTrustedSkip, untrustedSkipExits };
