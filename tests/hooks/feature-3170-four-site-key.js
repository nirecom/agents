"use strict";
// tests/hooks/feature-3170-four-site-key.js
// Tests: hooks/lib/audit-cover.js, hooks/lib/pre-confirm-audit.js, hooks/workflow-gate/user-verified-audit.js, hooks/workflow-gate/supervisor-check.js, hooks/supervisor-guard/audit-arm.js
// Tags: TL2, scope:issue-specific, supervisor-audit, normalized-key, acceptance, stop-edge, user-verification
// #3170 S2: the four consumers of one run — settle (judgeStage), the TR5 gate, the pre-merge
// backstop and the Stop edge — read the same normalized key, so a CRLF-only plan rewrite is "the
// same content" at all four. subCheckCovered (hooks/lib/audit-cover.js, new) is the one cover
// predicate: a settled sub-check, or an accepted run that judged the sub-check at the same key.
// TL3 gap: the four sites run in separate children on one fixture; a live session reaches them
// through different hooks at different moments, with no ordering guarantee checked here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const C = require("./feature-3170-four-site-key/scene");
after(() => { C.cleanup(); restore(); });
const ROOT = path.resolve(__dirname, "..", "..");

// shared(tag) -> one CONTINUE run that carries both TR3 (detail stage) and TR5, judged at the
// current keys of every sub-check, so all four sites read the same run.
function shared(tag) {
  const s = C.H.scene(tag);
  const cwd = C.H.gitRepo();
  fs.writeFileSync(path.join(cwd, "work.txt"), "change\n");
  C.UV.writePlans(s, ["intent", "outline", "detail"]);
  const k = C.keys(s, cwd);
  const r = C.fullRun("run-0001", "CONTINUE", k, "TR5");
  r.tr_ids = ["TR3", "TR5"];
  r.trigger_input_keys = { TR3: k.f.input_version, TR5: k.f.input_version };
  C.UV.seedRuns(s, [r]);
  return { s, cwd, k };
}
const sites = (c) => ({
  settle: C.settle(c.s, "detail").state,
  gate: C.tr5At(c.s, c.cwd),
  backstop: C.preMerge(c.s, c.cwd),
  stop: C.stop(c.s, c.cwd, ["TR5"]).action,
});
const AGREE = { settle: "settled-continue", gate: "APPROVE", backstop: "PASS", stop: "consume" };

caseBegin("regression: unchanged content — settle, gate and backstop accept the shared run", "hooks/lib/pre-confirm-audit.js");
test("regression: unchanged content — settle, gate and backstop accept the shared run", () => {
  const got = sites(shared("same"));
  assert.deepStrictEqual({ settle: got.settle, gate: got.gate, backstop: got.backstop },
    { settle: AGREE.settle, gate: AGREE.gate, backstop: AGREE.backstop }, JSON.stringify(got));
});
caseEnd();

caseBegin("unchanged content: the Stop TR5 edge of the settled shared run is consumed", "hooks/supervisor-guard/audit-arm.js");
test("unchanged content: the Stop TR5 edge of the settled shared run is consumed", () => {
  assert.strictEqual(sites(shared("same4")).stop, "consume");
});
caseEnd();

caseBegin("CRLF-only plan rewrite: all four sites agree the content is unchanged", "hooks/workflow-gate/user-verified-audit.js");
test("CRLF-only plan rewrite: all four sites agree the content is unchanged", () => {
  const c = shared("crlf");
  C.crlf(c.s, "detail");
  assert.deepStrictEqual(sites(c), AGREE);
});
caseEnd();

caseBegin("a difference off the list: all four sites agree the content moved", "hooks/workflow-gate/supervisor-check.js");
test("a difference off the list: all four sites agree the content moved", () => {
  const c = shared("edit");
  C.edit(c.s, "detail");
  const got = sites(c);
  assert.notStrictEqual(got.settle, "settled-continue", JSON.stringify(got));
  assert.ok(C.isArm(got.gate), got.gate);
  assert.notStrictEqual(got.backstop, "PASS");
  assert.strictEqual(got.stop, "arm");
});
caseEnd();

// subCheckCovered: audit-cover.js is new, so it is required inside each case.
const ID = "outline-detail";
const KEY = `n1:${"a".repeat(64)}`;
const OTHER = `n1:${"b".repeat(64)}`;
const ACC = (runId) => [{ run_id: runId, reason: "r", actor: "u" }];
const run = (outcome, subs, ik, verdict = "BLOCK") => ({ id: "run-0001", outcome, verdict, tr_ids: ["TR3"], sub_checks: subs, input_key: ik });
const covered = (audit, key) => require(path.join(ROOT, "hooks/lib/audit-cover.js")).subCheckCovered(audit, ID, key);

caseBegin("subCheckCovered: a terminal run that judged the sub-check at the key covers it", "hooks/lib/audit-cover.js");
test("subCheckCovered: a terminal run that judged the sub-check at the key covers it", () => {
  assert.strictEqual(covered({ ledger: [run("terminal", [ID], { [ID]: KEY }, "CONTINUE")] }, KEY), true);
});
caseEnd();

caseBegin("subCheckCovered: a null key is never covered, even over a settled run", "hooks/lib/audit-cover.js");
test("subCheckCovered: a null key is never covered, even over a settled run", () => {
  assert.strictEqual(covered({ ledger: [run("terminal", [ID], { [ID]: KEY }, "CONTINUE")] }, null), false);
});
caseEnd();

caseBegin("subCheckCovered: no run and no acceptance does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: no run and no acceptance does not cover", () => {
  assert.strictEqual(covered({ ledger: [] }, KEY), false);
});
caseEnd();

caseBegin("subCheckCovered: a released run without acceptance does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: a released run without acceptance does not cover", () => {
  assert.strictEqual(covered({ ledger: [run("discarded-stale", [ID], { [ID]: KEY })] }, KEY), false);
});
caseEnd();

caseBegin("subCheckCovered: an accepted released run that judged the sub-check at the key covers it", "hooks/lib/audit-cover.js");
test("subCheckCovered: an accepted released run that judged the sub-check at the key covers it", () => {
  const audit = { ledger: [run("discarded-stale", [ID], { [ID]: KEY })], block_overrides: ACC("run-0001") };
  assert.strictEqual(covered(audit, KEY), true);
});
caseEnd();

caseBegin("subCheckCovered: an accepted run at another key does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: an accepted run at another key does not cover", () => {
  const audit = { ledger: [run("discarded-stale", [ID], { [ID]: OTHER })], block_overrides: ACC("run-0001") };
  assert.strictEqual(covered(audit, KEY), false);
});
caseEnd();

caseBegin("subCheckCovered: an accepted run that did not hold the sub-check does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: an accepted run that did not hold the sub-check does not cover", () => {
  const audit = { ledger: [run("discarded-stale", ["intent-outline"], { "intent-outline": KEY, [ID]: KEY })], block_overrides: ACC("run-0001") };
  assert.strictEqual(covered(audit, KEY), false);
});
caseEnd();

caseBegin("subCheckCovered: an acceptance of a different run does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: an acceptance of a different run does not cover", () => {
  const audit = { ledger: [run("discarded-stale", [ID], { [ID]: KEY })], block_overrides: ACC("run-0009") };
  assert.strictEqual(covered(audit, KEY), false);
});
caseEnd();

const withTr5 = (r) => Object.assign(r, { tr_ids: ["TR3", "TR5"] });

caseBegin("subCheckCovered: an accepted released run that carries TR5 does not cover", "hooks/lib/audit-cover.js");
test("subCheckCovered: an accepted released run that carries TR5 does not cover", () => {
  const audit = { ledger: [withTr5(run("discarded-stale", [ID], { [ID]: KEY }))], block_overrides: ACC("run-0001") };
  assert.strictEqual(covered(audit, KEY), false);
});
caseEnd();

caseBegin("subCheckCovered: a terminal run that carries TR5 still covers its settled sub-check", "hooks/lib/audit-cover.js");
test("subCheckCovered: a terminal run that carries TR5 still covers its settled sub-check", () => {
  const audit = { ledger: [withTr5(run("terminal", [ID], { [ID]: KEY }, "CONTINUE"))], block_overrides: ACC("run-0001") };
  assert.strictEqual(covered(audit, KEY), true);
});
caseEnd();

// #2859 / #3170 S2: an accepted TR5 run is not re-armed while the content is unchanged (rows in the part file).
const AR = require("./feature-3170-four-site-key/accepted-rearm-cases");

caseBegin("fixture: the seeded TR5 run is accepted by the real handler", "hooks/workflow-gate/user-verified-audit.js");
test("fixture: the seeded TR5 run is accepted by the real handler", AR.fixtureAccepted);
caseEnd();

caseBegin("outline skipped: the accepted TR5 run keys non-null and the gate approves", "hooks/workflow-gate/user-verified-audit.js");
test("outline skipped: the accepted TR5 run keys non-null and the gate approves", AR.skippedGateApproves);
caseEnd();

caseBegin("outline skipped: the Stop TR5 edge is consumed, not re-armed", "hooks/supervisor-guard/audit-arm.js");
test("outline skipped: the Stop TR5 edge is consumed, not re-armed", AR.skippedStopConsumed);
caseEnd();

caseBegin("outline skipped: the accepted WARN run passes the pre-merge backstop", "hooks/workflow-gate/supervisor-check.js");
test("outline skipped: the accepted WARN run passes the pre-merge backstop", AR.skippedBackstopPasses);
caseEnd();

caseBegin("unchanged content: the Stop TR5 edge of an accepted run is consumed", "hooks/supervisor-guard/audit-arm.js");
test("unchanged content: the Stop TR5 edge of an accepted run is consumed", AR.unchangedStopConsumed);
caseEnd();

caseBegin("CRLF-only rewrite of a plan: the gate approves the accepted run", "hooks/workflow-gate/user-verified-audit.js");
test("CRLF-only rewrite of a plan: the gate approves the accepted run", AR.crlfGateApproves);
caseEnd();

caseBegin("CRLF-only rewrite of a plan: the Stop TR5 edge is consumed", "hooks/supervisor-guard/audit-arm.js");
test("CRLF-only rewrite of a plan: the Stop TR5 edge is consumed", AR.crlfStopConsumed);
caseEnd();

caseBegin("regression: unchanged content passes the pre-merge backstop", "hooks/workflow-gate/supervisor-check.js");
test("regression: unchanged content passes the pre-merge backstop", AR.unchangedBackstopPasses);
caseEnd();

caseBegin("CRLF-only rewrite of a plan: the pre-merge backstop passes", "hooks/workflow-gate/supervisor-check.js");
test("CRLF-only rewrite of a plan: the pre-merge backstop passes", AR.crlfBackstopPasses);
caseEnd();

caseBegin("TR4 and TR5 alike: a CRLF-only rewrite consumes the TR4 edge too", "hooks/supervisor-guard/audit-arm.js");
test("TR4 and TR5 alike: a CRLF-only rewrite consumes the TR4 edge too", AR.crlfTr4Consumed);
caseEnd();

caseBegin("a difference off the list re-arms at the gate", "hooks/workflow-gate/user-verified-audit.js");
test("a difference off the list re-arms at the gate", AR.offListGateRearms);
caseEnd();

caseBegin("a difference off the list re-arms the Stop TR5 and TR4 edges", "hooks/supervisor-guard/audit-arm.js");
test("a difference off the list re-arms the Stop TR5 and TR4 edges", AR.offListStopRearms);
caseEnd();

caseBegin("an unreadable plan artifact holds the gate without arming", "hooks/workflow-gate/user-verified-audit.js");
test("an unreadable plan artifact holds the gate without arming", AR.unreadableHolds);
caseEnd();

caseBegin("regression: an unaccepted Stage 1 BLOCK on unchanged inputs holds", "hooks/workflow-gate/user-verified-audit.js");
test("regression: an unaccepted Stage 1 BLOCK on unchanged inputs holds", AR.unacceptedBlockHolds);
caseEnd();

caseBegin("regression: a Stage 2 null code side never approves an unaccepted WARN", "hooks/workflow-gate/user-verified-audit.js");
test("regression: a Stage 2 null code side never approves an unaccepted WARN", AR.nullCodeNeverApproves);
caseEnd();

caseBegin("regression: TR6 with every sub-check settled is consumed", "hooks/supervisor-guard/audit-arm.js");
test("regression: TR6 with every sub-check settled is consumed", AR.tr6SettledConsumed);
caseEnd();

caseBegin("regression: TR6 with a moved code side arms", "hooks/supervisor-guard/audit-arm.js");
test("regression: TR6 with a moved code side arms", AR.tr6MovedArms);
caseEnd();
