"use strict";
// hooks/workflow-state/reentry/accept-gate.js — the gate every accept sentinel passes (#3262). The user's
// approval is the permissions.ask prompt on the standalone echo itself; the gate checks only the reason
// `step=<step> kind=<kind>[ over-limit] <explanation>`: the step and kind match the handler's, and a
// reentry-held step needs the over-limit marker and an unused over-limit allowance (OVER_LIMIT_PER_STEP,
// summed over the whole stream). Whether the step's state can take the accept stays with each handler.
// Pure: callers run it inside their lock builder. Contract: docs/architecture/claude-code/accept-sentinel-gate.md.

const { OVER_LIMIT_PER_STEP, RESET_GATE_APPROVER } = require("./constants");
const { isReentryHeld } = require("./count");
const { ASK_PROTECTED } = require("../../lib/sentinel-patterns/ask-protected");

const ACCEPT_KINDS = Object.freeze(ASK_PROTECTED.filter((e) => e.acceptKind).map((e) => e.acceptKind));
// The explanation follows the sentinel regexes' charset and carries no `>` (the reentry_approval reason rule).
const REASON_RE = /^step=([a-z_]+) kind=([a-z-]+)( over-limit)? ([^>"\\`$()|;&\r\n]+)$/;

// parseAcceptReason(text) -> {step, kind, overLimit, text} or null; the explanation needs 3 non-space chars.
function parseAcceptReason(text) {
  const m = REASON_RE.exec(String(text === undefined || text === null ? "" : text).trim());
  if (!m || m[4].replace(/\s/g, "").length < 3) return null;
  return { step: m[1], kind: m[2], overLimit: m[3] !== undefined, text: m[4].trim() };
}

// acceptSentinelForm(kind, step, {overLimit}) -> the echo line of the accept sentinel, `<reason>` a placeholder.
function acceptSentinelForm(kind, step, o) {
  const entry = ASK_PROTECTED.find((e) => e.acceptKind === kind);
  const name = entry ? `WORKFLOW_${entry.name}${entry.prefix ? step : ""}` : `WORKFLOW_<accept sentinel of ${kind}>`;
  return `echo "<<${name}: step=${step} kind=${kind}${o && o.overLimit ? " over-limit" : ""} <reason>>>"`;
}

// The <reason> rule in words, without quote characters so next-step hints can carry it.
const REASON_RULE = "(<reason>: at least 3 characters, no > ( ) ; | & $ backslash backtick or quotes)";

// For a message that names the sentinel form without knowing whether the step is held.
const OVER_LIMIT_CONDITION = "with over-limit after the kind only when the step is held at the reentry limit";

// acceptSentinelHint(kind, step, {overLimit, noQuotes}) -> the one re-issue procedure every accept message prints.
// A caller that does not know whether the step is held omits the third argument and gets the condition.
// noQuotes is for a writer that wraps the hint in quotes itself.
function acceptSentinelHint(kind, step, o) {
  const held = o ? "" : `, ${OVER_LIMIT_CONDITION}`;
  const form = acceptSentinelForm(kind, step, o);
  const call = o && o.noQuotes ? `the double-quoted echo of ${form.slice('echo "'.length, -1)}` : form;
  return `explain the reason to the user in CONV_LANG, then run as a standalone Bash call ${call} ` +
    `${REASON_RULE}${held}; the user approves it in the ask dialog`;
}

// overLimitUses(events, step) -> over-limit uses of step over the whole stream: events the gate marked
// ({over_limit: true, accept: <accept kind>}, a legacy accept_answer_used included; accept_answer never
// counts) plus reset-gate step_reentry approvals.
function overLimitUses(events, step) {
  return (events || []).filter((e) => e && e.step === step && (
    (e.over_limit === true && e.kind !== "accept_answer" && ACCEPT_KINDS.includes(e.accept))
    || (e.kind === "step_reentry" && e.approved_by === RESET_GATE_APPROVER))).length;
}

// acceptGate(events, {step, kind, reason}) -> {display, mark} or {error}. mark is {over_limit, accept}
// when the step is held, {} otherwise.
function acceptGate(events, o) {
  const list = events || [];
  const { step, kind, reason } = o || {};
  const held = isReentryHeld(list, step);
  const hint = acceptSentinelHint(kind, step, { overLimit: held });
  const parsed = parseAcceptReason(reason);
  if (!parsed) return { error: `the reason must be \`step=${step} kind=${kind}${held ? " over-limit" : ""} <reason>\`; ${hint}` };
  if (parsed.step !== step) return { error: `the reason names step ${parsed.step}, not ${step}; ${hint}` };
  if (parsed.kind !== kind) return { error: `the reason names kind ${parsed.kind}, not ${kind}; ${hint}` };
  if (held) {
    if (overLimitUses(list, step) >= OVER_LIMIT_PER_STEP) {
      return {
        error: `${step} is at its reentry limit and has used its over-limit approval (${OVER_LIMIT_PER_STEP} per step); `
          + "split the rest into another PR, or abort the workflow",
      };
    }
    if (!parsed.overLimit) return { error: `${step} is at its reentry limit, so the reason needs the over-limit marker; ${hint}` };
  } else if (parsed.overLimit) {
    return { error: `${step} is not at its reentry limit, so the reason must not carry over-limit; ${hint}` };
  }
  return { display: parsed.text, mark: held ? { over_limit: true, accept: kind } : {} };
}

// stampOverLimit(batch, gate) -> the batch with gate.mark on its last event; an empty batch or mark is left alone.
function stampOverLimit(batch, gate) {
  const mark = (gate && gate.mark) || {};
  if (!Array.isArray(batch) || batch.length === 0 || Object.keys(mark).length === 0) return batch;
  return [...batch.slice(0, -1), Object.assign({}, batch[batch.length - 1], mark)];
}

module.exports = {
  ACCEPT_KINDS, REASON_RULE, OVER_LIMIT_CONDITION, parseAcceptReason, acceptSentinelForm, acceptSentinelHint,
  overLimitUses, acceptGate, stampOverLimit,
};
