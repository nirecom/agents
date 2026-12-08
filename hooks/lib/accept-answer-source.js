"use strict";
// accept-answer-source.js — the metadata.source payload grammar v1 of the accept dialog (#3249 S2-1):
// <DIALOG_ID>~v1;s=<step>;a=<accept>;o=<0|1>. decode reads all of it or nothing (null). questionFor
// builds the one canonical question and its Approve:/Reject: labels the record hook compares against.
// No text carries `>` (the reentry_approval reason rule). Contract: docs/architecture/claude-code/accept-answer-gate.md.

const DIALOG_ID = "workflow.accept-approval";
const ACCEPTS = Object.freeze(["review-tests-warnings", "run-tests-baseline-unobserved", "run-tests-unrunnable", "reentry-approval"]);
const WHAT = Object.freeze({
  "review-tests-warnings": "accept the remaining review_tests warnings without another review round",
  "run-tests-baseline-unobserved": "complete run_tests with failures whose baseline was not observed",
  "run-tests-unrunnable": "complete run_tests with contract-unrunnable tests left unrun",
  "reentry-approval": "approve one more reentry round",
});

const validSteps = () => require("../workflow-state/state-io/core").VALID_STEPS;

// encode({step, accept, over_limit}) -> the v1 string, or null when any part is outside the grammar.
function encode(o) {
  if (!o || typeof o !== "object" || !validSteps().includes(o.step) || !ACCEPTS.includes(o.accept)) return null;
  if (typeof o.over_limit !== "boolean") return null;
  return `${DIALOG_ID}~v1;s=${o.step};a=${o.accept};o=${o.over_limit ? 1 : 0}`;
}

// decode(value) -> {step, accept, over_limit}, or null.
function decode(value) {
  if (typeof value !== "string") return null;
  const prefix = `${DIALOG_ID}~`;
  if (!value.startsWith(prefix)) return null;
  const parts = value.slice(prefix.length).split(";");
  const KEYS = ["s", "a", "o"];
  if (parts.length !== KEYS.length + 1 || parts[0] !== "v1") return null;
  const f = {};
  for (let i = 0; i < KEYS.length; i++) {
    const p = parts[i + 1];
    if (!p.startsWith(`${KEYS[i]}=`)) return null;
    f[KEYS[i]] = p.slice(2);
  }
  if (!validSteps().includes(f.s) || !ACCEPTS.includes(f.a) || (f.o !== "0" && f.o !== "1")) return null;
  return { step: f.s, accept: f.a, over_limit: f.o === "1" };
}

// questionFor({step, accept, over_limit}) -> {question, options:[{label, description}]}, or null.
function questionFor(d) {
  if (!d || typeof d !== "object" || !ACCEPTS.includes(d.accept) || typeof d.step !== "string") return null;
  const over = d.over_limit === true
    ? " This step is at its reentry limit: this is the over-limit approval, allowed once per step."
    : "";
  return {
    question: `Accept for ${d.step}: ${WHAT[d.accept]}?${over}`,
    options: [
      { label: `Approve: ${d.accept}`, description: `Let the ${d.accept} sentinel settle ${d.step} on this answer.` },
      { label: `Reject: ${d.accept}`, description: `Do not settle ${d.step}; run the review or split the work instead.` },
    ],
  };
}

module.exports = { DIALOG_ID, ACCEPTS, encode, decode, questionFor };
