"use strict";
// tests/bin/feature-3205-pm-owner-consumers.js
// Tests: bin/lib/pm-notify/common.js, hooks/lib/pm-review-writer.js, bin/workflow/lib/next-step/pm-audit-route.js, bin/workflow/lib/workflow-init/phases/pm-scan.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-session, pm-id, pm-notify, pre-confirm-audit, workflow-init
// #3205: what each consumer does with the four owner results (one owner, pm:null, undecidable, several):
// trustOf keeps them as they are (no pm-field second guess), the audit route picks pm / subagent / ask, and
// pm-scan writes pm_id-keyed records and notes. Only common.ownersOf is stubbed; ids compare, names display.
// TL3 gap: the closes-issues of a real plan file and a real owner lookup are replaced (getClosesIssues, ownersOf).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-consumers-"));
const savedCwd = process.cwd();
process.chdir(neutral);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const P = require("../lib/pm-state-fixture");
const DONE_AT = "2026-12-01T00:00:00.000Z";
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }));
const C = require(path.join(P.ROOT, "bin", "lib", "pm-notify", "common.js"));
const FACTS = require(path.join(P.ROOT, "hooks", "workflow-state", "session-facts.js"));
const route = () => P.load("bin/workflow/lib/next-step/pm-audit-route.js");
const scanPhase = () => P.load("bin/workflow/lib/workflow-init/phases/pm-scan.js");

const SA = P.uuid(0x32053a01);
const SB = P.uuid(0x32053b01);
P.seedPm(SA, P.pm({ id: "pm-aaaaaaaaaa", name: "PM-alpha", issues: [{ number: 7102, repo: "o/r" }] }));
P.seedPm(SB, P.pm({ id: "pm-bbbbbbbbbb", name: "PM-beta", issues: [{ number: 7104, repo: "o/r" }] }));
const OWN_A = { id: "pm-aaaaaaaaaa", name: "PM-alpha", session_id: SA };
const OWN_B = { id: "pm-bbbbbbbbbb", name: "PM-beta", session_id: SB };
// The four results by issue number. 7102 is held locally by PM-alpha yet answered pm:null (no field second guess).
const ANSWER = {
  7101: { ok: true, owner: OWN_A },
  7102: { ok: true, owner: null },
  7103: { ok: false, reason: "timeout" },
  7104: { ok: false, reason: "several-holders: pm-aaaaaaaaaa,pm-bbbbbbbbbb", several: [OWN_A, OWN_B] },
};
const realOwnersOf = C.ownersOf;
const realFacts = FACTS.getClosesIssues;
C.ownersOf = (refs) => ({ ok: true, answers: refs.map((r) => ANSWER[r.number] || { ok: true, owner: null }) });
after(() => { C.ownersOf = realOwnersOf; FACTS.getClosesIssues = realFacts; });
const closes = (nums) => { FACTS.getClosesIssues = () => nums.map((number) => ({ number, repo: "o/r" })); };
const ref = (n) => ({ number: n, repo: "o/r" });
const idsOf = (pms) => (pms || []).map((p) => p.id).sort();

caseBegin("owner-trust-of", "bin/lib/pm-notify/common.js");
// a listing in which a pre-#3205 (tag-shaped) PM holds 7102: the old trustOf turned that pm:null into pm-field-unset-held.
const HELD = [{ session_id: SA, file: "held.json", pm: P.pm({ tag: "PM-held", issues: [ref(7102)] }) }];
test("U1 decidedOwnersOf passes each of the four results through unchanged, even while a listed PM holds the pm:null issue", () => {
  const b = C.decidedOwnersOf([7101, 7102, 7103, 7104].map(ref), 2000, HELD);
  assert.ok(b.ok, JSON.stringify(b));
  assert.deepStrictEqual(b.answers, [ANSWER[7101], ANSWER[7102], ANSWER[7103], ANSWER[7104]]);
  assert.ok(!/pm-field-/.test(JSON.stringify(b)), JSON.stringify(b));
});
caseEnd();

caseBegin("owner-audit-route", "bin/workflow/lib/next-step/pm-audit-route.js");
const SW = P.uuid(0x32053c01);
P.seedState(SW);
test("U2 one owner routes to that PM, carried by id and name", () => {
  closes([7101]);
  const r = route().routeOf(SW, { runId: null });
  assert.strictEqual(r.route, "pm", JSON.stringify(r));
  assert.deepStrictEqual(r.pms.map((p) => [p.id, p.name, p.session_id]), [["pm-aaaaaaaaaa", "PM-alpha", SA]]);
});
test("U3 pm:null routes to the subagent as no-owner, even while a local PM state holds the issue", () => {
  closes([7102]);
  assert.strictEqual(route().routeOf(SW, { runId: null }).route, "subagent");
  const pc = P.load("hooks/lib/pm-review-writer.js").pmCandidatesOf(SW);
  assert.strictEqual(pc.reason, "no-owner", JSON.stringify(pc));
});
test("U4 an undecidable owner asks as owner-undecidable", () => {
  closes([7103]);
  const r = route().routeOf(SW, { runId: null });
  assert.deepStrictEqual([r.route, r.reason], ["ask", "owner-undecidable"], JSON.stringify(r));
});
test("U5 several holders ask as several-assigned-pms offering each of them", () => {
  closes([7104]);
  const r = route().routeOf(SW, { runId: null });
  assert.deepStrictEqual([r.route, r.reason], ["ask", "several-assigned-pms"], JSON.stringify(r));
  assert.deepStrictEqual(idsOf(r.pms), ["pm-aaaaaaaaaa", "pm-bbbbbbbbbb"]);
});
test("U6 askHint offers pm:<id> and shows the name", () => {
  const h = route().askHint("outline", "several-assigned-pms", [OWN_A, OWN_B]);
  assert.ok(h.includes("--audit-route pm:pm-aaaaaaaaaa") && h.includes("--audit-route pm:pm-bbbbbbbbbb"), h);
  assert.ok(h.includes("PM-alpha") && h.includes("PM-beta"), h);
});
caseEnd();

caseBegin("owner-pm-scan", "bin/workflow/lib/workflow-init/phases/pm-scan.js");
let sid;
beforeEach(() => { sid = P.uuid(0x32053d00 + Math.floor(Math.random() * 0xff)); P.seedState(sid); });
const stateOf = (nums) => ({ issues: nums, repo_map: Object.fromEntries(nums.map((_, i) => [i, "o/r"])) });
const notesOf = () => C.readNotes(sid);
const key = (n) => C.keyOf(ref(n));
test("U7 one owner: the record names the pm_id and the start note goes to_pm_id", () => {
  const r = scanPhase().pmScan(stateOf([7101]), sid);
  assert.ok(!r.blocked, JSON.stringify(r));
  scanPhase().recordStart(stateOf([7101]), sid);
  const { notes, records } = notesOf();
  assert.strictEqual(records[key(7101)].pm_id, "pm-aaaaaaaaaa", JSON.stringify(records));
  assert.ok(!("tag" in records[key(7101)]), JSON.stringify(records));
  const start = notes.filter((n) => n.point === "start" && n.issue === "o/r#7101");
  assert.strictEqual(start.length, 1, JSON.stringify(notes));
  assert.strictEqual(start[0].to_pm_id, "pm-aaaaaaaaaa", JSON.stringify(start));
  assert.ok(!("to_tag" in start[0]), JSON.stringify(start));
});
test("U8 pm:null: the record is {pm_id:null, at} and no start note is kept", () => {
  scanPhase().pmScan(stateOf([7102]), sid);
  scanPhase().recordStart(stateOf([7102]), sid);
  const { notes, records } = notesOf();
  assert.deepStrictEqual(Object.keys(records[key(7102)] || {}).sort(), ["at", "pm_id"], JSON.stringify(records));
  assert.strictEqual(records[key(7102)].pm_id, null);
  assert.deepStrictEqual(notes.filter((n) => n.point === "start"), []);
});
test("U9 undecidable: an undelivered start note with the reason, and no record", () => {
  scanPhase().pmScan(stateOf([7103]), sid);
  const { notes, records } = notesOf();
  assert.ok(!(key(7103) in records), JSON.stringify(records));
  const n = notes.find((x) => x.point === "start" && x.issue === "o/r#7103");
  assert.ok(n && n.result === "undelivered" && n.reason === "timeout", JSON.stringify(notes));
});
test("U10 several holders: a multi-pm note per PM (to_pm_id) and the init is blocked naming both", () => {
  const r = scanPhase().pmScan(stateOf([7104]), sid);
  assert.ok(r.blocked && r.reason === "multi-pm", JSON.stringify(r));
  assert.ok(r.hint.includes("PM-alpha") && r.hint.includes("PM-beta"), r.hint);
  const multi = notesOf().notes.filter((n) => n.point === "multi-pm");
  assert.deepStrictEqual(multi.map((n) => n.to_pm_id).sort(), ["pm-aaaaaaaaaa", "pm-bbbbbbbbbb"], JSON.stringify(multi));
});
caseEnd();
