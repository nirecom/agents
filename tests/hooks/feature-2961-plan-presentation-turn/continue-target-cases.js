"use strict";
// #2935 S6 continue-target cases: the one continue of a turn goes to the receipt of the current
// member (the first unsettled plan step in the state file); a receipt of another member formed in
// the same turn keeps no continuedAt, and a turn that presents no current member continues nothing.
// Presentations are recorded by bin/plan-link. Requires the caller's isolate() pins first.
const assert = require("node:assert/strict");
const P = require("../../lib/presentation-record-fixture");
const H = require("../feature-2811-confirm-continue-active/helpers");
const C = require("./common");
const { R } = P;
const { A, T } = R;

// presentTurn(s, stages) -> the Stop result of one prompt turn that shows `stages` via bin/plan-link.
function presentTurn(s, stages) {
  P.newPromptTurn(s.sid);
  const pv = P.presentVia(s, stages);
  return H.stopOf(s, H.turn(s, stages, [A("a-anchor", T(pv.close))]), { last: pv.close });
}

// Intent edited after its approval and shown again with the outline: both are unapproved and
// presented, the state's current step is outline, so only outline continues.
function currentOnly() {
  const s = C.at("outline");
  R.editIntent(s.sid);
  const st = presentTurn(s, ["intent", "outline"]);
  assert.ok(H.isContinue(st, "outline"), `continue for outline expected: rc=${st.rc} out=${st.out}`);
  assert.ok(!st.reason.includes("WORKFLOW_CONFIRM_INTENT"), st.reason);
  assert.ok(H.rcpt(s.sid, "intent") !== null, "the intent receipt is formed in the same turn");
  assert.ok(!H.marked(s.sid, "intent"), `the intent receipt must keep no continuedAt: ${C.show(H.rcpt(s.sid, "intent"))}`);
  assert.ok(H.marked(s.sid, "outline"), "the outline receipt carries the continue");
}

// At detail, only the edited intent is shown: it is presented, but it is not the current member,
// so no continue is emitted (and none is spent on the intent receipt).
function noCurrentMatch() {
  const s = C.at("detail");
  R.editIntent(s.sid, ["intent", "outline", "detail"]);
  const st = presentTurn(s, ["intent"]);
  assert.ok(!st.continued, `a continue for a member that is not current: rc=${st.rc} out=${st.out}`);
  assert.ok(st.rc === 0, `no block either: rc=${st.rc} out=${st.out}`);
  assert.ok(H.rcpt(s.sid, "intent") !== null, "the intent receipt is still formed");
  assert.ok(!H.marked(s.sid, "intent"), `no continuedAt spent on the intent receipt: ${C.show(H.rcpt(s.sid, "intent"))}`);
}

module.exports = { currentOnly, noCurrentMatch };
