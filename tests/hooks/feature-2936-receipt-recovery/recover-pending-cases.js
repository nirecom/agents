"use strict";
// #2935 b1: hooks/lib/record-to-receipt.js recoverPending called in-process on one unspent outline
// record. Only the final text of a turn closed by a later real user prompt may form the receipt: a
// tool_use after the line, other text after Stop feedback, or a turn still open forms none; a thinking
// item after the line does not break it. A transcript whose presentation lies beyond the first tail
// window recovers nothing once the deadline is spent (fail closed), and the same record recovers when
// the window may grow.
const assert = require("node:assert/strict");
const path = require("node:path");
const PRF = require("../../lib/presentation-record-fixture");
const { R } = PRF;
const { U, A, T, TR, BASH, STOPFB } = R;

const RTR = require(path.join(R.ROOT, "hooks/lib/record-to-receipt"));
const PR = require(path.join(R.ROOT, "hooks/lib/presentation-receipt"));

let tag = 9700;
const ts = () => { PRF.sleepMs(15); return new Date().toISOString(); };
const THINK = { type: "thinking", thinking: "the plan is shown; wait for the user" };

// recorded() -> {s, close, record}: an outline session whose record (awaiting CONFIRM_OUTLINE) was
// written in a fresh prompt turn; close is the text ending on the record's URL line.
function recorded() {
  const s = R.sessionAt("outline", { tag: ++tag });
  PRF.newPromptTurn(s.sid);
  R.recordPresentation(s.sid, "outline");
  PRF.sleepMs(15);
  const record = PRF.readRecord(s.sid, "outline");
  assert.ok(record && record.awaitsSentinel === true && !record.spentAt, `fixture: an unspent awaiting record: ${JSON.stringify(record)}`);
  return { s, record, close: "Here is the plan.\n\n" + R.linesFor(s.sid, "outline").urlLine };
}
const stampAll = (entries) => entries.map((e) => PRF.stamped(e, ts()));
const recover = (s, entries, deadline) => RTR.recoverPending({
  sid: s.sid, transcriptPath: R.writeTranscript(s.sid, entries), deadline: deadline === undefined ? Date.now() + 60000 : deadline,
});
function noReceipt(s, got, why) {
  assert.deepEqual(got, [], `${why}: recovered ${JSON.stringify(got)}`);
  assert.ok(!R.receiptExists(s.sid, "outline"), `${why}: a receipt was written`);
}
function receiptFrom(s, record, got, anchorUuid) {
  assert.deepEqual(got, ["outline"], `the outline is recovered: ${JSON.stringify(got)}`);
  const r = PR.readReceipt(s.sid, "outline");
  assert.ok(r.ok, `the receipt reads back: ${JSON.stringify(r)}`);
  assert.equal(r.receipt.recordId, record.recordId, "the receipt binds the record it was formed from");
  assert.equal(r.receipt.anchorUuid, anchorUuid, "the receipt is anchored on the closing entry");
  assert.equal(r.receipt.awaitsSentinel, true, "the receipt still awaits its sentinel");
}

function toolUseAfterLine() {
  const { s, close } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close)), A("a-tool", BASH("ls", "b1")), TR("b1", "u-tr"), U("go on", "u-next")]));
  noReceipt(s, got, "a tool_use after the line ends the turn on no text");
}

function textAfterStopFeedback() {
  const { s, close } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close)), STOPFB("[confirm-plan] continue: ...", "u-fb"),
    A("a-more", T("One more thing about the rollout.")), U("go on", "u-next")]));
  noReceipt(s, got, "Stop feedback (isMeta) closes no turn; the later text is the final one");
}

function stillOpenTurn() {
  const { s, close } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close))]));
  noReceipt(s, got, "no later real prompt: the turn is still open");
}

function closedThenNotification() {
  const { s, close, record } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close)),
    U("<task-notification>background task finished</task-notification>", "u-n"), A("a-n", T("Noted; the background task finished."))]));
  receiptFrom(s, record, got, "a-line");
}

function thinkingAfterLine() {
  const { s, close, record } = recorded();
  const got = recover(s, stampAll([U("write the plan", "u-p"), A("a-line", T(close), THINK), A("a-think", THINK), U("looks good", "u-next")]));
  receiptFrom(s, record, got, "a-line");
}

// A transcript of ~1 MiB whose presentation turn is at its head, beyond the 256 KiB first window.
function beyondTailWindow() {
  const { s, close, record } = recorded();
  const filler = "x".repeat(4096);
  const entries = [U("write the plan", "u-p"), A("a-line", T(close)), U("go on", "u-next")];
  for (let i = 0; i < 256; i++) entries.push(A(`a-f${i}`, T(`${i} ${filler}`)));
  const stamped = stampAll(entries.slice(0, 3)).concat(entries.slice(3).map((e) => PRF.stamped(e)));
  noReceipt(s, recover(s, stamped, Date.now() - 1), "the deadline is spent before the window can grow");
  assert.ok(!(PRF.readRecord(s.sid, "outline") || {}).spentAt, "the record stays unspent for the next try");
  receiptFrom(s, record, recover(s, stamped), "a-line");
}

const CASES = [
  ["a tool_use after the URL line in the same turn: no receipt", toolUseAfterLine],
  ["the line before Stop feedback, then other text: no receipt", textAfterStopFeedback],
  ["the line in the still-open turn: no receipt", stillOpenTurn],
  ["the final text of a turn closed by a notification turn: receipt", closedThenNotification],
  ["a thinking item after the final text does not break it: receipt", thinkingAfterLine],
  ["fail-closed: presentation beyond the tail window with the deadline spent: no receipt; with time: receipt", beyondTailWindow],
].concat(require("./recover-guard-cases").CASES); // #2935 C1 / C4

module.exports = { CASES };
