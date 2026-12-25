"use strict";
// hooks/workflow-state/reentry/exit-applicability.js — whether an exit (an accept sentinel) applies to a
// step now (#3267 S2). One judgment for the PreToolUse guard (before the ask dialog), the held guidance
// (which exits to offer) and every handler (the backstop), so the three never disagree.
// judge({step, kind, view, events, rows, probe, overLimit, sid}) -> {applicable, reason, formats, residual}.
//   rows: {<record format>: rows[] | null} (round-record.js rowsFor); null = unreadable -> "undeterminable".
//   probe: {head} — the session's HEAD for run-tests-baseline-unobserved.
// Pure apart from the baseline dispatch check, which approval.js owns.

const path = require("path");
const { isReentryHeld } = require("./count");
const { windowFor, residualOf, recordFormatsOf, extraDeltaResidualOf, droppedDebtOf } = require("./round-record");

const RESIDUAL_STEPS = Object.freeze(["outline", "detail", "review_security"]);
const REOPEN_REASONS = Object.freeze(["write-code-stale", "write-code-missing", "write-code-unavailable"]);
const BASELINE = path.join(__dirname, "..", "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "approval");

const no = (reason) => ({ applicable: false, reason, formats: [], residual: false });
const yes = (reason, formats, residual) => ({ applicable: true, reason, formats: formats || [], residual: !!residual });
const UNDETERMINABLE = Object.freeze(no("undeterminable"));

const entryOf = (view, step) => (((view && view.steps) || {})[step]) || null;

// residualFormats(input, formats) -> {formats} of the record formats with a residual, or null when one is unreadable.
function residualFormats(input, formats) {
  const rows = input.rows || {};
  const win = windowFor(input.view, input.events, input.step);
  if (formats.some((f) => rows[f] === null)) return null;
  return formats.filter((f) => residualOf(rows[f] || [], win));
}

// deltaVerdict(input, step) -> the #2929 review debt of step, applicable even on a complete step: the window's
// last row an extra-delta round left with concerns ("extra-delta-residual"), or a Dropped record no rerun can
// send ("dropped-pending"); one a rerun can still send is refused ("dropped-resend"), and null means no debt.
// An unreadable record or Dropped is undeterminable.
function deltaVerdict(input, step) {
  const formats = recordFormatsOf(step);
  const rows = input.rows || {};
  if (formats.some((f) => rows[f] === null)) return UNDETERMINABLE;
  const dropped = droppedDebtOf(input.sid, step, input);
  if (dropped.unreadable.length) return UNDETERMINABLE;
  const win = windowFor(input.view, input.events, step);
  const xd = formats.filter((f) => extraDeltaResidualOf(rows[f] || [], win, input.events, step));
  if (xd.length) return yes("extra-delta-residual", xd, true);
  if (dropped.acceptable.length) return yes("dropped-pending", dropped.acceptable, true);
  return dropped.pending.length ? no("dropped-resend") : null;
}

function judgeResidual(input) {
  const { canonicalFormat } = require("../../workflow-mark/high-reject-handler");
  if (!RESIDUAL_STEPS.includes(input.step)) return no("not-a-residual-step");
  const canon = (v) => (v.applicable ? yes(v.reason, v.formats.map(canonicalFormat), true) : v);
  const status = (entryOf(input.view, input.step) || {}).status;
  if (status === "skipped") return no("already-skipped");
  if (status === "complete") {
    const d = deltaVerdict(input, input.step);
    return d ? canon(d) : no("already-complete");
  }
  const found = residualFormats(input, recordFormatsOf(input.step));
  if (found === null) return UNDETERMINABLE;
  if (found.length) return yes("residual", found.map(canonicalFormat), true);
  const d = deltaVerdict(input, input.step);
  return d ? canon(d) : no("no-residual");
}

// judgeInProgress(sid, entry) — the in_progress recovery evidence, without a fingerprint (the handler pins it).
// Looked up on the module at call time so a stub installed on its exports is honoured.
function judgeInProgress(sid, e) {
  let ev;
  try {
    ev = require("../state-io/review-tests").reviewRecoveryEvidence(sid, {});
  } catch {
    return UNDETERMINABLE;
  }
  if (ev && (ev.ok || ev.reason === "stale-evidence")) return yes("in-progress-recovery");
  if (ev && ev.reason === "no-evidence") return e.warnings_summary ? yes("warnings-recorded") : no("nothing-to-clear");
  return no("evidence-refused");
}

function judgeTestsWarnings(input) {
  const e = entryOf(input.view, "review_tests") || {};
  if (e.status === "pending" && REOPEN_REASONS.includes(e.reopen_reason)) return yes("reopened");
  if (e.status === "in_progress") return judgeInProgress(input.sid, e);
  if (e.warnings_summary) return yes("warnings-recorded");
  if (e.status === "complete") return deltaVerdict(input, "review_tests") || no("nothing-to-clear");
  if (e.status !== "pending") return no("nothing-to-clear");
  const found = residualFormats(Object.assign({}, input, { step: "review_tests" }), ["test-review"]);
  if (found === null) return UNDETERMINABLE;
  return found.length ? yes("reset-residual", ["test-review"], true) : no("nothing-to-clear");
}

function judgeUnrunnable(input) {
  const { rejection } = require("../../workflow-mark/run-tests-accept-handler");
  const why = rejection(entryOf(input.view, "run_tests"));
  return why === null ? yes("unrunnable") : no(why);
}

function judgeBaseline(input) {
  const head = input.probe && input.probe.head;
  if (!head) return UNDETERMINABLE;
  const { approvalRejection } = require(BASELINE);
  let why;
  try {
    why = approvalRejection({ sessionId: input.sid, entry: entryOf(input.view, "run_tests"), currentHead: head });
  } catch {
    return UNDETERMINABLE;
  }
  return why === null ? yes("baseline-unobserved") : no(why);
}

const BY_KIND = Object.freeze({
  "reentry-approval": (input) => (isReentryHeld(input.events, input.step) ? yes("held") : no("not-held")),
  "review-tests-warnings": judgeTestsWarnings,
  "run-tests-unrunnable": judgeUnrunnable,
  "run-tests-baseline-unobserved": judgeBaseline,
  "review-residual": judgeResidual,
});

function judge(input) {
  const o = Object.assign({ events: [], rows: {}, probe: {} }, input || {});
  const rule = Object.prototype.hasOwnProperty.call(BY_KIND, o.kind) ? BY_KIND[o.kind] : null;
  if (!rule) return no("unknown-kind");
  // An over-limit accept spends the hold; on a step that is not held it is a decided refusal.
  if (o.overLimit === true && !isReentryHeld(o.events, o.step)) return no("over-limit-not-held");
  return rule(o);
}

// REASON_TEXT — the reason codes in words, for the guard's refusal and the held guidance.
const REASON_TEXT = Object.freeze({
  "undeterminable": "the review round record cannot be read, so whether the exit applies cannot be decided; re-run the step's review to rebuild it",
  "over-limit-not-held": "the step is not held at the reentry limit, so the reason must not carry over-limit",
  "not-held": "the step is not held at the reentry limit",
  "no-residual": "the step's last review in this cycle left no concerns",
  "not-a-residual-step": "only outline, detail and review_security take a review-residual accept",
  "nothing-to-clear": "review_tests has no warning, reopen or residual to accept",
  "extra-delta-residual": "the step's extra delta review after completion left concerns",
  "dropped-pending": "a review round could not send every changed path, and the unsent paths are not accepted yet",
  "dropped-resend": "a review round could not send every changed path, and the step can still run a review round; re-run the step's review to send them",
  "evidence-refused": "the review_tests recovery evidence was refused; re-run /review-tests on the current scope",
  "unknown-kind": "the sentinel names no exit kind",
});
const reasonText = (r) => (Object.prototype.hasOwnProperty.call(REASON_TEXT, r) ? REASON_TEXT[r] : r);

module.exports = { RESIDUAL_STEPS, judge, reasonText };
