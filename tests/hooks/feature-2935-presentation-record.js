#!/usr/bin/env node
// tests/hooks/feature-2935-presentation-record.js
// Tests: hooks/lib/presentation-record.js, hooks/lib/presentation-members.js, hooks/lib/sentinel-patterns/ask-protected.js
// Tags: TL2, hooks, presentation-record, presentation-receipt, confirm-plan, ask-protected, pending-presentation, scope:issue-specific
// TL3 gap: the record is written by bin/plan-link run as a child with a fixture prompt turn; not
// covered: a real UserPromptSubmit opening the turn, and two real sessions racing on one state dir.
// #2935 S14: the presentation record is written atomically per member, versions accumulate inside
// one prompt turn and restart (new recordId) in the next, spend checks the recordId, a pre-#2935
// receipt reads as no receipt, and the four members map one-to-one onto the ask-protected `presents`.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test, after: afterAll } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935rec-"));
fs.mkdirSync(path.join(SCRATCH, "no-transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "no-transcripts");
process.env.PLAN_SYNC_REMOTE_URL = "";
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.PLAN_LANG;
delete process.env.CONV_LANG;
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const P = require("../lib/presentation-record-fixture");
const { R } = P;
const show = (x) => { try { return JSON.stringify(x); } catch (_) { return String(x); } };
// need(rel, name) -> the named export of a planned module; fails the case naming what is missing.
function need(rel, name) {
  const m = R.tryRequire(rel);
  assert.ok(!m.__missing, `${rel} does not load yet: ${m.__missing}`);
  assert.ok(m[name] !== undefined, `${rel} has no export ${name}`);
  return m[name];
}

let tag = 9360;
const at = (stage, o) => R.sessionAt(stage || "outline", Object.assign({ tag: ++tag }, o || {}));
// recorded(s, o) -> the outline record after one bin/plan-link --step outline run (asserts the run).
function recorded(s, o) {
  const r = P.planLink(s.sid, "outline", o);
  assert.equal(r.rc, 0, `plan-link exit ${r.rc}: ${r.err}`);
  return P.readRecord(s.sid, "outline");
}
// planLinkAsync(sid) -> Promise of the exit code of one bin/plan-link --step outline child.
function planLinkAsync(sid) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(P.ROOT, "bin/plan-link"), "--session", sid, "--step", "outline"], { env: R.envFor({}), cwd: R.TDIR, stdio: "ignore" });
    const t = setTimeout(() => c.kill(), 60000);
    c.on("close", (rc) => { clearTimeout(t); resolve(rc); });
  });
}

caseBegin("record-shape-and-atomic-write", "hooks/lib/presentation-record.js");
test("bin/plan-link --step records the shown line once: shape, turn, link, one version", () => {
  const s = at("outline");
  const turnId = P.newPromptTurn(s.sid);
  const rec = recorded(s);
  assert.ok(rec, `no record file: ${P.recordFiles(s.sid).join(",")}`);
  assert.equal(rec.member, "outline");
  assert.ok(typeof rec.recordId === "string" && rec.recordId !== "", show(rec));
  assert.equal(rec.turnId, turnId, "the record carries the prompt turn it was shown in");
  assert.equal((rec.link || {}).url, R.linesFor(s.sid, "outline").url, show(rec.link));
  assert.equal(rec.awaitsSentinel, true, "gate ON, unapproved, presentable: the record awaits the sentinel");
  assert.ok(Array.isArray(rec.versions) && rec.versions.length === 1, show(rec.versions));
  assert.ok(rec.versions[0].identity && typeof rec.versions[0].identity === "object", show(rec.versions[0]));
  assert.equal(rec.recordedAt, rec.versions[0].recordedAt, "top-level recordedAt is the last version's");
  assert.ok(typeof rec.writer === "string" && rec.writer !== "", show(rec));
  assert.ok(!("spentAt" in rec) || rec.spentAt == null, "a fresh record is not spent");
});
test("parallel writers leave one parseable record and no temp file", async () => {
  const s = at("outline");
  P.newPromptTurn(s.sid);
  const rcs = await Promise.all([1, 2, 3, 4, 5, 6].map(() => planLinkAsync(s.sid)));
  assert.deepEqual(rcs, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(P.recordFiles(s.sid), [path.basename(P.recordPath(s.sid, "outline"))], "only the record file, no tmp left");
  const rec = P.readRecord(s.sid, "outline");
  assert.ok(rec && Array.isArray(rec.versions) && rec.versions.length >= 1, `record unreadable after the race: ${show(rec)}`);
});
// writeAsync(sid, n) -> Promise of the exit code of one child calling writeRecord with identity n.
const WRITE_CHILD = "const PR=require(process.argv[1]);const n=process.argv[3];" +
  "process.exit(PR.writeRecord(process.argv[2],'outline',{identity:{contentSha:n.repeat(64)},writer:'race-'+n,awaitsSentinel:true})?0:1);";
function writeAsync(sid, n) {
  return new Promise((resolve) => {
    const args = ["-e", WRITE_CHILD, path.join(P.ROOT, "hooks/lib/presentation-record.js"), sid, String(n)];
    const c = spawn(process.execPath, args, { env: R.envFor({}), cwd: R.TDIR, stdio: "ignore" });
    const t = setTimeout(() => c.kill(), 60000);
    c.on("close", (rc) => { clearTimeout(t); resolve(rc); });
  });
}
test("parallel writers of distinct identities in one turn: every version is kept (detail: append)", async () => {
  const s = at("outline");
  P.newPromptTurn(s.sid);
  const ids = [1, 2, 3, 4, 5, 6];
  const rcs = await Promise.all(ids.map((n) => writeAsync(s.sid, n)));
  assert.deepEqual(rcs, [0, 0, 0, 0, 0, 0], "every writer reports its write");
  const rec = P.readRecord(s.sid, "outline");
  assert.ok(rec && Array.isArray(rec.versions), `record unreadable after the race: ${show(rec)}`);
  const kept = rec.versions.map((v) => (v.identity || {}).contentSha).sort();
  assert.deepEqual(kept, ids.map((n) => String(n).repeat(64)), `versions lost in the race: ${show(rec.versions)}`);
});
caseEnd();

// A failed tmp write or a failed rename must leave the previous record byte-for-byte, no tmp file and
// no receipt; writeRecord answers null. A transient EPERM on the rename is retried and succeeds.
caseBegin("write-and-rename-failure-leave-nothing", "hooks/lib/presentation-record.js");
function withFsFault(patch, fn) {
  const saved = { writeFileSync: fs.writeFileSync, renameSync: fs.renameSync };
  Object.assign(fs, patch(saved));
  try { return fn(); } finally { Object.assign(fs, saved); }
}
const errOf = (code) => Object.assign(new Error(`injected ${code}`), { code });
const FAULTS = [
  { name: "tmp-write-throws", patch: (o) => ({ writeFileSync: (f, ...a) => { if (String(f).endsWith(".tmp")) throw errOf("ENOSPC"); return o.writeFileSync(f, ...a); } }) },
  { name: "rename-exdev-not-retried", patch: () => ({ renameSync: () => { throw errOf("EXDEV"); } }) },
  { name: "rename-eperm-exhausts-retries", patch: () => ({ renameSync: () => { throw errOf("EPERM"); } }) },
];
for (const { name, patch } of FAULTS) {
  test(`${name}: writeRecord -> null, old record unchanged, no tmp, no receipt`, () => {
    const PR = require(path.join(P.ROOT, "hooks/lib/presentation-record.js"));
    const sid = `f2935fault${++tag}`;
    P.newPromptTurn(sid);
    const first = PR.writeRecord(sid, "outline", { identity: { contentSha: "1".repeat(64) }, writer: "fixture", awaitsSentinel: true });
    assert.ok(first, `${name}: the control write failed`);
    const before = fs.readFileSync(P.recordPath(sid, "outline"), "utf8");
    const got = withFsFault(patch, () => PR.writeRecord(sid, "outline", { identity: { contentSha: "2".repeat(64) }, writer: "fixture", awaitsSentinel: true }));
    assert.equal(got, null, `${name}: writeRecord reported success`);
    assert.equal(fs.readFileSync(P.recordPath(sid, "outline"), "utf8"), before, `${name}: the record changed`);
    assert.deepEqual(P.recordFiles(sid), [path.basename(P.recordPath(sid, "outline"))], `${name}: a tmp file is left`);
    assert.equal(R.receiptExists(sid, "outline"), false, `${name}: a receipt was written`);
    assert.equal(withFsFault(patch, () => PR.spendRecord(sid, "outline", first.recordId)), false, `${name}: spend reported success`);
    assert.ok(!P.readRecord(sid, "outline").spentAt, `${name}: a failed spend left spentAt`);
  });
}
test("transient EPERM on rename is retried and the version lands", () => {
  const PR = require(path.join(P.ROOT, "hooks/lib/presentation-record.js"));
  const sid = `f2935fault${++tag}`;
  P.newPromptTurn(sid);
  PR.writeRecord(sid, "outline", { identity: { contentSha: "1".repeat(64) }, writer: "fixture", awaitsSentinel: true });
  let fails = 2;
  const got = withFsFault((o) => ({ renameSync: (a, b) => { if (fails-- > 0) throw errOf("EPERM"); return o.renameSync(a, b); } }),
    () => PR.writeRecord(sid, "outline", { identity: { contentSha: "2".repeat(64) }, writer: "fixture", awaitsSentinel: true }));
  assert.ok(got && got.versions.length === 2, show(got));
  assert.equal(P.readRecord(sid, "outline").versions.length, 2);
  assert.deepEqual(P.recordFiles(sid), [path.basename(P.recordPath(sid, "outline"))], "no tmp left");
});
caseEnd();

caseBegin("spend-checks-record-id", "hooks/lib/presentation-record.js");
test("spendRecord marks spentAt only for the matching recordId", () => {
  const spendRecord = need("hooks/lib/presentation-record.js", "spendRecord");
  const s = at("outline");
  P.newPromptTurn(s.sid);
  const rec = recorded(s);
  assert.ok(rec, "no record to spend");
  spendRecord(s.sid, "outline", "not-" + rec.recordId);
  assert.ok(!P.readRecord(s.sid, "outline").spentAt, "a foreign recordId spent the record");
  spendRecord(s.sid, "outline", rec.recordId);
  const after = P.readRecord(s.sid, "outline");
  assert.ok(typeof after.spentAt === "string" && after.spentAt !== "", show(after));
  assert.equal(after.recordId, rec.recordId, "spend keeps the recordId");
});
caseEnd();

caseBegin("versions-per-prompt-turn", "hooks/lib/presentation-record.js");
test("inside one prompt turn a second write appends a version under the same recordId", () => {
  const s = at("outline");
  P.newPromptTurn(s.sid);
  const a = recorded(s);
  fs.appendFileSync(s.plan, "\nchanged inside the turn\n");
  const b = recorded(s);
  assert.ok(a && b, "no record");
  assert.equal(b.recordId, a.recordId);
  assert.equal(b.versions.length, 2, show(b.versions));
  assert.notEqual(show(b.versions[0].identity), show(b.versions[1].identity), "the edit changed the identity");
  assert.equal(b.recordedAt, b.versions[1].recordedAt);
});
test("a new prompt turn starts a new record: new recordId, new turnId, one version", () => {
  const s = at("outline");
  P.newPromptTurn(s.sid);
  const a = recorded(s);
  const t2 = P.newPromptTurn(s.sid);
  const b = recorded(s);
  assert.ok(a && b, "no record");
  assert.notEqual(b.recordId, a.recordId);
  assert.equal(b.turnId, t2);
  assert.equal(b.versions.length, 1, show(b.versions));
});
test("versions are capped at 20 and keep the newest", () => {
  const s = at("outline");
  P.newPromptTurn(s.sid);
  let last = null;
  for (let i = 0; i < 22; i++) {
    fs.appendFileSync(s.plan, `\nv${i}\n`);
    last = recorded(s);
  }
  assert.ok(last && last.versions.length === 20, `versions=${last && last.versions.length}`);
  assert.equal(last.recordedAt, last.versions[19].recordedAt);
});
caseEnd();

caseBegin("awaits-sentinel-classifier", "hooks/lib/presentation-record.js");
test("awaitsSentinel is false when CONFIRM_OUTLINE is off and when the outline is approved", () => {
  const off = at("outline");
  P.newPromptTurn(off.sid);
  const rOff = recorded(off, { cfg: R.cfg({ CONFIRM_OUTLINE: "off" }) });
  assert.ok(rOff, "gate OFF still records the shown line");
  assert.equal(rOff.awaitsSentinel, false, show(rOff));
  const ok = at("outline", { approved: true });
  P.newPromptTurn(ok.sid);
  const rOk = recorded(ok, { cfg: R.cfg({ CONFIRM_OUTLINE: "on" }) });
  assert.ok(rOk, "an approved plan still records the shown line");
  assert.equal(rOk.awaitsSentinel, false, show(rOk));
});
caseEnd();

caseBegin("legacy-receipt-is-no-receipt", "hooks/lib/presentation-record.js");
test("a pre-#2935 receipt (no recordId / identity) matching the plan is denied as no-receipt", () => {
  const s = at("outline");
  const p = R.linesFor(s.sid, "outline");
  R.writeReceiptRaw(s.sid, "outline", { absPath: p.plan, link: { kind: "url", value: p.url }, contentSha: R.sha256(p.plan), anchorUuid: "a-old", writtenAt: new Date().toISOString() });
  const e = R.echo(s.sid, "outline");
  assert.ok(e.denied && !e.dialog, `legacy receipt reached the dialog: ${show(e.json)}`);
  assert.match(show(e.json), /no-receipt/, show(e.json));
});
caseEnd();

// With no record in the turn, only the current member's receipt that awaits its sentinel and owes its
// continue keeps a presentation pending (the Stop guard's owesContinue condition, #2935 S8).
caseBegin("has-pending-presentation-receipt-contract", "hooks/lib/presentation-record.js");
test("hasPendingPresentation: pending only for the current member's awaiting, not continued receipt", () => {
  const PREC = require(path.join(P.ROOT, "hooks/lib/presentation-record.js"));
  const PRC = require(path.join(P.ROOT, "hooks/lib/presentation-receipt.js"));
  const currentMember = need("hooks/lib/presentation-members.js", "currentMember");
  const cases = [
    ["a receipt without awaitsSentinel", "outline", "outline", {}, false],
    ["an awaiting receipt of a member that is not current", "intent", "clarify_intent", { awaitsSentinel: true }, false],
    ["an awaiting receipt of the current member", "outline", "outline", { awaitsSentinel: true }, true],
    ["an awaiting receipt of the current member already continued", "outline", "outline", { awaitsSentinel: true }, false, true],
  ];
  for (const [name, stage, step, extra, want, continued] of cases) {
    const s = at("outline");
    P.newPromptTurn(s.sid);
    assert.equal(currentMember(s.sid), "outline", `fixture: the outline is the current member (${name})`);
    const body = R.seededReceiptBody(s.sid, stage, extra);
    if (!("awaitsSentinel" in extra)) delete body.awaitsSentinel;
    R.writeReceiptRaw(s.sid, step, body);
    if (continued) assert.ok(PRC.markContinued(s.sid, step), `fixture: markContinued (${name})`);
    assert.equal(PRC.readReceipt(s.sid, step).ok, true, `fixture: the receipt is well-formed (${name})`);
    assert.equal(PREC.hasPendingPresentation(s.sid), want, name);
  }
});
caseEnd();

caseBegin("members-match-ask-protected-presents", "hooks/lib/presentation-members.js");
test("the four members map one-to-one onto ASK_PROTECTED entries carrying `presents`", () => {
  const sentinelOf = need("hooks/lib/presentation-members.js", "sentinelOf");
  const ASK = need("hooks/lib/sentinel-patterns/ask-protected.js", "ASK_PROTECTED");
  const expected = { intent: "CONFIRM_INTENT", outline: "CONFIRM_OUTLINE", detail: "CONFIRM_DETAIL", user_verification: "USER_VERIFIED" };
  for (const [member, name] of Object.entries(expected)) assert.equal(sentinelOf(member), name, `sentinelOf(${member})`);
  const presenting = ASK.filter((e) => e.presents !== undefined && e.presents !== null);
  assert.deepEqual(presenting.map((e) => e.presents).sort(), Object.keys(expected).sort(), "presents values");
  assert.deepEqual(presenting.map((e) => e.name).sort(), Object.values(expected).sort(), "entries carrying presents");
  for (const other of ["clarify_intent", "write_tests", "", "USER_VERIFIED"]) assert.equal(sentinelOf(other), null, `sentinelOf(${show(other)})`);
});
caseEnd();

// The entry shape the members test above relies on: entryOf copies options.presents onto exactly the
// four presenting entries, pairwise, and leaves every other entry without the key.
caseBegin("presents-entry-contract", "hooks/lib/sentinel-patterns/ask-protected.js");
test("ASK_PROTECTED entries: bare name, prefix, and `presents` copied pairwise onto the four presenting entries only", () => {
  const ASK = need("hooks/lib/sentinel-patterns/ask-protected.js", "ASK_PROTECTED");
  assert.ok(Array.isArray(ASK) && ASK.length > 0, "ASK_PROTECTED is a non-empty array");
  for (const e of ASK) {
    assert.equal(typeof e.name, "string", `name of ${show(e)}`);
    assert.ok(!e.name.startsWith("WORKFLOW_"), `${e.name}: name carries no WORKFLOW_ prefix`);
    assert.equal(typeof e.prefix, "boolean", `${e.name}: prefix is a boolean`);
    assert.ok(Object.isFrozen(e), `${e.name}: entry is frozen`);
  }
  const want = { CONFIRM_INTENT: "intent", CONFIRM_OUTLINE: "outline", CONFIRM_DETAIL: "detail", USER_VERIFIED: "user_verification" };
  const byName = Object.fromEntries(ASK.map((e) => [e.name, e]));
  for (const [name, member] of Object.entries(want)) {
    assert.ok(byName[name], `${name} is an ASK_PROTECTED entry`);
    assert.equal(byName[name].prefix, false, `${name}: prefix false`);
    assert.equal(byName[name].presents, member, `${name}: presents`);
  }
  const extra = ASK.filter((e) => !(e.name in want) && Object.prototype.hasOwnProperty.call(e, "presents")).map((e) => e.name);
  assert.deepEqual(extra, [], "no other entry carries a presents key");
});
caseEnd();
