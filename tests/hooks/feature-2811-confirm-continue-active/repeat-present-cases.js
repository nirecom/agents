"use strict";
// #2935 b2 cases: a plan presented again in a later
// prompt turn, after the first continue was not echoed, continues again; within one prompt turn the
// continue stays capped at one. The diagnostic records whether the second receipt inherited the first
// continuedAt (the carryMark cause, detail R5). check(name, ok, detail) is the entry file's reporter.
const P = require("../../lib/presentation-record-fixture");
const H = require("./helpers");
const { R } = P;
const { A, T } = R;

let tag = 9350;
// presentOnce(s, active) -> {st, close}: one prompt turn's presentation of the outline, recorded by
// bin/plan-link, closed on its line, then the Stop with stop_hook_active = active. The cases open each
// prompt turn themselves and the real bin/plan-link writes the record, so H.turn does neither.
function presentOnce(s, active) {
  const pv = P.presentVia(s, ["outline"]);
  const tp = H.turn(s, ["outline"], [A("a-anchor", T(pv.close))], { samePromptTurn: true, records: false });
  return { st: H.stopOf(s, tp, { active, last: pv.close }), close: pv.close };
}
const receiptOf = (sid) => R.readReceiptRaw(sid, "outline");
const fresh = () => {
  const s = R.sessionAt("outline", { tag: ++tag });
  P.newPromptTurn(s.sid);
  return s;
};

function firstContinues(check) {
  const { st } = presentOnce(fresh(), false);
  check("b2 baseline: the first presentation of the outline continues once", H.isContinue(st, "outline"), { rc: st.rc, out: st.out });
}

function laterTurnContinuesAgain(check) {
  for (const active of [false, true]) {
    const s = fresh();
    const first = presentOnce(s, false);
    check(`b2 (active=${active}): turn 1 continues`, H.isContinue(first.st, "outline"), first.st.out);
    // The continue is not echoed; the user writes a new prompt and the model presents the same plan.
    P.newPromptTurn(s.sid);
    const second = presentOnce(s, active);
    check(`b2 (active=${active}): both presentations show the same line (unchanged plan)`, second.close === first.close, { a: first.close, b: second.close });
    check(`b2 (active=${active}): the unchanged outline presented in a new prompt turn continues again`, H.isContinue(second.st, "outline"),
      { rc: second.st.rc, out: second.st.out, receipt: receiptOf(s.sid) });
  }
}

function samePromptTurnCapped(check) {
  const s = fresh();
  const first = presentOnce(s, false);
  check("b2 control: the first Stop continues", H.isContinue(first.st, "outline"), first.st.out);
  const again = presentOnce(s, true);
  check("b2 control: the same plan presented again inside one prompt turn does not continue twice", H.silent(again.st), { rc: again.st.rc, out: again.st.out });
}

function causeNotCarriedMark(check) {
  const s = fresh();
  presentOnce(s, false);
  const mark1 = (receiptOf(s.sid) || {}).continuedAt;
  check("b2 diagnostic: turn 1 leaves a continuedAt", typeof mark1 === "string" && mark1 !== "", receiptOf(s.sid));
  P.newPromptTurn(s.sid);
  const second = presentOnce(s, true);
  const r2 = receiptOf(s.sid) || {};
  const carried = r2.continuedAt === mark1;
  // Logged for the R5 decision whatever the verdict: carried=true with a silent Stop is the carryMark cause.
  process.stdout.write(`# b2 diagnostic: carried=${carried} stop.rc=${second.st.rc} mark1=${mark1} mark2=${r2.continuedAt}\n`);
  check("b2 diagnostic (R5): the turn-2 receipt does not inherit the turn-1 continuedAt", !carried, { mark1, mark2: r2.continuedAt });
}

module.exports = { firstContinues, laterTurnContinuesAgain, samePromptTurnCapped, causeNotCarriedMark };
