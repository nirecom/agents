"use strict";
// tests/hooks/feature-3056-pm-level-notify.js
// Tests: hooks/pm-session/pml2-notify.js, bin/lib/pm-notify/pml2-notices.js, hooks/pm-session/writer.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, pm-notify
// #3056: the unread notice of a stripped PM and its mailbox copy share one id and show once; a failing mailbox
// keeps the state notice; /pm-add and /pm-remove tell only the issue repo's other PML2; a /pm-remove that ends the PM
// settles the losing records first and keeps its own pml2 key.
// TL3 gap: the SessionStart pm-inbox hook path is not spawned; runInbox is the shared body of both paths.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-notify-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, rec, seed, world, promote, ok, winner, pml2Raw, notices, pmOf } = F;
const box = () => require(path.join(P.ROOT, "bin", "lib", "pm-notify", "mailbox.js"));
const inbox = () => require(path.join(P.ROOT, "bin", "lib", "pm-notify", "inbox.js"));
const runInbox = (sid) => inbox().runInbox(sid, { origin: null, budgetMs: 2000 });
const issueOf = (sid) => pmOf(sid).issues[0].number;
const assignOf = (id) => box().readBox(id).filter((e) => e && e.kind === "pm-assign");

// withDeliver(fn, body) — body runs with mailbox.deliver replaced by fn (looked up at call time).
function withDeliver(fn, body) {
  const m = box();
  const saved = m.deliver;
  m.deliver = fn;
  try { return body(); } finally { m.deliver = saved; }
}

caseBegin("pml2-notice-mailbox-dedupe", "bin/lib/pm-notify/pml2-notices.js");
test("N1 the stripped PM's notice and its mailbox copy share one id; the inbox shows it once and drains it", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  const [n] = notices(a.sid);
  assert.ok(n, "no notice in state");
  const mail = box().readBox(a.id).filter((e) => e && e.id === n.id);
  assert.strictEqual(mail.length, 1, `mailbox: ${JSON.stringify(box().readBox(a.id))}`);
  const text = runInbox(a.sid);
  const lines = text.split("\n").filter((l) => l.includes(c.name) || l.includes(c.id));
  assert.strictEqual(lines.length, 1, text);
  assert.match(lines[0], /o\/x/);
  assert.match(lines[0], /\/pm-promote/);
  assert.deepStrictEqual(notices(a.sid), [], "the notices are drained");
  assert.ok((pmOf(a.sid).seen_notifications || []).includes(n.id));
  const again = runInbox(a.sid);
  assert.ok(!again.includes(c.name) && !again.includes(c.id), again);
}));
caseEnd();

caseBegin("pml2-notice-mailbox-failure", "hooks/pm-session/pml2-notify.js");
test("N2 a failing mailbox does not fail the promote and the state notice stays", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const c = seed("PM-c");
  let calls = 0;
  withDeliver(() => { calls++; throw new Error("injected mailbox failure"); }, () => ok(promote(c.sid, "--repo x")));
  assert.ok(calls >= 1, "mailbox.deliver was not called");
  assert.strictEqual(notices(a.sid).length, 1);
  assert.strictEqual(winner("o/x"), c.id);
}));
caseEnd();

caseBegin("pml2-assign-notify-recipients", "hooks/pm-session/pml2-notify.js");
test("N3 /pm-add and /pm-remove tell the repo's other PML2 with a pm-assign entry; nobody else hears", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, ""));
  const b = seed("PM-b");
  const n = 9601;
  W.assertAccepted(F.run(b.sid, "pm-add", `#${n} reason`), "add", b.name);
  const got = assignOf(a.id);
  assert.strictEqual(got.length, 1, JSON.stringify(box().readBox(a.id)));
  assert.strictEqual(got[0].op, "add");
  assert.strictEqual(got[0].by_id, b.id);
  assert.strictEqual(got[0].by_name, b.name);
  assert.ok(JSON.stringify(got[0].issues).includes(String(n)), JSON.stringify(got[0]));
  W.assertAccepted(F.run(b.sid, "pm-remove", `#${n} done`), "remove", b.name);
  assert.deepStrictEqual(assignOf(a.id).map((e) => e.op), ["add", "remove"]);
  assert.deepStrictEqual(assignOf(b.id), [], "the acting PM gets nothing");
  W.assertAccepted(F.run(a.sid, "pm-add", "#9602 own"), "add", a.name);
  assert.deepStrictEqual(assignOf(a.id).map((e) => e.op), ["add", "remove"], "a PML2 does not tell itself");
}));
caseEnd();

caseBegin("pml2-assign-notify-no-pml2", "hooks/pm-session/pml2-notify.js");
test("N4 a repo with no PML2: /pm-add sends no pm-assign entry", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, "--repo x"));
  const b = seed("PM-b");
  W.assertAccepted(F.run(b.sid, "pm-add", "#9611 reason"), "add", b.name);
  assert.deepStrictEqual(assignOf(a.id), []);
}));
caseEnd();

caseBegin("pml2-assign-notify-per-repo", "hooks/pm-session/pml2-notify.js");
test("N6 with a different PML2 per repo, each /pm-add and /pm-remove reaches only the PML2 of the issue's repo", () => world(() => {
  const r = seed("PM-r");
  ok(promote(r.sid, ""));
  const x = seed("PM-x");
  ok(promote(x.sid, "--repo x"));
  const b = seed("PM-b");
  W.assertAccepted(F.run(b.sid, "pm-add", "o/x#9621 reason"), "add", b.name);
  assert.deepStrictEqual(assignOf(x.id).map((e) => e.op), ["add"], JSON.stringify(box().readBox(x.id)));
  assert.ok(JSON.stringify(assignOf(x.id)[0].issues).includes("9621"), JSON.stringify(assignOf(x.id)));
  assert.deepStrictEqual(assignOf(r.id), [], "the o/r PML2 heard of an o/x issue");
  W.assertAccepted(F.run(b.sid, "pm-add", "#9622 reason"), "add", b.name);
  assert.deepStrictEqual(assignOf(r.id).map((e) => e.op), ["add"]);
  assert.ok(JSON.stringify(assignOf(r.id)[0].issues).includes("9622"), JSON.stringify(assignOf(r.id)));
  assert.strictEqual(assignOf(x.id).length, 1, "the o/x PML2 heard of an o/r issue");
  W.assertAccepted(F.run(b.sid, "pm-remove", "o/x#9621 done"), "remove", b.name);
  assert.deepStrictEqual(assignOf(x.id).map((e) => e.op), ["add", "remove"]);
  assert.deepStrictEqual(assignOf(r.id).map((e) => e.op), ["add"]);
  assert.deepStrictEqual(assignOf(b.id), []);
}));
caseEnd();

caseBegin("pml2-ending-remove-settles", "hooks/pm-session/writer.js");
test("N5 a /pm-remove that ends the PM settles losing records first and keeps its own pml2 key", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const b = seed("PM-b", rec({ "o/x": 3 }));
  const r = F.run(b.sid, "pm-remove", `#${issueOf(b.sid)} done`);
  W.assertAccepted(r, "remove", b.name);
  assert.ok(pmOf(b.sid).archived_at, "the PM did not end");
  assert.ok(pml2Raw(b.sid), "the ended PM's pml2 key was dropped");
  assert.match(r.context, /o\/x/, "the note names the repo left without a PML2");
  assert.strictEqual(pml2Raw(a.sid), undefined, "the losing record was not settled");
  assert.strictEqual(winner("o/x"), null, "the old record came back to life");
}));
caseEnd();

caseBegin("pml2-ending-remove-settle-failure", "hooks/pm-session/writer.js");
test("N7 an ending /pm-remove whose settle write fails is refused with a retry; the PM is not archived", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const b = seed("PM-b", rec({ "o/x": 3 }));
  const n = issueOf(b.sid);
  const logLen = () => (pmOf(b.sid).assignment_log || []).length;
  const before = logLen();
  const inj = F.failingAt(b.sid, 0);
  const r = F.run(b.sid, "pm-remove", `#${n} done`, inj.deps);
  assert.ok(inj.writes.length >= 1, `the settle wrote to no other PM: ${W.brief(r)}`);
  F.refused(r, /retry|again/i);
  assert.strictEqual(r.context, undefined, W.brief(r));
  assert.ok(!pmOf(b.sid).archived_at, "the PM was archived although its settle failed");
  assert.deepStrictEqual(W.nums(pmOf(b.sid)), [n], "the issue was removed although the command failed");
  assert.strictEqual(logLen(), before,"the failed remove was logged");
  assert.ok(pml2Raw(a.sid), "the injected write was applied");
}));
caseEnd();
