"use strict";
// hooks/workflow-state/reentry/format-step.js — the workflow step a review format belongs to, and
// the reentry of that step as the review record reads it (#3143).

const fs = require("fs");
const { reentryWindow, reentriesOf } = require("./window");

// A format without a step (pm-review, code reviews outside a step) is always reentry 0.
const STEP_OF_FORMAT = Object.freeze({
  "outline-plan": "outline",
  "detail-plan": "detail",
  "security-plan": "detail",
  "test-review": "review_tests",
  "security-code": "review_security",
});

const stepOfFormat = (format) => (Object.prototype.hasOwnProperty.call(STEP_OF_FORMAT, format) ? STEP_OF_FORMAT[format] : null);

// readReentry(sid, format) -> {state: present|absent|unreadable, reentry, cause, openAt, headSeq}.
function readReentry(sid, format) {
  const none = (state, headSeq = null) => ({ state, reentry: 0, cause: null, openAt: null, headSeq });
  const io = require("../state-io");
  let p;
  try { p = io.getStatePath(sid); } catch { return none("unreadable"); }
  if (!fs.existsSync(p)) return none("absent");
  const st = io.readState(sid);
  if (!st || !Array.isArray(st.events)) return none("unreadable");
  const headSeq = st.events.length ? st.events[st.events.length - 1].seq : 0;
  const step = stepOfFormat(format);
  if (!step) return none("present", headSeq);
  const list = reentriesOf(st.events, step);
  const last = list.length ? list[list.length - 1] : null;
  return {
    state: "present", reentry: list.length, cause: last ? last.cause : null, headSeq,
    openAt: reentryWindow(st.events, step, st.created_at).openAt,
  };
}

module.exports = { STEP_OF_FORMAT, stepOfFormat, readReentry };
