"use strict";
// hooks/workflow-state/accept-answer/record.js — the accept_answer / accept_answer_used events (#3249 S2):
// their schema and the event a human Approve of the accept dialog yields.
// Contract: docs/architecture/claude-code/accept-answer-gate.md.

const src = require("../../lib/accept-answer-source");

const nonEmpty = (v) => typeof v === "string" && v.length > 0;

// eventError(event) -> the schema error of an accept_answer / accept_answer_used, or null. Names fields, never values.
function eventError(event) {
  if (!src.ACCEPTS.includes(event.accept)) return "event.accept is outside the accept kinds";
  if (typeof event.over_limit !== "boolean") return "event.over_limit must be a boolean";
  if (event.kind === "accept_answer") {
    if (event.dialog_id !== src.DIALOG_ID) return "event.dialog_id must be the accept dialog";
    if (!nonEmpty(event.question) || event.question.includes(">")) return "event.question must be a non-empty string without '>'";
    if (!nonEmpty(event.tool_use_id)) return "event.tool_use_id must be a non-empty string";
  }
  if (event.kind === "accept_answer_used" && !Number.isInteger(event.answer_seq)) return "event.answer_seq must be an integer";
  return null;
}

const firstLabel = (v) => (Array.isArray(v) ? (v.length === 1 ? v[0] : null) : v);

// sameOptions(shown, canon) -> true when the shown options equal the canonical ones in count, order, label and description.
const sameOptions = (shown, canon) => Array.isArray(shown) && shown.length === canon.length
  && canon.every((c, i) => shown[i] && shown[i].label === c.label && shown[i].description === c.description);

// answerEventFor({payload, questions, answers, toolUseId}) -> the accept_answer of a human Approve, or null
// when the payload does not decode, there is not exactly one question equal to questionFor's text and
// options, or the answer is not its Approve: label.
function answerEventFor(o) {
  const d = src.decode(o.payload);
  const qs = Array.isArray(o.questions) ? o.questions : [];
  const canon = src.questionFor(d);
  if (!d || !canon || qs.length !== 1 || !o.answers || typeof o.answers !== "object") return null;
  const text = qs[0] && qs[0].question;
  if (text !== canon.question || !sameOptions(qs[0].options, canon.options)) return null;
  const label = firstLabel(o.answers[text]);
  if (typeof label !== "string" || label !== canon.options[0].label) return null;
  return {
    kind: "accept_answer", dialog_id: src.DIALOG_ID, step: d.step, accept: d.accept, over_limit: d.over_limit,
    question: canon.question, tool_use_id: o.toolUseId, provenance: "observed", origin: "record-accept-answer",
  };
}

module.exports = { eventError, answerEventFor };
