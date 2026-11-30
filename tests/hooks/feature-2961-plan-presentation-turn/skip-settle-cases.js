"use strict";
// Skip-settle cases called from ../feature-2961-plan-presentation-turn.js, which owns the case markers.
// #3074 (the #3178 session): outline skipped, the detail stage's TR3 `outline-detail` key was null,
// so the CONTINUE run-0002 never settled and the gate re-armed run-0003 on an unchanged plan. With
// the skip value in the key (#3170 S1-3), run-0002 settles the stage and no further run is armed.
// Real arm / finalize writers and the real `next-step --gate` child.
// TL3 gap: the live #3178 session derived its plan session id from a timestamped workflow id; this
// fixture uses one UUID for both the supervisor state and the plan files.
const assert = require("node:assert");
const path = require("node:path");

const D = require("../feature-2853-pre-confirm-audit/driver");
const { F } = D.X;
const ON = { CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on" };

// skippedOutline() -> sid at the detail stage with outline skipped, TR1 settled (run-0001) and the
// detail stage's TR3 run settled CONTINUE on the current plan (run-0002), as in #3178.
function skippedOutline() {
  const sid = D.X.uuidSid(3074);
  F.writePlan(sid, "intent");
  F.writePlan(sid, "detail");
  F.writeState(sid, {
    workflow_init: "complete", clarify_intent: "complete", research: "complete", outline: "skipped", detail: "pending",
  }, [{ step: "clarify_intent" }]);
  const r1 = D.S.settle(sid, "intent", "CONTINUE");
  const r2 = D.S.settle(sid, "detail", "CONTINUE");
  return { sid, r1, r2 };
}
const judge = (sid) => require(path.join(D.ROOT, "hooks/lib/pre-confirm-audit"))
  .judgeStage(sid, "detail", { plans_dir: process.env.WORKFLOW_PLANS_DIR, plan_session_id: sid });

function fixtureLedger() {
  const s = skippedOutline();
  assert.strictEqual(s.r1, "run-0001");
  assert.strictEqual(s.r2, "run-0002");
  assert.strictEqual((D.runEntry(s.sid, "run-0002") || {}).outcome, "terminal");
  assert.deepStrictEqual((D.runEntry(s.sid, "run-0002") || {}).tr_ids, ["TR3"]);
}

function skippedSettles() {
  const s = skippedOutline();
  const j = judge(s.sid);
  assert.strictEqual(j.state, "settled-continue", D.show(j));
  assert.strictEqual(j.runId, "run-0002");
}

function skippedKeysNonNull() {
  const s = skippedOutline();
  const keys = (D.runEntry(s.sid, "run-0002") || {}).input_key || {};
  for (const id of ["outline-detail", "declared-files-snapshot"]) assert.ok(keys[id], `${id} key is ${keys[id]}`);
}

function gateArmsNoRun() {
  const s = skippedOutline();
  const before = D.countOf(s.sid, "TR3");
  const g = D.gate(s.sid, ON);
  assert.strictEqual(D.runEntry(s.sid, "run-0003"), null, g.out || g.err);
  assert.strictEqual(D.countOf(s.sid, "TR3"), before);
  assert.notStrictEqual(g.action, "audit-wait", g.out || g.err);
  assert.match(g.reason, /pre-confirm-audit:settled-continue/);
}

function repeatedGatesNoClimb() {
  const s = skippedOutline();
  const before = D.countOf(s.sid, "TR3");
  for (let i = 0; i < 3; i++) D.gate(s.sid, ON);
  assert.strictEqual(D.countOf(s.sid, "TR3"), before, D.show(D.audit(s.sid).audit_run_counts));
  assert.strictEqual(D.ledgerOf(s.sid).length, 2, D.show(D.ledgerOf(s.sid).map((e) => e.id)));
}

function absentNotSkippedUnsettled() {
  const sid = D.X.uuidSid(3075);
  F.writePlan(sid, "intent");
  F.writePlan(sid, "detail");
  F.writeState(sid, {
    workflow_init: "complete", clarify_intent: "complete", research: "complete", outline: "complete", detail: "pending",
  }, [{ step: "clarify_intent" }]);
  D.S.settle(sid, "intent", "CONTINUE");
  D.S.settle(sid, "detail", "CONTINUE");
  assert.notStrictEqual(judge(sid).state, "settled-continue");
}

function changedDetailReopens() {
  const s = skippedOutline();
  D.editPlan(s.sid, "detail", 1);
  assert.strictEqual(judge(s.sid).state, "unsettled");
}

module.exports = {
  fixtureLedger, skippedSettles, skippedKeysNonNull, gateArmsNoRun, repeatedGatesNoClimb,
  absentNotSkippedUnsettled, changedDetailReopens,
};
