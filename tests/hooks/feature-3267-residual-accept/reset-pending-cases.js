"use strict";
// Part module of tests/hooks/feature-3267-residual-accept.js (moved out for the file size limit; the case
// markers stay in the entry). resetPendingCases(ctx) registers the clearBranch 4th-branch tests:
// a reset-cleared pending review_tests whose window review left a residual.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function resetPendingCases(ctx) {
  const { F, TMP, gitInit, newSid, RE, writeRows, row, writePlan, ctl, MARK, AS } = ctx;
  // A pending review_tests after a reset (its reopen_reason cleared), whose window review left a residual.
  function resetPending(tag) {
    const sid = newSid(tag);
    F.seed(sid, F.history("review_tests", ["write_tests", RE("review_tests")]));
    writeRows(sid, "test-review", [row("test-review", 2, 1)]);
    writePlan(sid, "detail"); // detail is complete, so the manifest's detail element needs the plan
    const repo = path.join(TMP, `${sid}-repo`);
    fs.mkdirSync(path.join(repo, "tests"), { recursive: true });
    gitInit(repo);
    fs.writeFileSync(path.join(repo, "tests", "f3267.test.js"), "// fixture test\n");
    spawnSync("git", ["-C", repo, "add", "tests/f3267.test.js"], { encoding: "utf8", timeout: 30000 });
    return { sid, repo };
  }
  test("Test 2: WARNINGS_ACCEPTED on a reset-cleared pending completes review_tests with the manifest; the gate passes", () => {
    const io = F.mod("hooks/workflow-state/state-io");
    const { computeReviewScopeManifest } = F.mod("hooks/workflow-gate/review-tests-evidence.js");
    const { checkReviewTests } = F.mod("hooks/workflow-gate/review-tests-checker.js");
    const { sid, repo } = resetPending("rt");
    const pre = F.read(sid).steps.review_tests;
    assert.strictEqual(pre.status, "pending", "premise: pending");
    assert.ok(!pre.reopen_reason, "premise: no reopen_reason after the reset");
    const manifest = computeReviewScopeManifest(repo, { sessionId: sid });
    assert.ok(manifest.ok && Object.keys(manifest.files).length === 1, "premise: one staged test in the manifest");
    const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", manifest);
    assert.notStrictEqual(outcome, "nothing-to-clear", "the 4th branch applies");
    const entry = F.read(sid).steps.review_tests;
    assert.strictEqual(entry.status, "complete", "review_tests complete");
    assert.ok(!entry.warnings_summary, "no warnings left");
    // The projection hands back a frozen view; compare its entries, not its prototype.
    assert.deepStrictEqual({ ...entry.review_scope_manifest.files }, { ...manifest.files }, "the manifest is restored");
    const origin = F.raw(sid).events.filter((e) => e.step === "review_tests" && e.kind === "step_status").pop().origin;
    assert.strictEqual(origin, "accept-residual-review-tests", "written through buildRecoveryEvents");
    const gate = checkReviewTests("review_tests", entry, { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: repo, sessionId: sid });
    assert.strictEqual(gate.action, "skip", `commit gate: no warnings-pending, manifest fresh (got ${JSON.stringify(gate)})`);
  });
  test("Test 2 via workflow-mark.js: the WARNINGS_ACCEPTED sentinel on a reset-cleared pending completes review_tests; the gate passes", () => {
    const { computeReviewScopeManifest } = F.mod("hooks/workflow-gate/review-tests-evidence.js");
    const { checkReviewTests } = F.mod("hooks/workflow-gate/review-tests-checker.js");
    const { sid, repo } = resetPending("rt-mark");
    assert.strictEqual(F.read(sid).steps.review_tests.status, "pending", "premise: pending");
    const cmd = AS.sentinelLine("WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED", "review_tests", "review-tests-warnings",
      { text: "fixture: residual warnings accepted via the hook" });
    // The hook resolves the repo from the payload's top-level cwd; the seeded state's cwd is a placeholder.
    const r = MARK.runMark(Object.assign(MARK.bashPayload(cmd, { sid, cwd: repo }), { cwd: F.fwd(repo) }), { cwd: repo });
    assert.doesNotMatch(r.stdout + r.stderr, /\[NOT APPLIED\]|nothing to accept/, `applied: ${r.stdout}${r.stderr}`);
    const entry = F.read(sid).steps.review_tests;
    assert.strictEqual(entry.status, "complete", `review_tests complete (${r.stdout}${r.stderr})`);
    assert.ok(!entry.warnings_summary, "no warnings left");
    assert.match(String(entry.warnings_accepted_reason), /residual warnings accepted via the hook/, "the reason text is recorded");
    const manifest = computeReviewScopeManifest(repo, { sessionId: sid });
    assert.deepStrictEqual({ ...entry.review_scope_manifest.files }, { ...manifest.files }, "the hook recorded the repo's manifest");
    const gate = checkReviewTests("review_tests", entry, { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: repo, sessionId: sid });
    assert.strictEqual(gate.action, "skip", `commit gate: no warnings-pending, manifest fresh (got ${JSON.stringify(gate)})`);
  });
  test("without a manifest the 4th branch returns MANIFEST_UNAVAILABLE and writes nothing", () => {
    const io = F.mod("hooks/workflow-state/state-io");
    const { sid } = resetPending("rt-nomf");
    const before = F.raw(sid).events.length;
    const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", null);
    assert.strictEqual(outcome, "manifest-unavailable");
    assert.strictEqual(F.raw(sid).events.length, before, "no event written");
    assert.strictEqual(F.read(sid).steps.review_tests.status, "pending", "still pending");
  });
  // Case 1, realistic: the review row was written in reentry 0, before the reset appended step_reentry.
  test("a reset-cleared pending whose last review row is of the previous reentry is still accepted (reset residual)", () => {
    const io = F.mod("hooks/workflow-state/state-io");
    const { sid } = resetPending("rt-prev");
    // row()'s `at` lies after the seeded created_at (the window's open); only the reentry is behind the step's.
    writeRows(sid, "test-review", [row("test-review", 2, 0)]);
    const outcome = io.clearReviewTestsWarnings(sid, "fixture: residual warnings accepted", { "tests/f3267.test.js": "a".repeat(40) });
    assert.notStrictEqual(outcome, "nothing-to-clear", "the window's last row (reentry 0) left a residual");
    assert.strictEqual(F.read(sid).steps.review_tests.status, "complete", "review_tests complete");
  });
  // Case 2a: the backstop lets "evidence-refused" through (like "nothing-to-clear"), so clearBranch reports its
  // own outcome and the handler keeps its EVIDENCE_REFUSED message; it never becomes GATE_REFUSED.
  // The real evidence is refused too (fallback-raw-unowned, as in feature-2478 T9: rc 3 pinned to the
  // fingerprint, the only fallback raw under an ambient wsid this session does not own), so clearBranch
  // refuses on its own and writes nothing. judge() is stubbed because with {} it never reaches that refusal
  // (an unpinned rc 3 reads stale-evidence).
  test("the sentinel backstop passes a judge verdict of evidence-refused through to clearBranch", () => {
    const io = F.mod("hooks/workflow-state/state-io");
    const EA = F.mod("hooks/workflow-state/reentry/exit-applicability.js");
    const { getPlansArtifactPath } = F.mod("hooks/lib/plans-artifact-registry.js");
    const sid = newSid("rt-evref");
    const wsid = `f3267-evref-wsid-${process.pid}`;
    F.seed(sid, F.history("review_tests", [F.st("review_tests", "in_progress")]));
    fs.writeFileSync(ctl(sid, "test-review-terminal.txt"), `3\n${"e".repeat(40)}\n`);
    fs.writeFileSync(getPlansArtifactPath(wsid, "test-review-fallback-raw"), "<!-- begin-codex-output -->\nAPPROVED\n<!-- end-codex-output -->\n");
    const ambient = path.join(TMP, "evref-cwd");
    fs.mkdirSync(ambient, { recursive: true });
    fs.writeFileSync(path.join(ambient, "WORKTREE_NOTES.md"), `# notes\n\nSession-ID: ${wsid}\n`);
    const before = F.raw(sid).events.length;
    const orig = EA.judge;
    const cwd = process.cwd();
    EA.judge = () => ({ applicable: false, reason: "evidence-refused", formats: [], residual: false });
    const opts = { fingerprint: "e".repeat(40), acceptReason: "step=review_tests kind=review-tests-warnings fixture text" };
    let outcome;
    try {
      process.chdir(ambient);
      outcome = io.clearReviewTestsWarnings(sid, null, { "tests/f3267.test.js": "a".repeat(40) }, opts);
    } finally {
      process.chdir(cwd);
      EA.judge = orig;
    }
    assert.strictEqual(opts.gateError, undefined, `no gate error is reported (outcome ${outcome})`);
    assert.strictEqual(outcome, "evidence-refused", "clearBranch's own refusal is the outcome");
    assert.strictEqual(F.raw(sid).events.length, before, "nothing written");
    assert.strictEqual(F.read(sid).steps.review_tests.status, "in_progress", "still in_progress");
  });
  test("a reset-cleared pending whose window review approved has nothing to clear", () => {
    const io = F.mod("hooks/workflow-state/state-io");
    const { sid } = resetPending("rt-ok");
    writeRows(sid, "test-review", [row("test-review", 0, 1)]);
    const before = F.raw(sid).events.length;
    assert.strictEqual(io.clearReviewTestsWarnings(sid, "fixture", { "tests/x.test.js": "a".repeat(40) }), "nothing-to-clear");
    assert.strictEqual(F.raw(sid).events.length, before, "no event written");
  });
}

module.exports = { resetPendingCases };
