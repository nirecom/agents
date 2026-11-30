"use strict";
// hooks/workflow-state/upstream-b/record.js — the upstream_b_choice event (#3170 S4): its schema and
// the events a human B answer to the upstream-inconsistency dialog yields.

const src = require("../../lib/upstream-b-source");

const B_LABEL_RE = /^B(?:$|[: ])/;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n >= 0;

// upstreamBEventError(event) -> the schema error of an upstream_b_choice, or null. Names fields, never values.
function upstreamBEventError(event) {
  if (event.dialog_id !== src.DIALOG_ID) return "event.dialog_id must be the upstream-inconsistency dialog";
  if (!src.FORMATS.includes(event.format)) return "event.format is outside the review formats";
  const run = event.review_run;
  if (!isObj(run) || !isCount(run.cycle) || !isCount(run.reentry) || !isCount(run.round)) {
    return "event.review_run must hold integer cycle, reentry and round";
  }
  const c = event.concern;
  if (!isObj(c) || !src.KINDS.includes(c.kind) || typeof c.id !== "string" || !c.id) {
    return "event.concern must hold a known kind and an id";
  }
  if (!src.STEPS.includes(event.return_step)) return "event.return_step is outside the B return steps";
  if (typeof event.tool_use_id !== "string" || !event.tool_use_id) return "event.tool_use_id must be a non-empty string";
  return null;
}

// resetEventError(event) -> the error of a reset event's optional upstream_b_seq, or null.
function resetEventError(event) {
  if (Object.prototype.hasOwnProperty.call(event, "upstream_b_seq") && !Number.isInteger(event.upstream_b_seq)) {
    return "event.upstream_b_seq must be an integer";
  }
  return null;
}

function askSkipEventError(event) {
  const { VALID_STEPS } = require("../state-io/core");
  if (!VALID_STEPS.includes(event.target)) return "event.target is outside VALID_STEPS";
  if (!Number.isInteger(event.upstream_b_seq)) return "event.upstream_b_seq must be an integer";
  if (typeof event.tool_use_id !== "string" || !event.tool_use_id) return "event.tool_use_id must be a non-empty string";
  return null;
}

// eventError(event) -> the #3170 schema error of upstream_b_choice / upstream_b_ask_skip / reset, or null.
function eventError(event) {
  if (event.kind === "upstream_b_choice") return upstreamBEventError(event);
  if (event.kind === "upstream_b_ask_skip") return askSkipEventError(event);
  if (event.kind === "reset") return resetEventError(event);
  return null;
}

// chosenB(value) — whether an answer (a label or an array of labels) picks option B.
function chosenB(value) {
  const labels = Array.isArray(value) ? value : [value];
  return labels.some((l) => typeof l === "string" && B_LABEL_RE.test(l));
}

// bEventsFor({payload, questions, answers, toolUseId}) -> the upstream_b_choice events of the B answers;
// [] when the payload does not decode or the questions do not line up with q one to one, in order.
function bEventsFor(o) {
  const d = src.decode(o.payload);
  const qs = Array.isArray(o.questions) ? o.questions : [];
  if (!d || qs.length !== d.items.length || !isObj(o.answers)) return [];
  const out = [];
  for (let i = 0; i < qs.length; i++) {
    const text = qs[i] && typeof qs[i].question === "string" ? qs[i].question : "";
    const item = d.items[i];
    if (!text.startsWith(`${item.id}: `)) return [];
    if (!chosenB(o.answers[text])) continue;
    out.push({
      kind: "upstream_b_choice", dialog_id: src.DIALOG_ID, format: d.format,
      review_run: { cycle: d.cycle, reentry: d.reentry, round: d.round },
      concern: { kind: item.kind, id: item.id }, return_step: item.step, tool_use_id: o.toolUseId,
      provenance: "observed", origin: "record-upstream-b-answer",
    });
  }
  return out;
}

module.exports = { eventError, upstreamBEventError, resetEventError, chosenB, bEventsFor };
