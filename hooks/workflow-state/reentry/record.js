"use strict";
// hooks/workflow-state/reentry/record.js — writing step_reentry events and their schema (#3143).

const { REENTRY_CAUSES, NON_REENTRY_ORIGINS, RESET_GATE_APPROVER } = require("./constants");

class ReentryUnrecordedError extends Error {
  constructor(message) {
    super(message);
    this.name = "ReentryUnrecordedError";
  }
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const wasComplete = (view, step) => (((view && view.steps) || {})[step] || {}).status === "complete";

// reentryEventError(event) -> the schema error of a reentry event kind, or null. Names fields, never values.
function reentryEventError(event) {
  const { VALID_STEPS } = require("../state-io/core");
  if (event.kind === "step_reentry") {
    if (!REENTRY_CAUSES.includes(event.cause)) return `event.cause must be one of: ${REENTRY_CAUSES.join(", ")}`;
    if (!nonEmpty(event.trigger_id)) return "event.trigger_id must be a non-empty string";
    if (hasOwn(event, "approved_by") || hasOwn(event, "ask_seq")) {
      if (event.approved_by !== RESET_GATE_APPROVER) return `event.approved_by must be ${RESET_GATE_APPROVER}`;
      if (!Number.isInteger(event.ask_seq)) return "event.ask_seq must be an integer with approved_by";
    }
  }
  if (event.kind === "reentry_approval") {
    const r = event.reason;
    if (typeof r !== "string" || r.replace(/\s/g, "").length < 3 || r.includes(">")) {
      return "event.reason must hold at least 3 non-space characters and no '>'";
    }
    if (!Number.isInteger(event.answer_seq)) return "event.answer_seq must be an integer (the accept_answer it consumes)";
  }
  if (event.kind === "reentry_ask") {
    if (!VALID_STEPS.includes(event.target)) return "event.target is outside VALID_STEPS";
    if (!Array.isArray(event.steps) || event.steps.length === 0 || !event.steps.every((s) => VALID_STEPS.includes(s))) {
      return "event.steps must be a non-empty array of VALID_STEPS";
    }
    if (!nonEmpty(event.tool_use_id)) return "event.tool_use_id must be a non-empty string";
  }
  return null;
}

// reentryEventFor(view, events, step, {cause, triggerId, origin, provenance, approvedBy, askSeq}) ->
// a step_reentry, or null when one with the same trigger_id is already in events.
function reentryEventFor(view, events, step, o) {
  if ((events || []).some((e) => e && e.kind === "step_reentry" && e.step === step && e.trigger_id === o.triggerId)) return null;
  const e = {
    kind: "step_reentry", step, cause: o.cause, trigger_id: o.triggerId,
    provenance: o.provenance || "declared", origin: o.origin || "step-reentry",
  };
  if (o.approvedBy) Object.assign(e, { approved_by: o.approvedBy, ask_seq: o.askSeq });
  return e;
}

function recordStepReentry(sessionId, step, o) {
  const { appendEvents } = require("../state-io/events");
  return appendEvents(sessionId, (events, view) => reentryEventFor(view, events, step, o) || [], { origin: o.origin });
}

// withReentry(batchOrBuilder, {sid, cause, prefix, origin}) -> a builder that adds one step_reentry,
// trigger `<prefix>:<seq of the pending step_status>`, per step the batch takes to pending that
// reenters (#3038 reentersOnReset: complete, or a review row in the current window). o.sid is required.
function withReentry(batchOrBuilder, o) {
  if (!o || !o.sid) throw new Error("withReentry: o.sid is required");
  const { reentersOnReset } = require("./reenters");
  return (events, view) => {
    let batch = typeof batchOrBuilder === "function" ? batchOrBuilder(events, view) : batchOrBuilder;
    if (batch === null || batch === undefined) batch = [];
    if (!Array.isArray(batch)) batch = [batch];
    const out = batch.slice();
    batch.forEach((e, i) => {
      if (!e || e.kind !== "step_status" || e.status !== "pending" || !reentersOnReset(o.sid, events, view, e.step)) return;
      const r = reentryEventFor(view, events.concat(out), e.step, {
        cause: o.cause, triggerId: `${o.prefix}:${events.length + i + 1}`, origin: o.origin || e.origin, provenance: e.provenance,
      });
      if (r) out.push(r);
    });
    return out;
  };
}

// assertReentryRecorded(baseProjection, built) — the backstop: a complete -> pending outside the
// new-cycle origins must carry its step_reentry in the same batch.
function assertReentryRecorded(base, built) {
  for (const e of built) {
    if (!e || e.kind !== "step_status" || e.status !== "pending") continue;
    if (NON_REENTRY_ORIGINS.includes(e.origin) || !wasComplete(base, e.step)) continue;
    if (built.some((r) => r && r.kind === "step_reentry" && r.step === e.step)) continue;
    throw new ReentryUnrecordedError(`reentry-unrecorded: ${e.step} (${e.origin})`);
  }
}

module.exports = {
  ReentryUnrecordedError, reentryEventError, reentryEventFor, recordStepReentry, withReentry, assertReentryRecorded,
};
