"use strict";
// hooks/workflow-state/reentry/count.js — reentry counts, the hold and the reset-gate ask (#3143).

const { REENTRY_LIMIT } = require("./constants");
const { reentriesOf } = require("./window");

const countReentries = (events, step) => reentriesOf(events, step).length;

function latestReentry(events, step) {
  const list = reentriesOf(events, step);
  return list.length ? list[list.length - 1] : null;
}

// isReentryHeld — at the limit, and neither the reset gate nor a reentry_approval released the latest reentry.
function isReentryHeld(events, step) {
  if (countReentries(events, step) < REENTRY_LIMIT) return false;
  const last = latestReentry(events, step);
  if (last.approved_by) return false;
  return !(events || []).some((e) => e && e.kind === "reentry_approval" && e.step === step && e.seq > last.seq);
}

// limitSteps(view, events, target, sid) -> the steps from target on that this reset takes to the limit:
// those that reenter (#3038 reentersOnReset — complete, or a review row in the current window). sid is
// required: the review record is read by it, and a call without one throws rather than falling back.
function limitSteps(view, events, target, sid) {
  const { VALID_STEPS } = require("../state-io/core");
  const { reentersOnReset } = require("./reenters");
  if (!sid) throw new Error("limitSteps: sid is required");
  return VALID_STEPS.slice(VALID_STEPS.indexOf(target)).filter((s) =>
    reentersOnReset(sid, events, view, s) && countReentries(events, s) + 1 >= REENTRY_LIMIT);
}

// findValidResetAsk — the latest reentry_ask, only when it is this call's, names target, covers
// limit and no step_reentry has consumed it yet; otherwise null.
function findValidResetAsk(events, target, limit, toolUseId) {
  const list = events || [];
  let ask = null;
  for (const e of list) if (e && e.kind === "reentry_ask") ask = e;
  if (!ask || !toolUseId || ask.tool_use_id !== toolUseId || ask.target !== target) return null;
  if (!Array.isArray(ask.steps) || !limit.every((s) => ask.steps.includes(s))) return null;
  if (list.some((e) => e && e.kind === "step_reentry" && e.ask_seq === ask.seq)) return null;
  return ask;
}

module.exports = { countReentries, latestReentry, isReentryHeld, limitSteps, findValidResetAsk };
