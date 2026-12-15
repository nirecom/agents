"use strict";
// #2935 round 2 (C1, C4): the recovery never forms a receipt from a text the Stop blocked, and it
// does not read the same closed turns twice.
// C1: Stop hook feedback after the final line, the record's blockedAt (written by the real Stop when
// it blocks) and the Stop's own judgment re-run on the turn each keep the receipt unformed; the line
// presented again correctly after the block recovers.
// C4: a record no closed turn recovers keeps a cursor (recoveryFrom) at the last real prompt, and a
// later read skips the turns before it; the background (Stop) recovery gives a record up after
// MAX_BACKGROUND_CUTS budget cuts while the CONFIRM echo still recovers it.
const assert = require("node:assert/strict");
const path = require("node:path");
const PRF = require("../../lib/presentation-record-fixture");
const { R } = PRF;
const { U, A, T, W, TR, BASH, STOPFB } = R;

const RTR = require(path.join(R.ROOT, "hooks/lib/record-to-receipt"));
const RCV = require(path.join(R.ROOT, "hooks/lib/record-to-receipt/recover"));
const PR = require(path.join(R.ROOT, "hooks/lib/presentation-receipt"));

let tag = 9900;
const ts = () => { PRF.sleepMs(15); return new Date().toISOString(); };
const stampAll = (entries) => entries.map((e) => PRF.stamped(e, ts()));
const CONFIRM = () => BASH(R.echoOf("outline"), "b-confirm");
const FEEDBACK = "[confirm-plan] Layer 2/follow-up: stage-valid follow-up Skill not found after CONFIRM_OUTLINE";

function recorded() {
  const s = R.sessionAt("outline", { tag: ++tag });
  PRF.newPromptTurn(s.sid);
  R.recordPresentation(s.sid, "outline");
  PRF.sleepMs(15);
  const record = PRF.readRecord(s.sid, "outline");
  assert.ok(record && record.awaitsSentinel === true && !record.spentAt, `fixture: an unspent awaiting record: ${JSON.stringify(record)}`);
  return { s, record, close: "Here is the plan.\n\n" + R.linesFor(s.sid, "outline").urlLine };
}
const recover = (s, entries, o) => RTR.recoverPending(Object.assign({
  sid: s.sid, transcriptPath: R.writeTranscript(s.sid, entries), deadline: Date.now() + 60000,
}, o || {}));
const recordOf = (s) => PRF.readRecord(s.sid, "outline");
function noReceipt(s, got, why) {
  assert.deepEqual(got, [], `${why}: recovered ${JSON.stringify(got)}`);
  assert.ok(!R.receiptExists(s.sid, "outline"), `${why}: a receipt was written`);
}
function receiptAt(s, record, got, anchorUuid) {
  assert.deepEqual(got, ["outline"], `the outline is recovered: ${JSON.stringify(got)}`);
  const r = PR.readReceipt(s.sid, "outline");
  assert.ok(r.ok && r.receipt.recordId === record.recordId, `the receipt binds the record: ${JSON.stringify(r)}`);
  assert.equal(r.receipt.anchorUuid, anchorUuid, "the receipt is anchored on the re-presented line");
}

// C1-a: the line is the turn's final text, but Stop hook feedback follows it: the Stop blocked it.
function feedbackAfterLine() {
  const { s, close } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close)), STOPFB(FEEDBACK, "u-fb"), U("go on", "u-next")]));
  noReceipt(s, got, "Stop hook feedback after the final line");
}

// C1-b: blockedAt alone (no feedback in the transcript, the turn passes the re-judgment) excludes a
// turn at or before it; markBlocked marks only a record whose line closes the text.
function blockedAtExcludes() {
  const { s, close } = recorded();
  const entries = stampAll([U("write the plan", "u-p"), A("a-line", T(close)), U("go on", "u-next")]);
  RTR.markBlocked(s.sid, "Here is the plan.\n\nnot the line", entries[1].timestamp);
  assert.equal(recordOf(s).blockedAt, undefined, "a text without the line marks nothing");
  RTR.markBlocked(s.sid, close, entries[1].timestamp);
  assert.equal(recordOf(s).blockedAt, entries[1].timestamp, "markBlocked stamps the blocked text's time");
  noReceipt(s, recover(s, entries), "a turn at blockedAt");
}

// C1-c: no feedback and no blockedAt (the Stop was cut short before it marked), but the Stop's
// judgment of the turn blocks it (Layer 2: CONFIRM without its follow-up skill): no receipt.
function rejudgedBlocked() {
  const { s, close } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", CONFIRM(), T(close)), U("go on", "u-next")]));
  noReceipt(s, got, "the re-judgment blocks the turn");
  assert.equal(recordOf(s).blockedAt, undefined, "fixture: only the re-judgment rejected it");
}

// C1-d: the real Stop blocks the turn and marks blockedAt; the model presents the line again after
// the feedback, in the same prompt turn, and that turn recovers on the second line.
function stopBlocksThenRepresented() {
  const s = R.sessionAt("outline", { tag: ++tag });
  const plan = R.linesFor(s.sid, "outline").plan;
  const close = "Here is the plan.\n\n" + R.linesFor(s.sid, "outline").urlLine;
  R.presentTurn(s, ["outline"], close, { record: true });
  const record = recordOf(s);
  const turn = stampAll([U("write the plan", "u-p"), A("a-w1", W(plan, "w1")), TR("w1", "u-tr1"), A("a-line", CONFIRM(), T(close))]);
  const st = R.stop(s.sid, R.writeTranscript(s.sid, turn));
  assert.ok(st.blocked, `the Stop blocks the Layer 2 turn: ${st.out}`);
  assert.equal(recordOf(s).blockedAt, turn[3].timestamp, "the Stop marked the record blocked at the blocked text");
  noReceipt(s, recover(s, turn.concat(stampAll([STOPFB(st.reason, "u-fb"), U("go on", "u-next")]))), "the blocked turn");
  const again = turn.concat(stampAll([STOPFB(st.reason, "u-fb"), A("a-line2", T(close)), U("go on", "u-next")]));
  receiptAt(s, record, recover(s, again), "a-line2");
}

// C4-a: a read that recovers nothing moves the cursor to the last real prompt; the line of a turn
// before the cursor is not read again, a later turn's line is.
function cursorSkipsReadTurns() {
  const { s, close, record } = recorded();
  const [up, line, next] = stampAll([U("write the plan", "u-p"), A("a-line", T(close)), U("go on", "u-next")]);
  noReceipt(s, recover(s, [up, PRF.stamped(A("a-other", T("No plan line here.")), line.timestamp), next]), "no line yet");
  assert.equal(recordOf(s).recoveryFrom, next.timestamp, "the cursor is the last real prompt");
  assert.ok(Date.parse(line.timestamp) > Date.parse(record.versions[0].recordedAt), "fixture: only the cursor is past the line");
  noReceipt(s, recover(s, [up, line, next]), "a line before the cursor");
  const later = stampAll([A("a-line2", T(close)), U("next", "u-next2")]);
  receiptAt(s, record, recover(s, [up, line, next].concat(later)), "a-line2");
}

// C4-b: each background read the deadline cuts counts one cut; at MAX_BACKGROUND_CUTS the background
// recovery skips the record, while the CONFIRM echo (not background) still recovers it.
function backgroundGivesUp() {
  const { s, close } = recorded();
  const entries = stampAll([U("write the plan", "u-p"), A("a-line", T(close)), U("go on", "u-next")]);
  for (let i = 1; i <= RCV.MAX_BACKGROUND_CUTS; i++) {
    noReceipt(s, recover(s, entries, { deadline: Date.now() - 1, background: true }), `cut ${i}`);
    assert.equal(recordOf(s).recoveryCuts, i, `cut ${i} is counted`);
  }
  assert.equal(RCV.MAX_BACKGROUND_CUTS, 3, "the Stop gives a record up after three cuts");
  noReceipt(s, recover(s, entries, { background: true }), "the background recovery gave the record up");
  assert.equal(recordOf(s).recoveryCuts, RCV.MAX_BACKGROUND_CUTS, "a skipped record counts no further cut");
  const e = R.echo(s.sid, "outline", { transcriptPath: R.writeTranscript(s.sid, entries) });
  assert.ok(e.dialog && !e.denied, `the CONFIRM echo still recovers it: ${JSON.stringify(e.json)}`);
  assert.ok(recordOf(s).spentAt, "the dialog spent the record");
}

const CASES = [
  ["C1 Stop hook feedback after the final line: no receipt", feedbackAfterLine],
  ["C1 blockedAt excludes the turn at or before it: no receipt", blockedAtExcludes],
  ["C1 the Stop's judgment re-run blocks the turn: no receipt", rejudgedBlocked],
  ["C1 the real Stop marks blockedAt; the line presented again after the block recovers", stopBlocksThenRepresented],
  ["C4 the cursor keeps a later read off the turns already read", cursorSkipsReadTurns],
  ["C4 the background recovery gives up after three cuts; the CONFIRM echo still recovers", backgroundGivesUp],
];

module.exports = { CASES };
