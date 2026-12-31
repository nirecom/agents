"use strict";
// Tests: bin/lib/pm-watch/judge.js, bin/lib/pm-watch/store.js
// Tags: TL1, scope:issue-specific, pm-session, pm-watch, session-wait, transcript, issue-2944
// #2944: what the PM watch calls stalled or closed, when it stays quiet, and the record it remembers that by.
// judge() is pure (clock, activity and waits are arguments); lastActivityOf and the store run on temp files.
// TL3 gap (what this test does NOT catch):
// - the line format of a real Claude Code transcript and its subagent transcripts
// - a session idle for an hour in real time
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: ENV.
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const W = require("../lib/pm-watch-fixture");

const { MIN, DAY, STALL_MS, ref } = W;
const J = () => W.P.load("bin/lib/pm-watch/judge.js");
const ST = () => W.P.load("bin/lib/pm-watch/store.js");
const NOW = Date.now();
const A = W.P.uuid(0x29441001);
const B = W.P.uuid(0x29441002);
const EMPTY = { registration: null, next_at: null, stalls: {}, waits: {} };
after(() => W.cleanup());
beforeEach(() => W.fresh());

const session = (sid, o = {}) => ({ sid, kind: o.kind || "workflow", readable: true, raw: { pm_owner_records: { [`o/r#${o.issue || 4101}`]: { pm_id: null } } } });
// judge(idle, o) -> the judgment of sessions (default: one, A) whose last activity was idle[sid] minutes ago (null: unreadable).
function judge(idle, o = {}) {
  const now = o.now || NOW;
  const at = (sid) => (idle[sid] === null || idle[sid] === undefined ? null : { ms: NOW - idle[sid] * MIN, path: `/t/${sid}.jsonl` });
  return J().judge({
    now, stallMs: STALL_MS, issues: [ref(4101), ref(4102)], homeRepo: o.homeRepo || "o/r", sessions: o.sessions || [session(A)],
    activityOf: at, nameOf: (sid) => `name-${sid.slice(0, 8)}`, waits: o.waits || [], record: o.record || EMPTY,
  });
}
const stalledSids = (r) => r.stalled.map((s) => s.sid);

caseBegin("judge-stall-threshold-and-kind", "bin/lib/pm-watch/judge.js");
test("a session is stalled from exactly the threshold on, not a millisecond before", () => {
  assert.deepStrictEqual(stalledSids(judge({ [A]: 60 }, { now: NOW - 1 })), []);
  for (const min of [60, 61]) assert.deepStrictEqual(stalledSids(judge({ [A]: min })), [A], `${min} min`);
});
test("a stalled session is reported with its name, issue, idle time and the transcript read", () => {
  const [s] = judge({ [A]: 75 }).stalled;
  assert.strictEqual(s.name, `name-${A.slice(0, 8)}`);
  assert.deepStrictEqual({ repo: s.issue.repo, number: s.issue.number }, ref(4101));
  assert.strictEqual(s.idleMs, 75 * MIN);
  assert.strictEqual(s.path, `/t/${A}.jsonl`);
});
test("a waiting session and a session of another PM's issue are not stalled; the control beside them is", () => {
  const C = W.P.uuid(0x29441003);
  const sessions = [session(A, { kind: "waiting" }), session(B, { issue: 9999 }), session(C, { issue: 4102 })];
  assert.deepStrictEqual(stalledSids(judge({ [A]: 200, [B]: 200, [C]: 200 }, { sessions })), [C]);
});
caseEnd();

caseBegin("judge-stall-issue-from-intent", "bin/lib/pm-watch/judge.js");
// byIntent(issues, homeRepo) -> the stalled sids of A, whose intent names a 4102 of this PM, and of B, whose owner
// records are as empty and whose intent names issues.
function byIntent(issues, homeRepo) {
  W.fresh();
  W.intent(A, ["o/r#4102"]);
  W.intent(B, issues);
  const sessions = [A, B].map((sid) => ({ sid, kind: "workflow", readable: true, raw: {} }));
  return stalledSids(judge({ [A]: 61, [B]: 61 }, { sessions, homeRepo }));
}
test("a session without an owner record is judged by the issues of its intent; another PM's issue is not", () => {
  assert.deepStrictEqual(byIntent(["o/r#4101"]), [A, B]);
  assert.deepStrictEqual(byIntent(["o/r#9999", "o/r#4101"]), [A, B]);
  assert.deepStrictEqual(byIntent(["o/r#9999"]), [A]);
  assert.deepStrictEqual(byIntent(["o/other#4101"]), [A]);
});
test("an intent issue without a repo is one of the home repo", () => {
  assert.deepStrictEqual(byIntent(["#4101"]), [A, B]);
  assert.deepStrictEqual(byIntent(["#4101"], "o/other"), [A]);
});
test("the intent adds to the owner records and does not replace them", () => {
  W.intent(A, ["o/r#9999"]);
  const [s] = judge({ [A]: 61 }).stalled;
  assert.deepStrictEqual([s.sid, s.issue.number], [A, 4101]);
});
caseEnd();

caseBegin("judge-stall-once-per-activity", "bin/lib/pm-watch/judge.js");
test("the same last activity is reported once however often it is judged; a stall after new activity again", () => {
  const first = judge({ [A]: 61 });
  assert.deepStrictEqual(stalledSids(first), [A]);
  let record = Object.assign({}, EMPTY, { stalls: first.stalls, waits: first.waits });
  assert.strictEqual(record.stalls[A].activity_ms, NOW - 61 * MIN);
  for (const later of [15, 30, 600]) {
    const r = judge({ [A]: 61 }, { record, now: NOW + later * MIN });
    assert.deepStrictEqual(stalledSids(r), [], `${later} min later`);
    record = Object.assign({}, EMPTY, { stalls: r.stalls, waits: r.waits });
  }
  const again = judge({ [A]: 0 }, { record, now: NOW + 61 * MIN });
  assert.deepStrictEqual(stalledSids(again), [A]);
  assert.strictEqual(again.stalls[A].activity_ms, NOW);
});
test("an unreadable last activity is neither reported nor remembered, and is reported once it can be read", () => {
  const r = judge({ [A]: null });
  assert.deepStrictEqual(stalledSids(r), []);
  assert.deepStrictEqual(Object.keys(r.stalls), []);
  assert.deepStrictEqual(stalledSids(judge({ [A]: 61 }, { record: Object.assign({}, EMPTY, { stalls: r.stalls }) })), [A]);
});
caseEnd();

caseBegin("judge-wait-closed", "bin/lib/pm-watch/judge.js");
const wait = (states, setSeq = 7) => ({ sid: A, set_seq: setSeq, name: "waiter", own: ref(4101), refs: states.map((state, i) => ({ ref: ref(5001 + i), state })) });
const closed = (waits, waited) => judge({}, { sessions: [], waits, record: Object.assign({}, EMPTY, { waits: waited || {} }) });
test("a wait is reported when every issue it waits on is closed, with the session, its issue and those refs", () => {
  const r = closed([wait(["CLOSED", "CLOSED"])]);
  assert.strictEqual(r.closed.length, 1);
  const [c] = r.closed;
  assert.deepStrictEqual([c.sid, c.name, c.own.number, c.on.map((x) => x.number)], [A, "waiter", 4101, [5001, 5002]]);
  assert.strictEqual(r.waits[A].set_seq, 7);
});
test("a wait with an open or an unread issue is neither reported nor remembered; the next judgment may report it", () => {
  for (const states of [["CLOSED", "OPEN"], ["CLOSED", null], [null]]) {
    const r = closed([wait(states)]);
    assert.deepStrictEqual(r.closed, [], JSON.stringify(states));
    assert.deepStrictEqual(r.waits, {}, JSON.stringify(states));
    assert.strictEqual(closed([wait(["CLOSED"])], r.waits).closed.length, 1);
  }
});
test("the same wait is reported once; the wait set again (a new set_seq) is reported again", () => {
  const { waits } = closed([wait(["CLOSED"])]);
  assert.deepStrictEqual(closed([wait(["CLOSED"])], waits).closed, []);
  assert.strictEqual(closed([wait(["CLOSED"], 9)], waits).closed.length, 1);
});
caseEnd();

caseBegin("last-activity-sources", "bin/lib/pm-watch/judge.js");
const T = NOW - 5 * 60 * MIN;
test("the last user or assistant line sets the time; later lines of other types and a torn line do not", () => {
  for (const type of ["user", "assistant"]) {
    W.fresh();
    W.say(A, T - MIN, "user");
    W.say(A, T, type);
    W.say(A, T + 30 * MIN, "system");
    W.say(A, T + 40 * MIN, "attachment");
    fs.appendFileSync(W.transcript(A), '{"type":"assistant","timest');
    const r = J().lastActivityOf(A);
    assert.strictEqual(r.ms, T, type);
    assert.strictEqual(path.resolve(r.path), path.resolve(W.transcript(A)));
  }
});
test("neither updatedAt nor the transcript's own mtime moves it", () => {
  W.say(A, T);
  W.entry(A, { updatedAt: NOW });
  for (const mtime of [NOW, T - 60 * MIN]) {
    W.touch(W.transcript(A), mtime);
    assert.strictEqual(J().lastActivityOf(A).ms, T);
  }
});
test("a subagent transcript written later moves it, one written earlier does not", () => {
  W.say(A, T);
  W.agent(A, T + 20 * MIN);
  assert.strictEqual(J().lastActivityOf(A).ms, T + 20 * MIN);
  W.agent(A, T - 20 * MIN);
  assert.strictEqual(J().lastActivityOf(A).ms, T);
});
test("no transcript of either kind gives null; one of the two is enough", () => {
  W.say(B, T);
  assert.strictEqual(J().lastActivityOf(A), null);
  assert.strictEqual(J().lastActivityOf(B).ms, T);
  W.agent(A, T);
  assert.strictEqual(J().lastActivityOf(A).ms, T);
});
caseEnd();

caseBegin("store-record-round-trip", "bin/lib/pm-watch/store.js");
const ID = "pm-storeaaaaa";
test("a record is written to pm-watch/<PM id>.json and read back; no temp file stays", () => {
  assert.strictEqual(path.resolve(ST().recordPath(ID)), path.resolve(W.recordFile(ID)));
  const rec = { registration: W.registration(A), next_at: NOW + MIN, stalls: judge({ [A]: 61 }).stalls, waits: {} };
  write(rec);
  assert.deepStrictEqual(ST().readRecord(ID, { now: NOW }), { record: rec, corrupt: false });
  assert.deepStrictEqual(fs.readdirSync(path.dirname(W.recordFile(ID))), [`${ID}.json`]);
});
test("a missing record reads as an empty one and is not corrupt", () => {
  const r = ST().readRecord(ID, { now: NOW });
  assert.strictEqual(r.corrupt, false);
  assert.strictEqual(r.record.registration, null);
  assert.deepStrictEqual([r.record.stalls, r.record.waits], [{}, {}]);
});
caseEnd();

caseBegin("store-expiry-and-corrupt-record", "bin/lib/pm-watch/store.js");
test("notified marks live 30 days", () => {
  const { stalls } = judge({ [A]: 61 });
  const { waits } = closed([wait(["CLOSED"])]);
  write(Object.assign({}, EMPTY, { stalls, waits }));
  const at = (days) => { const r = ST().readRecord(ID, { now: NOW + days * DAY }).record; return [Object.keys(r.stalls), Object.keys(r.waits)]; };
  assert.deepStrictEqual(at(29), [[A], [A]]);
  assert.deepStrictEqual(at(31), [[], []]);
});
test("a corrupt record moves to .bad with its content and reads as an empty one", () => {
  for (const text of ["{not json", "[]", "null"]) {
    W.fresh();
    W.seedRecord(ID, text);
    const r = ST().readRecord(ID, { now: NOW });
    assert.strictEqual(r.corrupt, true, text);
    assert.deepStrictEqual([r.record.registration, r.record.stalls, r.record.waits], [null, {}, {}]);
    assert.strictEqual(W.hasRecord(ID), false);
    assert.strictEqual(fs.readFileSync(`${W.recordFile(ID)}.bad`, "utf8"), text);
  }
});
caseEnd();

function write(rec) {
  require(path.join(W.P.ROOT, "hooks", "pm-session", "pm-lock.js")).withPmLock(() => ST().writeRecord(ID, rec));
}
