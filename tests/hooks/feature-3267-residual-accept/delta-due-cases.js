"use strict";
// Part module of tests/hooks/feature-3267-residual-accept.js (#2929 Step 13; markers stay in the entry).
// deltaDueCases(ctx): a write_code completion that leaves the review_tests scope stale or missing records
// review_delta_due and neither reopens review_tests nor appends a step_reentry; unavailable keeps the reopen.
// Assumed: review_delta_due is a review_tests event carrying that name as its kind or its annotation key.

const { test } = require("node:test");
const assert = require("node:assert");

function deltaDueCases(ctx) {
  const { F, newSid } = ctx;
  const io = () => F.mod("hooks/workflow-state/state-io");
  const reentries = (sid) => F.raw(sid).events.filter((e) => e.kind === "step_reentry" && e.step === "review_tests");
  const deltaDue = (sid) => F.raw(sid).events.filter((e) => e.step === "review_tests" &&
    (e.kind === "review_delta_due" || e.key === "review_delta_due"));
  // complete(tag) — review_tests complete, write_code just completed: the write_code completion hook's moment.
  function complete(tag) {
    const sid = newSid(tag);
    F.seed(sid, F.history("run_tests"));
    return sid;
  }

  test("stale or missing freshness records review_delta_due; review_tests stays complete with no reentry", () => {
    for (const reason of ["write-code-stale", "write-code-missing"]) {
      const sid = complete(reason.slice(11));
      const res = io().recordWriteCodeCompletionScope(sid, { ok: false }, () => ({ reopen: true, reason }));
      const rt = F.read(sid).steps.review_tests;
      assert.strictEqual(rt.status, "complete", `${reason}: review_tests is not reopened`);
      assert.ok(!rt.reopen_reason, `${reason}: no reopen_reason`);
      assert.strictEqual(reentries(sid).length, 0, `${reason}: no step_reentry`);
      assert.strictEqual(deltaDue(sid).length, 1, `${reason}: review_delta_due is recorded once`);
      assert.ok(!(res && res.reopened), `${reason}: the result does not report a reopen`);
    }
  });
  test("unavailable freshness keeps the reopen: pending, reopen_reason, a stale-test-review reentry", () => {
    const sid = complete("unavailable");
    io().recordWriteCodeCompletionScope(sid, { ok: false }, () => ({ reopen: true, reason: "write-code-unavailable" }));
    const rt = F.read(sid).steps.review_tests;
    assert.strictEqual(rt.status, "pending", "review_tests is reopened");
    assert.strictEqual(rt.reopen_reason, "write-code-unavailable");
    assert.strictEqual(reentries(sid).length, 1, "one stale-test-review reentry");
    assert.strictEqual(deltaDue(sid).length, 0, "no review_delta_due");
  });
  test("a fresh scope records neither", () => {
    const sid = complete("fresh");
    io().recordWriteCodeCompletionScope(sid, { ok: false }, () => ({ reopen: false }));
    assert.strictEqual(F.read(sid).steps.review_tests.status, "complete");
    assert.deepStrictEqual([reentries(sid).length, deltaDue(sid).length], [0, 0]);
  });
}

module.exports = { deltaDueCases };
