"use strict";
// #2935 b1 cases: a presentation whose Stop never
// wrote the receipt is recovered from its unspent record even when a notification turn without a URL
// line came in between: by the next Stop (which then continues, b3) and by the CONFIRM-time recovery.
// A record whose line never reached the transcript, or no record at all, recovers nothing.
// The killed Stop is modelled by not running it.
const assert = require("node:assert/strict");
const PRF = require("../../lib/presentation-record-fixture");
const H = require("../feature-2811-confirm-continue-active/helpers");
const { R } = PRF;
const { U, A, T, W, TR } = R;
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };

let tag = 9370;
const ts = () => { PRF.sleepMs(15); return new Date().toISOString(); };
const NOTED = "Noted; the background task finished.";

// killedPresentation(o) -> {s, entries}: turn 1 shows the outline through bin/plan-link (o.record
// false: no plan-link run, the line is typed from the fixture) and closes on its line (o.lineInTranscript
// false: the closing entry never reached the transcript); its Stop never runs. Then a notification
// turn with no URL line. entries are timestamped after the record.
function killedPresentation(o) {
  const x = Object.assign({ record: true, lineInTranscript: true }, o || {});
  const s = R.sessionAt("outline", { tag: ++tag });
  PRF.newPromptTurn(s.sid);
  const close = x.record ? PRF.presentVia(s, ["outline"]).close : "Here is the plan.\n\n" + R.linesFor(s.sid, "outline").urlLine;
  R.turnMarker(s.sid, "outline", s.plan);
  const entries = [PRF.stamped(U("write the plan", "u-p1"), ts()), PRF.stamped(A("a-w1", W(s.plan, "w1")), ts()), PRF.stamped(TR("w1", "u-tr1"), ts())];
  entries.push(PRF.stamped(A("a-anchor", T(x.lineInTranscript ? close : "Here is the plan, see above.")), ts()));
  PRF.newPromptTurn(s.sid);
  entries.push(PRF.stamped(U("<task-notification>background task finished</task-notification>", "u-n"), ts()));
  entries.push(PRF.stamped(A("a-n", T(NOTED)), ts()));
  return { s, entries };
}

function nextStopRecovers() {
  const { s, entries } = killedPresentation();
  assert.ok(!R.receiptExists(s.sid, "outline"), "precondition: the killed Stop left no receipt");
  const st = H.stopOf(s, R.writeTranscript(s.sid, entries), { last: NOTED });
  assert.ok(R.receiptExists(s.sid, "outline"), `no receipt recovered: rc=${st.rc} out=${st.out}`);
  assert.ok(H.isContinue(st, "outline"), `no continue after recovery: rc=${st.rc} out=${st.out}`);
}

function confirmRecoversAcrossNotification() {
  const { s, entries } = killedPresentation();
  PRF.newPromptTurn(s.sid);
  entries.push(PRF.stamped(U("looks good", "u-p3"), ts()));
  const e = R.echo(s.sid, "outline", { transcriptPath: R.writeTranscript(s.sid, entries) });
  assert.ok(e.dialog && !e.denied, `CONFIRM denied although the outline was shown: ${show(e.json)}`);
}

function noRecordDenies() {
  const { s, entries } = killedPresentation({ record: false });
  entries.push(PRF.stamped(U("looks good", "u-p3"), ts()));
  const e = R.echo(s.sid, "outline", { transcriptPath: R.writeTranscript(s.sid, entries) });
  assert.ok(e.denied && !e.dialog, `a receipt was made without a record: ${show(e.json)}`);
}

function lineNeverShownRecoversNothing() {
  const { s, entries } = killedPresentation({ lineInTranscript: false });
  const st = H.stopOf(s, R.writeTranscript(s.sid, entries), { last: NOTED });
  assert.ok(!st.continued, `continued without a shown line: ${st.out}`);
  assert.ok(!R.receiptExists(s.sid, "outline"), "a receipt was made for a line never shown");
}

module.exports = { nextStopRecovers, confirmRecoversAcrossNotification, noRecordDenies, lineNeverShownRecoversNothing };
