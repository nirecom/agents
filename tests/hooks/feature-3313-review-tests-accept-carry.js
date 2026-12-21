"use strict";
// tests/hooks/feature-3313-review-tests-accept-carry.js
// Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js, hooks/workflow-state/state-io/review-tests-accepted-gaps.js
// Tags: TL2, workflow, review-tests, warnings-accepted, accepted-gap, snapshot, carry, content-oid, accept-sentinel, scope:issue-specific, issue-3313
// #3313 D1: WARNINGS_ACCEPTED carries the rows of the gate's last HIGH snapshot whose content OID is unchanged
// into the session's accepted-gaps ledger, so the next gate run demotes them; unreviewed or refused accepts carry nothing.
// TL3 gap (what this test does NOT catch):
// - a real claude -p session: the ask dialog approving the sentinel and the PostToolUse hook firing on it
// - a forked RT-0 whose CLAUDE_CODE_SESSION_ID differs from the hook's session_id (detail D5)
// Mitigation: the sentinel runs through the real workflow-mark.js; the snapshot comes from the real store module.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

// Assumed interface (detail Files to modify):
//   hooks/workflow-state/state-io/review-tests-accepted-gaps.js: writeSnapshot(sid, {v:1, root, at, rows}), readLedger(sid).
//   skills/review-tests/scripts/gate/accepted-gaps.js: snapshotOf(lists, root) -> rows [{kind,key,path,scope,oid,row}];
//     demoteAccepted(lists, ledger, root) -> {kept, accepted}.
//   Ledger <control dir>/review-tests-accepted-gaps.jsonl ({v:2, kind, key, path, oid, row, reason}); snapshot review-tests-gate-high.json.
const restore = isolate();
const F = require("../lib/review-tests-recovery-fixture").make();
after(() => { restore(); F.cleanup(); });
const { ROOT, NOTHING, repo, stage, fp, fpOf, seed, ctl, marker, send, status, sidOf, assertRecovered } = F;
const STORE = path.join(ROOT, "hooks", "workflow-state", "state-io", "review-tests-accepted-gaps.js");
const GAPS = path.join(ROOT, "skills", "review-tests", "scripts", "gate", "accepted-gaps.js");
const LEDGER = "review-tests-accepted-gaps.jsonl";
const SNAPSHOT = "review-tests-gate-high.json";
const HEAVY = (samples) => `HEAVY: tests/h.sh tier=HARD basis=median samples=${samples} median=200 host=h shrinks=no`;
const H_BODY = "#!/usr/bin/env bash\necho heavy";

// arrange(tag) -> {d, sid}: a repo with tests/h.sh staged next to the fixture's files, review_tests in_progress.
function arrange(tag) {
  const d = repo();
  stage(d, "tests/h.sh", H_BODY);
  const sid = sidOf(tag);
  seed(sid);
  return { d, sid };
}
// putSnapshot(sid, d) -> the one snapshot row of HEAVY(5), placed through the real store module.
function putSnapshot(sid, d) {
  const rows = require(GAPS).snapshotOf([[{ kind: "heavy-hard", row: HEAVY(5) }]], d);
  assert.strictEqual(rows.length, 1, `snapshot row derived: ${JSON.stringify(rows)}`);
  require(STORE).writeSnapshot(sid, { v: 1, root: d, at: new Date().toISOString(), rows });
  assert.ok(fs.existsSync(ctl(sid, SNAPSHOT)), "the snapshot sits in the session's control dir");
  return rows[0];
}
// warn(sid, d) — the real WARNINGS sentinel: review_tests complete with a warnings_summary to accept.
function warn(sid, d) {
  const out = send(sid, d, null, { cmd: `echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint=${fpOf(sid, d)} warnings=1>>"` });
  assert.ok(F.reviewTests(sid).warnings_summary, `warnings recorded: ${out}`);
}
// acceptCleared(sid, d) — WARNINGS then ACCEPTED: the WARNINGS_CLEARED outcome.
function acceptCleared(sid, d) {
  warn(sid, d);
  const out = send(sid, d);
  assert.ok(!F.reviewTests(sid).warnings_summary, `warnings cleared: ${out}`);
  return out;
}
const ledgerRows = (sid) => (fs.existsSync(ctl(sid, LEDGER))
  ? fs.readFileSync(ctl(sid, LEDGER), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : []);

caseBegin("warnings-cleared-carries-to-ledger", "hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js");
test("(a) WARNINGS_CLEARED moves the snapshot row to the ledger, and the gate's demoteAccepted then demotes it", () => {
  const { d, sid } = arrange("a");
  const snap = putSnapshot(sid, d);
  acceptCleared(sid, d);
  const rows = ledgerRows(sid);
  assert.strictEqual(rows.length, 1, JSON.stringify(rows));
  assert.deepStrictEqual([rows[0].v, rows[0].kind, rows[0].key, rows[0].path, rows[0].oid],
    [2, "heavy-hard", snap.key, "tests/h.sh", snap.oid], JSON.stringify(rows[0]));
  assert.ok(!fs.existsSync(ctl(sid, SNAPSHOT)), "the applied outcome removes the snapshot");
  const gaps = require(GAPS);
  const d2 = gaps.demoteAccepted([[{ kind: "heavy-hard", row: HEAVY(9) }]], require(STORE).readLedger(sid), d);
  assert.strictEqual(d2.accepted.length, 1, "the next gate run demotes the carried row (volatile fields changed)");
  assert.deepStrictEqual(d2.kept, [[]]);
});
caseEnd();

caseBegin("changed-file-is-not-carried", "hooks/workflow-state/state-io/review-tests-accepted-gaps.js");
test("(b) a file changed after the snapshot (working tree, or index only) is not carried; the snapshot is still removed", () => {
  const scenes = [
    ["worktree", (d) => fs.writeFileSync(path.join(d, "tests/h.sh"), "#!/usr/bin/env bash\necho changed\n")],
    ["index-only", (d) => { stage(d, "tests/h.sh", "echo staged other"); fs.writeFileSync(path.join(d, "tests/h.sh"), `${H_BODY}\n`); }],
  ];
  for (const [label, change] of scenes) {
    const { d, sid } = arrange(`b${label.length}`);
    putSnapshot(sid, d);
    change(d);
    acceptCleared(sid, d);
    assert.deepStrictEqual(ledgerRows(sid), [], `${label}: nothing carried`);
    assert.ok(!fs.existsSync(ctl(sid, SNAPSHOT)), `${label}: the snapshot is removed`);
  }
});
caseEnd();

caseBegin("unreviewed-accept-carries-nothing", "hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js");
test("(c) RECOVERED_UNREVIEWED writes no ledger and removes the snapshot", () => {
  const { d, sid } = arrange("c");
  putSnapshot(sid, d);
  marker(sid, "terminal", "3", fp(d, sid));
  assertRecovered(sid, send(sid, d), "unreviewed-terminal-3", "(c)");
  assert.ok(!fs.existsSync(ctl(sid, LEDGER)), "no ledger");
  assert.ok(!fs.existsSync(ctl(sid, SNAPSHOT)), "the snapshot is removed");
});
caseEnd();

caseBegin("continuing-accept-carries-only-a-snapshot", "hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js");
test("(d) RECOVERED_CONTINUING with no snapshot writes no ledger (Concerns are not carried)", () => {
  const { d, sid } = arrange("d");
  marker(sid, "continuing", "1", fp(d, sid));
  assertRecovered(sid, send(sid, d), "continuing-1", "(d)");
  assert.ok(!fs.existsSync(ctl(sid, LEDGER)), "no ledger");
});
test("(d) RECOVERED_CONTINUING with a snapshot is on the allow-list: its row is carried", () => {
  const { d, sid } = arrange("dd");
  const snap = putSnapshot(sid, d);
  marker(sid, "continuing", "1", fp(d, sid));
  assertRecovered(sid, send(sid, d), "continuing-1", "(d) with snapshot");
  assert.deepStrictEqual(ledgerRows(sid).map((r) => [r.key, r.oid]), [[snap.key, snap.oid]]);
});
caseEnd();

caseBegin("every-recovery-outcome-carries", "hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js");
// reopen(sid) — review_tests as write_code's completion reopens it (pending + reopen_reason).
function reopen(sid) {
  const file = path.join(F.STATE, `${sid}.json`);
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  state.steps.review_tests = { status: "pending", reopen_reason: "write-code-stale" };
  fs.writeFileSync(file, JSON.stringify(state));
}
const RECOVERIES = [
  ["RECOVERED_TERMINAL", "terminal-2", (d, sid) => marker(sid, "terminal", "2", "")],
  ["RECOVERED", "accept-reopened-review-tests", (d, sid) => reopen(sid)],
  ["RECOVERED_FALLBACK", "fallback-3",
    (d, sid) => F.fallbackRaw(sid, "NEEDS_REVISION", marker(sid, "terminal", "3", fp(d, sid)))],
];
for (const [outcome, source, setUp] of RECOVERIES) {
  test(`(h) ${outcome} moves the snapshot row to the ledger and removes the snapshot`, () => {
    const { d, sid } = arrange(`h${source.length}`);
    const snap = putSnapshot(sid, d);
    setUp(d, sid);
    assertRecovered(sid, send(sid, d), source, outcome);
    assert.deepStrictEqual(ledgerRows(sid).map((r) => [r.key, r.oid]), [[snap.key, snap.oid]], outcome);
    assert.ok(!fs.existsSync(ctl(sid, SNAPSHOT)), `${outcome}: the snapshot is removed`);
  });
}
caseEnd();

caseBegin("refused-accept-keeps-snapshot", "hooks/workflow-mark/review-tests-handler.js");
test("(e) an UNCHANGED_OUTCOMES refusal (nothing to clear) writes no ledger and keeps the snapshot", () => {
  const { d, sid } = arrange("e");
  putSnapshot(sid, d);
  const out = send(sid, d);
  assert.strictEqual(status(sid), "in_progress", out);
  assert.ok(out.includes(NOTHING), `refused: ${out}`);
  assert.ok(!fs.existsSync(ctl(sid, LEDGER)), "no ledger");
  assert.ok(fs.existsSync(ctl(sid, SNAPSHOT)), "the snapshot is kept for a retry");
});
caseEnd();

caseBegin("same-key-and-oid-not-duplicated", "hooks/workflow-state/state-io/review-tests-accepted-gaps.js");
test("(f) carrying the same key and OID twice leaves one ledger record", () => {
  const { d, sid } = arrange("f");
  putSnapshot(sid, d);
  acceptCleared(sid, d);
  putSnapshot(sid, d);
  acceptCleared(sid, d);
  assert.strictEqual(ledgerRows(sid).length, 1, JSON.stringify(ledgerRows(sid)));
});
caseEnd();

caseBegin("other-session-snapshot-not-carried", "hooks/workflow-mark/review-tests-handler/carry-accepted-gaps.js");
test("(g) a snapshot under another session id is not carried by this session's accept (D5)", () => {
  const { d, sid } = arrange("g");
  const other = sidOf("gother");
  putSnapshot(other, d);
  acceptCleared(sid, d);
  assert.ok(!fs.existsSync(ctl(sid, LEDGER)), "no ledger for the accepting session");
  assert.ok(!fs.existsSync(ctl(other, LEDGER)), "no ledger for the other session");
  assert.ok(fs.existsSync(ctl(other, SNAPSHOT)), "the other session's snapshot is untouched");
});
caseEnd();
