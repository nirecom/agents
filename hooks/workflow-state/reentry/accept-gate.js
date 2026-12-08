"use strict";
// hooks/workflow-state/reentry/accept-gate.js — the gate every accept sentinel and reentry_approval
// passes (#3249 S3): it names a human accept_answer of the same step and accept kind, recorded inside
// the round range and not yet consumed; a reentry-held step further needs an over-limit answer and an
// unused over-limit allowance (OVER_LIMIT_PER_STEP, summed over accepts, reentry_approval and the reset
// gate, over the whole stream). Pure: callers run it inside their lock builder.
// Contract: docs/architecture/claude-code/accept-answer-gate.md.

const { OVER_LIMIT_PER_STEP, RESET_GATE_APPROVER } = require("./constants");
const { roundWindow } = require("./window");
const { isReentryHeld } = require("./count");

const DIALOG_CLI = "bin/accept-approval-dialog";
const ANSWER_REF_RE = /^answer=(\d+)$/;

// parseAnswerRef(text) -> the seq of a sentinel field that is exactly `answer=<digits>`, else null.
function parseAnswerRef(text) {
  const m = ANSWER_REF_RE.exec(String(text === undefined || text === null ? "" : text).trim());
  return m ? Number(m[1]) : null;
}

// The re-issue procedure a refused accept sentinel prints.
function answerRefHint(step, accept) {
  return `run \`${DIALOG_CLI} --session <sid> --step ${step} --accept ${accept}\`, show its dialog with AskUserQuestion, `
    + `read the seq with \`${DIALOG_CLI} --session <sid> --step ${step} --accept ${accept} --latest\`, then re-emit with answer=<seq>`;
}

// usedEventOf(gate, origin) -> the accept_answer_used record of a passed gate, with its provenance.
function usedEventOf(gate, origin) {
  return Object.assign({ provenance: "declared", origin }, gate.usedEvent);
}

// overLimitUses(events, step) -> over-limit accept_answer_used + reset-gate step_reentry of step, whole stream.
function overLimitUses(events, step) {
  return (events || []).filter((e) => e && e.step === step && (
    (e.kind === "accept_answer_used" && e.over_limit === true)
    || (e.kind === "step_reentry" && e.approved_by === RESET_GATE_APPROVER))).length;
}

// answerUnusableReason(events, answer) -> why an accept_answer can no longer approve anything, or null:
// it predates the last cycle boundary, is consumed, its step re-entered after it, or a newer answer of
// the same step and accept supersedes it. Shared by acceptGate and the dialog CLI's --latest.
function answerUnusableReason(events, answer) {
  const list = events || [];
  const n = answer.seq;
  if (n <= roundWindow(list).openSeq) return `answer #${n} predates the last cycle boundary`;
  if (list.some((e) => e && e.kind === "accept_answer_used" && e.answer_seq === n)) return `answer #${n} is already used`;
  const later = list.filter((e) => e && e.step === answer.step && Number.isInteger(e.seq) && e.seq > n);
  const reentry = later.find((e) => e.kind === "step_reentry");
  if (reentry) return `answer #${n} is stale: step ${answer.step} re-entered after it (seq ${reentry.seq})`;
  const newer = later.find((e) => e.kind === "accept_answer" && e.accept === answer.accept);
  if (newer) return `answer #${n} is superseded by the newer answer #${newer.seq}`;
  return null;
}

// acceptGate(events, {step, accept, answerSeq}) -> {answer, usedEvent, display} or {error}.
function acceptGate(events, o) {
  const list = events || [];
  const { step, accept, answerSeq } = o || {};
  const reissue = answerRefHint(step, accept);
  if (!Number.isInteger(answerSeq)) return { error: `answer=<seq> must name an integer seq; ${reissue}` };
  const answer = list.find((e) => e && e.seq === answerSeq);
  if (!answer || answer.kind !== "accept_answer") {
    return { error: `seq ${answerSeq} is not an accept_answer; ${reissue}` };
  }
  if (answer.step !== step || answer.accept !== accept) {
    return { error: `answer #${answerSeq} approved ${answer.accept} for ${answer.step}, not ${accept} for ${step}; ${reissue}` };
  }
  const unusable = answerUnusableReason(list, answer);
  if (unusable) return { error: `${unusable}; ${reissue}` };
  const held = isReentryHeld(list, step);
  if (held) {
    if (overLimitUses(list, step) >= OVER_LIMIT_PER_STEP) {
      return {
        error: `${step} is at its reentry limit and has used its over-limit approval (${OVER_LIMIT_PER_STEP} per step); `
          + "split the rest into another PR, or abort the workflow",
      };
    }
    if (answer.over_limit !== true) {
      return { error: `${step} is at its reentry limit and answer #${answerSeq} is not an over-limit approval; ${reissue}` };
    }
  }
  return {
    answer,
    usedEvent: { kind: "accept_answer_used", answer_seq: answerSeq, step, accept, over_limit: held },
    display: `answer#${answerSeq}: ${answer.question}`,
  };
}

module.exports = { acceptGate, answerUnusableReason, overLimitUses, parseAnswerRef, answerRefHint, usedEventOf };
