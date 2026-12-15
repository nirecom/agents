"use strict";
// #2741 null-tail cases: a turn whose tail the Stop hook reads as kind "none" (the last assistant
// entry's content is not an array) neither discards nor rewrites the earlier receipt. After it, the
// CONFIRM of the unchanged plan reaches the dialog and the CONFIRM of an edited plan is denied with
// cause content (#2780/#2771 policy: the receipt is bound to what was presented, so it stays).
// The presentation is recorded by bin/plan-link (the recording writer), so the case holds both
// before and after #2935. check(name, ok, detail) is the entry file's reporter.
const fs = require("fs");
const P = require("../../lib/presentation-record-fixture");
const H = require("./helpers");
const { R } = P;
const { U, A, T } = R;

// presentAndNullTail(tag) -> {s, before}: outline presented and continued, then a later prompt turn
// whose last assistant entry has string content (readTail kind "none"). before is the receipt text.
function presentAndNullTail(check, tag, label) {
  const s = R.sessionAt("outline", { tag });
  P.newPromptTurn(s.sid);
  const pv = P.presentVia(s, ["outline"]);
  const st1 = H.stopOf(s, H.turn(s, ["outline"], [A("a-anchor", T(pv.close))]), { last: pv.close });
  check(`${label}: the presentation turn continues and leaves a receipt`, H.isContinue(st1, "outline") && H.rcpt(s.sid, "outline") !== null, { rc: st1.rc, out: st1.out });
  const before = fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8");
  P.newPromptTurn(s.sid);
  const tp = R.writeTranscript(s.sid, [U("thanks, one moment", "u-next"), H.STR("a-str", "plain string content")]);
  const st2 = H.stopOf(s, tp, { last: "plain string content" });
  check(`${label}: the kind-none turn does not block and does not continue`, st2.rc === 0 && !st2.continued, { rc: st2.rc, out: st2.out });
  check(`${label}: the kind-none turn keeps the receipt byte-for-byte`, fs.readFileSync(R.receiptPath(s.sid, "outline"), "utf8") === before, H.rcpt(s.sid, "outline"));
  return { s, before };
}

function nullTail(check) {
  const a = presentAndNullTail(check, 8191, "unchanged");
  const ea = R.echo(a.s.sid, "outline");
  check("unchanged: CONFIRM_OUTLINE after the kind-none turn reaches the dialog (not denied)", ea.dialog && !ea.denied, { rc: ea.rc, msg: ea.msg, json: ea.json });

  const b = presentAndNullTail(check, 8192, "edited");
  fs.appendFileSync(b.s.plan, "\nedited after the kind-none turn\n");
  const eb = R.echo(b.s.sid, "outline");
  const why = JSON.stringify(eb.json);
  check("edited: CONFIRM_OUTLINE after the kind-none turn is denied", eb.denied, { rc: eb.rc, json: eb.json });
  check("edited: the deny names cause content (the plan changed after it was presented)", /\(content\)/.test(why), why.slice(0, 300));
}

module.exports = { nullTail };
