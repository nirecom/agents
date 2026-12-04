"use strict";
// Tests: bin/lib/pm-state/owner.js, bin/lib/pm-notify/common.js, bin/lib/pm-notify/next.js, bin/lib/pm-notify/settle.js, bin/lib/pm-notify/inbox.js, bin/workflow/lib/workflow-init/phases/pm-scan.js
// Tags: TL2, scope:issue-specific, pm-session, pm-notify, pm-id, issue-3135, issue-3168, issue-3205, batched-owner
// #3135 / #3205: the notification layer never discards on an owner answer that is not final. The owner comes from
// the PM states only (a direct listing, else the nearest held ancestor); "no owner" is final and drops, while an
// undecidable answer (several holders, an unread chain) keeps the notification for every verb that drops on
// no-owner (inbox unassigned, next, settle, pm-scan's ownerless record).
// TL3 gap (what this test does NOT catch):
// - a real GitHub sub-issue chain; the fake gh answers its shape.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");

const restore = isolate();
const X = require("../lib/pm-s3-fixture");
const { P, G } = X;
const cwd0 = process.cwd();
process.chdir(X.F.home);
after(() => { process.chdir(cwd0); restore(); });

const scan = require(P.ROOT + "/hooks/pm-session/scan");
const owner = () => P.load("bin/lib/pm-state/owner.js");
const NEXT = () => P.load("bin/lib/pm-notify/next.js");
const SETTLE = () => P.load("bin/lib/pm-notify/settle.js");
const INBOX = () => P.load("bin/lib/pm-notify/inbox.js");
const SCAN = () => P.load("bin/workflow/lib/workflow-init/phases/pm-scan.js");

let n = 0;
const sid = () => P.uuid(0x31350000 + (++n));
const ref = (num) => ({ number: num, repo: "o/r" });
const at = (num) => `o/r#${num}`;
const own = (nums) => nums.map((num) => ({ number: num, repo: "o/r" }));
const brief = (r) => JSON.stringify(r).slice(0, 600);
const ORIGIN = "https://github.com/o/r.git";

// PM-hold lists 9102 / 9104 / 9107 and 9110; PM-dup lists 9110 too (several holders). 9105 is a child of 9104 (owned
// through the ancestor walk), 9103 is held by nobody, 9111 is an issue of the inbox PMs (meta read).
G.setMap({ [at(9102)]: {}, [at(9103)]: {}, [at(9104)]: {}, [at(9105)]: { parent: { number: 9104, repo: "o/r" } }, [at(9107)]: {}, [at(9110)]: {}, [at(9111)]: {} });
const HOLD = sid();
const HOLD_ID = "pm-holdaaaaa";
P.seedPm(HOLD, P.pm({ id: HOLD_ID, name: "PM-hold", issues: own([9102, 9104, 9107, 9110]) }));
P.seedPm(sid(), P.pm({ id: "pm-dupaaaaaa", name: "PM-dup", issues: own([9110]) }));
const SEVERAL = 9110;
const entries = () => scan.listPmFiles();
const report = () => scan.listPmFilesReport();

caseBegin("owner-gate-next", "bin/lib/pm-notify/next.js");
const target = (num) => NEXT().targetOf({ id: `t-${num}`, point: "start", issue: at(num) }, ref(num), { entries: entries(), records: {}, forgeState: false });
test("G1 next: an issue held by several PMs is undecidable, never dropped, and keeps no ownerless record", () => {
  const t = target(SEVERAL);
  assert.ok(!t.drop, brief(t));
  assert.match(String(t.undecidable), /^several-holders: /, brief(t));
  assert.ok(!t.record, `an undecidable answer wrote an owner record: ${brief(t)}`);
});
test("G2 next: no holder is dropped with an ownerless record; a direct or an ancestor holder is sent to by PM id", () => {
  const none = target(9103);
  assert.strictEqual(none.drop, "no-owner", brief(none));
  assert.strictEqual(none.record && none.record.pm_id, null, brief(none));
  for (const num of [9107, 9105]) {
    const s = target(num);
    assert.deepStrictEqual(s.send, { id: HOLD_ID, name: "PM-hold", session: HOLD }, `${num}: ${brief(s)}`);
    assert.strictEqual(s.record && s.record.pm_id, HOLD_ID, `${num}: ${brief(s)}`);
  }
});
caseEnd();

caseBegin("owner-gate-settle", "bin/lib/pm-notify/settle.js");
test("G3 settle: a several-holder issue goes to unassigned with the undecidable reason, not no-owner", () => {
  const b = SETTLE().boxOf({ id: "s-9110", point: "start", issue: at(SEVERAL) }, entries());
  assert.strictEqual(b.name, "unassigned", brief(b));
  assert.match(String(b.reason), /^several-holders: /, brief(b));
});
test("G4 settle: no holder is no-owner; a note handed out to a PM id goes to that PM's mailbox", () => {
  const b = SETTLE().boxOf({ id: "s-9103", point: "start", issue: at(9103) }, entries());
  assert.strictEqual(b.name, "unassigned");
  assert.match(String(b.reason), /^no-owner/);
  assert.deepStrictEqual(SETTLE().boxOf({ id: "s-9103b", point: "start", issue: at(9103), pm_id: HOLD_ID }, entries()), { name: HOLD_ID });
  assert.deepStrictEqual(SETTLE().boxOf({ id: "s-9105", point: "start", issue: at(9105) }, entries()), { name: HOLD_ID });
});
caseEnd();

// #3205: an owner with no PM id is a PM not yet migrated: undecidable (pm-id-migration-pending), never no-owner.
// withUnmigrated(fn) — every owner lookup answers that PM while fn runs (common.ownersOf is the stub point).
const UNMIG = { id: null, name: "PM-old", session_id: HOLD };
function withUnmigrated(fn) {
  const C = P.load("bin/lib/pm-notify/common.js");
  const real = C.ownersOf;
  C.ownersOf = (refs) => ({ ok: true, answers: refs.map(() => ({ ok: true, owner: Object.assign({}, UNMIG) })) });
  try { return fn(C); } finally { C.ownersOf = real; }
}
caseBegin("owner-gate-migration-pending", "bin/lib/pm-notify/next.js");
test("G10 next: a pre-migration owner is undecidable pm-id-migration-pending; the note stays undelivered and no record is written", () => withUnmigrated((C) => {
  const note = { id: "m-9107", point: "start", issue: at(9107), result: "pending" };
  const t = NEXT().targetOf(note, ref(9107), { entries: entries(), records: {}, forgeState: false });
  assert.deepStrictEqual(t, { undecidable: C.MIGRATION_PENDING }, brief(t));
  const notes = [Object.assign({}, note)];
  const records = {};
  NEXT().apply(notes, records, note, t, sid());
  assert.deepStrictEqual([notes.length, notes[0].result, notes[0].reason], [1, "undelivered", "pm-id-migration-pending"], brief(notes));
  assert.deepStrictEqual(records, {}, brief(records));
}));
test("G11 settle: a pre-migration owner sends the note to unassigned with pm-id-migration-pending, not no-owner", () => withUnmigrated(() => {
  const b = SETTLE().boxOf({ id: "m-s9107", point: "start", issue: at(9107) }, entries());
  assert.deepStrictEqual(b, { name: "unassigned", reason: "pm-id-migration-pending" }, brief(b));
}));
caseEnd();

caseBegin("owner-gate-inbox", "bin/lib/pm-notify/inbox.js");
const entry = (num) => ({ id: `u-${num}`, point: "start", issue: at(num), from_session: HOLD, at: "2026-11-01T00:00:00.000Z" });
const UNASSIGNED = [SEVERAL, 9103, 9105];
// keptRight(left) asserts what the unassigned pass of another PM leaves: the undecidable and the other PM's notes.
function keptRight(left) {
  assert.ok(left.includes(`u-${SEVERAL}`), `the several-holder note was discarded: ${left}`);
  assert.ok(left.includes("u-9105"), `PM-hold's note was discarded or taken: ${left}`);
  assert.ok(!left.includes("u-9103"), `an ownerless note with no holder stayed: ${left}`);
}
test("G5 inbox: an undecidable note and another PM's note stay in unassigned.jsonl; a no-owner note goes", () => {
  const me = sid();
  P.seedPm(me, P.pm({ id: "pm-inboxaaaa", name: "PM-inbox", issues: [] }));
  X.writeBox("unassigned", UNASSIGNED.map(entry));
  INBOX().runInbox(me, { origin: ORIGIN, budgetMs: 60000 });
  keptRight(X.readBox("unassigned").map((e) => e.id));
});
// #3152: runInbox takes opts.spawnSync and hands it to every forge read it makes (unassigned owner, meta);
// tap() delegates to the real spawn, so the fake gh on PATH still answers; every gh call the fake counted must
// have come through tap.
const cp = require("node:child_process");
function tap() {
  const seen = [];
  // gh is spawned directly or as `bash -c 'exec "$0" "$@"' gh …` (spawn-env.js buildGhSpawn).
  const isGh = (cmd, args) => /(^|[\\/])gh(\.exe|\.cmd)?$/i.test(String(cmd)) || (/(^|[\\/])bash(\.exe)?$/i.test(String(cmd)) && args[0] === "-c" && args[2] === "gh");
  const spawnSync = (cmd, args, opts) => { if (isGh(cmd, [].concat(args || []))) seen.push(cmd); return cp.spawnSync(cmd, args, opts); };
  return { spawnSync, ghCalls: () => seen.length };
}
test("G8 inbox with opts.spawnSync: the same outcome as G5, and every gh call goes through it", () => {
  const me = sid();
  P.seedPm(me, P.pm({ id: "pm-injaaaaaa", name: "PM-inbox-inj", issues: own([9111]) }));
  X.writeBox("unassigned", UNASSIGNED.map(entry));
  const t = tap();
  const before = G.calls();
  const text = INBOX().runInbox(me, { origin: ORIGIN, budgetMs: 60000, spawnSync: t.spawnSync });
  const made = G.calls() - before;
  keptRight(X.readBox("unassigned").map((e) => e.id));
  assert.ok(made >= 1, `the inbox read no forge: ${text}`);
  assert.strictEqual(t.ghCalls(), made, `gh calls outside opts.spawnSync: fake saw ${made}, injected ${t.ghCalls()}`);
});
caseEnd();

caseBegin("owner-gate-spawn-injected", "bin/lib/pm-notify/common.js");
test("G9 decidedOwnerOf(ref, timeoutMs, report, {spawnSync}) walks the ancestors through the injected spawn", () => {
  const t = tap();
  const before = G.calls();
  const r = P.load("bin/lib/pm-notify/common.js").decidedOwnerOf(ref(9105), 60000, report(), { spawnSync: t.spawnSync });
  assert.deepStrictEqual([r.ok, r.owner && r.owner.id], [true, HOLD_ID], brief(r));
  const made = G.calls() - before;
  assert.ok(made >= 1, brief(r));
  assert.strictEqual(t.ghCalls(), made, `gh calls outside opts.spawnSync: fake saw ${made}, injected ${t.ghCalls()}`);
});
caseEnd();

caseBegin("owner-gate-pm-scan", "bin/workflow/lib/workflow-init/phases/pm-scan.js");
test("G7 pm-scan writes no owner record for a several-holder issue and an ownerless one only for no holder", () => {
  const s = sid();
  P.seedState(s);
  const state = { issues: [SEVERAL, 9103, 9107] };
  SCAN().pmScan(state, s);
  const records = P.raw(s).pm_owner_records || {};
  assert.ok(!records[at(SEVERAL)], `the several-holder issue got a record: ${brief(records)}`);
  assert.deepStrictEqual(records[at(9103)] && records[at(9103)].pm_id, null, `no ownerless record for 9103: ${brief(records)}`);
  assert.strictEqual(records[at(9107)] && records[at(9107)].pm_id, HOLD_ID, brief(records));
  SCAN().recordStart(state, s);
  const started = X.notes(s).filter((e) => e.point === "start").map((e) => String(e.issue).toLowerCase());
  assert.ok(started.includes(at(SEVERAL)), `the several-holder issue lost its start notification: ${started}`);
  assert.ok(started.includes(at(9107)), `the held issue got no start notification: ${started}`);
  assert.ok(!started.includes(at(9103)), `an ownerless issue got a start notification: ${started}`);
});
caseEnd();

// #3168: the owner lookup is batched. resolveOwnersBatch returns a whole failure as {ok:false, reason} (distinguishable
// from per-ref failures), and common.ownersOf / decidedOwnersOf stand on top of it. The single-ref versions are one-ref
// batched calls. Case bodies: feature-3135-pm-owner-gate/batched-cases.js.
const B = require("./feature-3135-pm-owner-gate/batched-cases");
const bctx = { test, assert, P, ref, brief, entries, report, scan, owner, HOLD_ID, SEVERAL };
caseBegin("owner-batched-resolve", "bin/lib/pm-state/owner.js");
B.registerOwner(bctx);
caseEnd();

caseBegin("owner-batched-common", "bin/lib/pm-notify/common.js");
B.registerCommon(bctx);
caseEnd();

caseBegin("owner-batched-inbox", "bin/lib/pm-notify/inbox.js");
B.registerInbox(Object.assign({ X, INBOX, sid, ORIGIN }, bctx));
caseEnd();
