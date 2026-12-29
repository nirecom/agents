"use strict";
// What the commit gate, the write_code completion and select do with a changed or unreadable scope.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const { HEX16, T1, IMPL_ONLY, detailPath, stepOf, completeReviewTests, fresh, gate, reopen, runCli } = require("./fixture");

// #2929 Step 13: a stale scope records review_delta_due instead of reopening review_tests.
const assertNotReopened = (fx, label) => {
  const res = reopen(fx);
  assert.notStrictEqual(res.kind, "review-tests-reopened", `${label}: ${JSON.stringify(res)}`);
  assert.strictEqual(stepOf(fx.sid, "review_tests").status, "complete", `${label}: review_tests stays complete`);
};

const selectDetailUnreadable = ({ test, fixture }) => {
  test("C1: a complete detail step with no plan makes the CLI fail closed (exit 4, no SCOPE)", () => {
    const fx = fixture(T1, { detail: "complete" });
    const res = runCli(fx);
    assert.strictEqual(res.status, 4, res.stderr);
    assert.ok(/review-scope manifest failed: detail-unreadable/.test(res.stderr), res.stderr);
    assert.ok(!/^SCOPE=/m.test(res.stdout), res.stdout);
  });
  test("C2: write_code reopen with an unreadable plan reports write-code-unavailable and reopens review_tests", () => {
    const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
    completeReviewTests(fx, fx.record());
    fs.rmSync(detailPath(fx.sid), { force: true });
    assert.deepStrictEqual(reopen(fx), { kind: "review-tests-reopened", detail: "write-code-unavailable" });
    assert.strictEqual(stepOf(fx.sid, "review_tests").status, "pending");
  });
  test("C3: 0 staged tests with a complete detail is no-record with a non-null fingerprint and no marker (#2929)", () => {
    const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const res = runCli(fx);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.ok(/^REASON=no-record$/m.test(res.stdout), res.stdout);
    const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${fx.sid}.control`, "test-review-unreviewed.txt");
    assert.strictEqual(fs.existsSync(marker), false, "no unreviewed marker");
    assert.match(String(fx.current().fingerprint), HEX16);
  });
};

const zeroTestsDetailChanged = ({ test, fixture }) => {
  test("(1) 0 tests, only the detail changed: stale, commit gate blocks, review_tests is not reopened", () => {
    const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const rec = fx.record();
    completeReviewTests(fx, rec);
    fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
    assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
    assertNotReopened(fx, "detail-only");
  });
};

const zeroTestsDetailNone = ({ test, fixture }) => {
  test("(2) 0 tests, detail none: fresh, no reopen, the commit gate passes", () => {
    const fx = fixture(IMPL_ONLY);
    const rec = fx.record();
    completeReviewTests(fx, rec);
    fx.change("hooks/impl.js", "2;\n");
    assert.strictEqual(fresh(fx, rec).fresh, true);
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" });
    assert.deepStrictEqual(reopen(fx), {});
    assert.strictEqual(stepOf(fx.sid, "review_tests").status, "complete");
  });
};

const zeroTestsDetailUnchanged = ({ test, fixture }) => {
  test("(3) 0 tests, detail complete and unchanged: fresh, no reopen, the commit gate passes", () => {
    const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const rec = fx.record();
    completeReviewTests(fx, rec);
    fx.change("hooks/impl.js", "2;\n");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: true, reason: "match" });
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" });
    assert.deepStrictEqual(reopen(fx), {});
  });
};

const testChangeBlocksGate = ({ test, fixture }) => {
  test("a staged test change after a passing review blocks the commit gate with stale-fingerprint", () => {
    const fx = fixture(T1);
    const rec = fx.record();
    completeReviewTests(fx, rec);
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "control: the unchanged scope passes");
    fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
    assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
  });
};

const testChangeReopens = ({ test, fixture }) => {
  test("a staged test change after a passing review leaves review_tests complete (review_delta_due, #2929)", () => {
    const fx = fixture(T1);
    completeReviewTests(fx, fx.record());
    fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
    assertNotReopened(fx, "test-change");
  });
};

const recordedTestDeletion = ({ test, fixture }) => {
  test("C1: staging the deletion of a recorded test (detail complete) is stale and blocks the gate; no reopen (#2929)", () => {
    const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
    fx.git("commit", "-q", "-m", "base");
    fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho reviewed\n");
    const rec = fx.record();
    assert.deepStrictEqual(Object.keys(rec.files), ["tests/a.sh"], "fixture: the reviewed test is recorded");
    completeReviewTests(fx, rec);
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "control: the recorded scope passes");
    fx.git("rm", "-q", "-f", "--", "tests/a.sh");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
    assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "stale-fingerprint" });
    assertNotReopened(fx, "deletion");
  });
};

module.exports = { selectDetailUnreadable, zeroTestsDetailChanged, zeroTestsDetailNone, zeroTestsDetailUnchanged, testChangeBlocksGate, testChangeReopens, recordedTestDeletion };
