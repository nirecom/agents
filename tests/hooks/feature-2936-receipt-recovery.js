#!/usr/bin/env node
// tests/hooks/feature-2936-receipt-recovery.js
// Tests: hooks/confirm-checkpoint/receipt-recovery.js, hooks/confirm-checkpoint.js, hooks/lib/record-to-receipt.js, hooks/lib/presentation-turn.js, hooks/lib/turn-marker.js, hooks/lib/record-to-receipt/recover.js
// Tags: TL2, hooks, confirm-checkpoint, confirm-plan, presentation-receipt, receipt-recovery, turn-marker, pre-confirm-audit, plan-presentation-turn, tail-window, scope:issue-specific
// TL3 gap: a real Stop hook killed by the host between the presentation and its receipt write; here
// the Stop never runs, and the transcript, markers and plan mtime are what a killed Stop leaves behind.
// #2936 S12, rebased on #2935 b1: with no receipt, confirm-checkpoint converts the step's unspent
// presentation record (awaiting its CONFIRM) into the receipt when the record's line closes a turn in
// the transcript at or after the record; otherwise it denies no-receipt with the Stop-timeout hint and
// leaves the markers. A spent record, a record later than the line, and broken inputs never recover.
// The recovery re-judges no turn (hooks/lib/record-to-receipt.js): the record holds what was shown.
"use strict";
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after: afterAll, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2936rr-"));
fs.mkdirSync(path.join(SCRATCH, "no-transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "no-transcripts");
process.env.PLAN_SYNC_REMOTE_URL = "";
for (const k of ["CLAUDE_CODE_SESSION_ID", "PLAN_LANG", "CONV_LANG"]) delete process.env[k];
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const R = require("./feature-2729-presentation-receipt/fixture");
const K = require("./feature-2936-stop-budget-kill/fixture");
const P = require("./feature-2936-receipt-recovery/fixture");

let tag = 9500;
const at = (stage, o) => R.sessionAt(stage || "outline", Object.assign({ tag: ++tag }, o || {}));
const why = (c) => String((c.json.hookSpecificOutput || {}).permissionDecisionReason || "");
const show = (c) => JSON.stringify({ rc: c.rc, calls: c.calls, written: c.written, why: why(c).slice(0, 200), msg: c.msg, err: String(c.err || "").slice(0, 200) });
// failClosed(c, s, before, cause) -> the echo was denied for `cause` with the hint, wrote no receipt,
// and left the turn markers as `before` listed them.
function failClosed(c, s, before, cause) {
  assert.ok(c.denied && !c.dialog, `denied: ${show(c)}`);
  assert.ok(why(c).includes(`(${cause || "no-receipt"})`), `cause ${cause || "no-receipt"}: ${show(c)}`);
  if (!cause || cause === "no-receipt") assert.ok(why(c).includes(P.HINT), `the deny carries the hint: ${show(c)}`);
  assert.ok(!R.receiptExists(s.sid, s.step), "no receipt is written");
  assert.ok(!P.events(s.sid, s.step).includes("write"), "the receipt log has no write");
  assert.deepEqual(P.markerTimes(s.sid), before, "the markers are left as they were");
}
const calledOnceUnwritten = (c) => assert.ok(c.calls === 1 && c.written.length === 1 && c.written[0] === false, `recoverReceipt ran once, wrote nothing: ${show(c)}`);

caseBegin("unspent-record-is-recovered", "hooks/confirm-checkpoint/receipt-recovery.js");
test("no receipt, an unspent record whose line closes the previous turn: recovered, the receipt and the record spent, markers split at the opener", () => {
  const s = at();
  const k = P.pair(s, { markers: [[s.stage, 1000], [s.stage, 3000]] });
  const c = P.confirm(s, { tp: k.tp });
  assert.ok(c.dialog, `the dialog follows: ${show(c)}`);
  assert.deepEqual(c.written, [true], show(c));
  assert.deepEqual(P.events(s.sid, s.step), ["write", "consume"], "the log records the write, then the consume");
  assert.ok(!R.receiptExists(s.sid, s.step), "the recovered receipt is spent by the dialog");
  assert.ok((P.PRF.readRecord(s.sid, s.stage) || {}).spentAt, "the record it was formed from is spent too");
  assert.ok(P.recoveredFinding(s.sid, s.step), `the recovered finding: ${JSON.stringify(R.findings(s.sid))}`);
  // Turn N's markers go with the recovery, or the next Stop blocks on a plan-link it already showed
  // (feature-2936-stop-budget-kill.js stop-after-recovery-sees-only-its-own-turn).
  assert.deepEqual(P.markerTimes(s.sid), [k.at(3000)], "only the marker written after the opener is left");
});
caseEnd();

caseBegin("no-evidence-denies-with-the-hint", "hooks/confirm-checkpoint.js");
const NO_EVIDENCE = [
  ["text after the link line", (s) => ({ last: K.closingOf(s) + "\n\nAnything else?" })],
  // plan-link records an approved plan as awaiting no sentinel (hooks/lib/plan-link.js awaitsSentinelOf).
  ["the step already approved", () => ({ awaits: false }), { approved: true }],
  ["no record (the line typed without a recording writer)", () => ({ record: false })],
];
for (const [name, mk, sOpts] of NO_EVIDENCE) {
  test(`${name}: recoverReceipt runs and writes nothing; no-receipt deny with the hint`, () => {
    const s = at("outline", sOpts);
    const k = P.pair(s, mk(s));
    const before = P.markerTimes(s.sid);
    const c = P.confirm(s, { tp: k.tp });
    failClosed(c, s, before);
    calledOnceUnwritten(c);
  });
}
test("an unpublished plan: the unpublished deny comes before any receipt read, so no recovery", () => {
  const s = at();
  const k = P.pair(s, { last: "Here is the plan.\n\n" + P.unpublishedLine(s) });
  const before = P.markerTimes(s.sid);
  const c = P.confirm(s, { tp: k.tp, env: { CC_UNPUBLISHED_STAGE: "outline" } });
  failClosed(c, s, before, "unpublished");
  assert.equal(c.calls, 0, show(c));
});
caseEnd();

caseBegin("exits-before-the-receipt-never-recover", "hooks/confirm-checkpoint.js");
test("plan-size over HARD: the size deny, recoverReceipt never called, receipt and markers untouched", () => {
  const s = at();
  P.hardPlan(s);
  const k = P.pair(s);
  const before = P.markerTimes(s.sid);
  const c = P.confirm(s, { tp: k.tp });
  assert.ok(c.denied && why(c).includes("plan-size:") && why(c).includes("over HARD"), show(c));
  assert.equal(c.calls, 0, show(c));
  assert.ok(!R.receiptExists(s.sid, s.step));
  assert.deepEqual(P.markerTimes(s.sid), before);
});
test("gate OFF: [confirm-skipped], recoverReceipt never called, receipt and markers untouched", () => {
  const s = at();
  const k = P.pair(s);
  const before = P.markerTimes(s.sid);
  const c = P.confirm(s, { tp: k.tp, cfg: R.cfg({ CONFIRM_OUTLINE: "off" }) });
  assert.ok(c.skipped, show(c));
  assert.equal(c.calls, 0, show(c));
  assert.ok(!R.receiptExists(s.sid, s.step));
  assert.deepEqual(P.markerTimes(s.sid), before);
});
caseEnd();

caseBegin("recovery-and-stop-convert-one-record", "hooks/lib/record-to-receipt.js");
// Each fixture: the turn-N closing and the session options, shared by both paths; both convert the
// same record. #2935: the recovery no longer re-runs the Stop's turn checks (a plan-link block from
// another stage's marker is the Stop's alone), so only record-level kinds are compared here.
const KINDS = [
  ["clean presentation", (s) => ({ last: K.closingOf(s) })],
  ["not-last", (s) => ({ last: K.closingOf(s) + "\n\nAnything else?" })],
  ["plan-link (the local line)", (s) => ({ last: "Here is the plan.\n\n" + s.line })],
  ["approved", (s) => ({ last: K.closingOf(s), awaits: false }), { approved: true }],
];
for (const [name, mk, sOpts] of KINDS) {
  test(`${name}: the Stop writes a receipt exactly when the recovery does`, () => {
    const a = at("outline", sOpts);
    const fa = mk(a);
    R.stop(a.sid, R.presentTurn(a, [a.stage], fa.last, { record: true }), { env: K.LANG_ENV });
    const stopWrote = R.receiptExists(a.sid, a.step);
    const b = at("outline", sOpts);
    const c = P.confirm(b, { tp: P.pair(b, mk(b)).tp });
    // The receipt each path forms, not the dialog: the CONFIRM's own link check judges both alike after.
    assert.equal(c.calls, 1, show(c));
    assert.equal(c.written[0], stopWrote, `stop wrote ${stopWrote}, recovery: ${show(c)}`);
    if (name === "clean presentation") assert.equal(stopWrote, true, "premise: the clean presentation is recorded");
  });
}
for (const [name, prep, cfg] of [["gate OFF", () => {}, { CONFIRM_OUTLINE: "off" }], ["plan-size HARD", P.hardPlan, null]]) {
  test(`${name}: judgePresentationTurn called directly agrees with the Stop`, () => {
    const a = at();
    prep(a);
    R.stop(a.sid, R.presentTurn(a, [a.stage], K.closingOf(a)), { env: K.LANG_ENV, cfg: cfg ? R.cfg(cfg) : undefined });
    const b = at();
    prep(b);
    const v = P.direct(["judge", b.sid, R.presentTurn(b, [b.stage], K.closingOf(b)), b.stage], { cfg: cfg ? R.cfg(cfg) : undefined });
    assert.equal(v.missing, undefined, `the modules load: ${JSON.stringify(v)}`);
    assert.equal(v.writes, R.receiptExists(a.sid, a.step), JSON.stringify(v));
  });
}
test("stop_hook_active (and active / input) passed in does not change judgePresentationTurn", () => {
  for (const last of [(s) => K.closingOf(s), (s) => K.closingOf(s) + "\n\nAnything else?"]) {
    const s = at();
    const tp = R.presentTurn(s, [s.stage], last(s));
    const plain = P.direct(["judge", s.sid, tp, s.stage]);
    assert.equal(plain.missing, undefined, `the modules load: ${JSON.stringify(plain)}`);
    assert.deepEqual(P.direct(["judge", s.sid, tp, s.stage, "active"]), plain);
  }
});
caseEnd();

// #2935: replay is refused by the spent record (the dialog spends it with its receipt), not by the
// receipt log; a record whose every version is later than the line was not on record when it was shown.
caseBegin("spent-or-later-records-never-recover", "hooks/confirm-checkpoint/receipt-recovery.js");
const TAMPER = [
  ["the record already spent (its dialog ran)", (s, k) => {
    assert.ok(require(path.join(R.ROOT, "hooks/lib/presentation-record")).spendRecord(s.sid, s.stage, k.record.recordId), "fixture: the record is spent");
  }],
  ["every record version later than the line", null, { recordMs: 1500 }],
];
for (const [name, after, pOpts] of TAMPER) {
  test(`${name}: no recovery, the no-receipt deny`, () => {
    const s = at();
    const k = P.pair(s, pOpts);
    if (after) after(s, k);
    const before = P.markerTimes(s.sid);
    const logBefore = P.events(s.sid, s.step);
    const c = P.confirm(s, { tp: k.tp });
    assert.ok(c.denied && why(c).includes("(no-receipt)") && why(c).includes(P.HINT), show(c));
    assert.ok(!R.receiptExists(s.sid, s.step));
    assert.deepEqual(P.events(s.sid, s.step), logBefore, "the recovery adds no log record");
    assert.deepEqual(P.markerTimes(s.sid), before);
    calledOnceUnwritten(c);
  });
}
caseEnd();

caseBegin("receipt-log-before-the-anchor-allows-recovery", "hooks/confirm-checkpoint/receipt-recovery.js");
test("a write and consume of the same step before the anchor (an earlier presentation): recovered", () => {
  const s = at();
  const k = P.pair(s);
  P.logEvent(s.sid, s.step, "write", k.at(-30000));
  P.logEvent(s.sid, s.step, "consume", k.at(-29000));
  assert.deepEqual(P.events(s.sid, s.step), ["write", "consume"], "premise: the earlier records are in the log");
  const c = P.confirm(s, { tp: k.tp });
  assert.ok(c.dialog, `the dialog follows: ${show(c)}`);
  assert.deepEqual(c.written, [true], show(c));
  assert.deepEqual(P.events(s.sid, s.step), ["write", "consume", "write", "consume"], "the recovery appends its own write and consume");
});
caseEnd();

caseBegin("consume-turn-markers-before", "hooks/lib/turn-marker.js");
test("consumeTurnMarkersBefore: earlier markers go; equal, later, missing and broken created_at stay; never throws", () => {
  require("./feature-2936-receipt-recovery/marker-consume").consumeBefore();
});
caseEnd();

caseBegin("abnormal-inputs-fail-closed", "hooks/confirm-checkpoint/receipt-recovery.js");
const ABNORMAL = [
  ["no transcript_path", () => ({ tp: undefined })],
  ["a transcript_path that does not exist", () => ({ tp: path.join(SCRATCH, "missing.jsonl") })],
];
for (const [name, mk] of ABNORMAL) {
  test(`${name}: no recovery, the no-receipt deny`, () => {
    const s = at();
    P.pair(s);
    const o = mk(s);
    const before = P.markerTimes(s.sid);
    const c = P.confirm(s, { tp: o.tp });
    failClosed(c, s, before);
    calledOnceUnwritten(c);
  });
}
test("a spent deadline (deadlineAt injected) does not recover; the same pair with time left does", () => {
  const s = at();
  const short = P.direct(["recover", s.sid, P.pair(s).tp, s.step, s.stage, "1000"]);
  assert.equal(short.missing, undefined, `the modules load: ${JSON.stringify(short)}`);
  assert.equal(short.written, false, JSON.stringify(short));
  assert.ok(!R.receiptExists(s.sid, s.step));
  const ok = at();
  const long = P.direct(["recover", ok.sid, P.pair(ok).tp, ok.step, ok.stage, "10000"]);
  assert.equal(long.written, true, JSON.stringify(long));
  assert.ok(R.receiptExists(ok.sid, ok.step), "control: the receipt is written");
});
test("an unreadable receipt is discarded and denied as today, without recovery", () => {
  const s = at();
  const k = P.pair(s);
  R.writeReceiptRaw(s.sid, s.step, "{not json");
  const c = P.confirm(s, { tp: k.tp });
  assert.ok(c.denied && why(c).includes("(unreadable-receipt)"), show(c));
  assert.ok(!R.receiptExists(s.sid, s.step), "the broken receipt is discarded");
  assert.equal(c.calls, 0, show(c));
});
for (const fault of ["throw", "require-fails"]) {
  test(`the recovery module fails (${fault}): the no-receipt deny`, () => {
    const s = at();
    const k = P.pair(s);
    const before = P.markerTimes(s.sid);
    const c = P.confirm(s, { tp: k.tp, fault });
    failClosed(c, s, before);
  });
}
caseEnd();

caseBegin("recovery-is-not-replayed", "hooks/confirm-checkpoint/receipt-recovery.js");
test("after a recovered and spent receipt, the same CONFIRM again is refused (the record is spent)", () => {
  const s = at();
  const k = P.pair(s);
  const first = P.confirm(s, { tp: k.tp });
  assert.ok(first.dialog, `premise: recovered: ${show(first)}`);
  const second = P.confirm(s, { tp: k.tp });
  assert.ok(second.denied && why(second).includes("(no-receipt)") && why(second).includes(P.HINT), show(second));
  calledOnceUnwritten(second);
  assert.deepEqual(P.events(s.sid, s.step), ["write", "consume"], "no second write");
});
caseEnd();

// #2961: a turn whose plan audit is not settled is a mid-turn, not a plan presentation turn. #2935: the
// recovery no longer re-judges the turn (confirm-checkpoint denies an unsettled audit before it runs),
// so only the Stop's judgment is checked here, through direct-driver.js: the CONFIRM echo of the
// fixture settles the audit first, which would hide the mid-turn.
caseBegin("mid-turn-presents-nothing", "hooks/lib/presentation-turn.js");
test("#2961 a mid-turn (audit unsettled): judgePresentationTurn presents no stage", () => {
  const s = at("outline", { audit: false });
  const k = P.pair(s);
  const judged = P.direct(["judge", s.sid, k.tp, s.stage]);
  assert.equal(judged.missing, undefined, `the modules load: ${JSON.stringify(judged)}`);
  assert.ok(!(judged.presented || []).some((p) => p[0] === s.stage), `the mid-turn presents no stage: ${JSON.stringify(judged)}`);
});
caseEnd();
const AT = require("./feature-2936-receipt-recovery/across-turns-cases"); // #2935 b1: across a notification turn
caseBegin("next-stop-recovers-and-continues", "hooks/lib/record-to-receipt.js");
test("the Stop after a notification turn recovers the outline receipt and continues (b3)", AT.nextStopRecovers);
caseEnd();
caseBegin("confirm-recovers-across-notification-turn", "hooks/confirm-checkpoint/receipt-recovery.js");
test("CONFIRM in the turn after the notification turn recovers the receipt and reaches the dialog", AT.confirmRecoversAcrossNotification);
caseEnd();
caseBegin("nothing-recovered-without-grounds", "hooks/confirm-checkpoint/receipt-recovery.js");
test("security: no record (the line typed without a recording writer): CONFIRM is denied", AT.noRecordDenies);
test("a record whose line never reached the transcript: the Stop recovers nothing and does not continue", AT.lineNeverShownRecoversNothing);
caseEnd();
caseBegin("recover-pending-needs-a-closed-turn-final", "hooks/lib/record-to-receipt.js"); // #2935 b1, in-process
for (const [name, fn] of require("./feature-2936-receipt-recovery/recover-pending-cases").CASES) test(name, fn);
caseEnd();
