"use strict";
// Preload for the #3143 S9 fail-closed case (reentry-cases.js): with CC_REENTRY_WRITE_THROW=1 the
// child's state writer refuses any write that adds a step_reentry event, the way a failed
// step_reentry append looks to `next-step --gate`. Other writes pass through unchanged.
const path = require("path");

if (process.env.CC_REENTRY_WRITE_THROW === "1") {
  const core = require(path.join(__dirname, "..", "..", "..", "hooks", "workflow-state", "state-io", "core"));
  const original = core.writeStateLocked;
  const count = (s) => ((s && Array.isArray(s.events)) ? s.events : []).filter((e) => e && e.kind === "step_reentry").length;
  core.writeStateLocked = function writeStateLockedFault(sessionId, next) {
    let before = 0;
    try { before = count(core.readRawState(sessionId)); } catch (_) { before = 0; }
    if (count(next) > before) throw new Error("fixture: step_reentry write failed (CC_REENTRY_WRITE_THROW)");
    return original.apply(this, arguments);
  };
}
