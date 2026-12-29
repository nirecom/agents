"use strict";
// The exit 11 / 12 and round-cap cases of tests/bin/feature-3275-codex-review-loop-actions.js. Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");

function exits11And12({ STAGES, HALT, next, runLines, acceptSentinelHint }) {
  test("exit 11: HALT without fallback, naming both the reset recovery and the rerun recovery", () => {
    for (const stage of Object.keys(STAGES)) {
      const r = next(stage, 11);
      assert.strictEqual(r.rc, 0, `${stage} exit 11: rc ${r.rc} ${r.err}`);
      assert.match(r.out, HALT, `${stage}: ${r.out}`);
      assert.ok(!runLines(r.out).some((l) => /--fallback-brief|run-fallback-review\.sh/.test(l)), `${stage}: ${r.out}`);
      assert.match(r.out, /reset/i, `${stage} exit 11 names the downstream reset: ${r.out}`);
      assert.match(r.out, /re-?run/i, `${stage} exit 11 names the rerun: ${r.out}`);
    }
  });
  test("exit 12: HALT with nothing to run, offering the accept sentinel of the stage's own step", () => {
    const ACCEPT = {
      "review-tests": ["review-tests-warnings", "review_tests"],
      "review-code-security": ["review-residual", "review_security"],
      "review-plan-security": ["review-residual", "detail"],
      "make-outline-plan": ["review-residual", "outline"],
      "make-detail-plan": ["review-residual", "detail"],
    };
    for (const stage of Object.keys(STAGES)) {
      const r = next(stage, 12);
      assert.strictEqual(r.rc, 0, `${stage} exit 12: rc ${r.rc} ${r.err}`);
      assert.match(r.out, HALT, `${stage}: ${r.out}`);
      assert.deepStrictEqual(runLines(r.out), [], `${stage}: ${r.out}`);
      assert.ok(ACCEPT[stage], `${stage}: no expected accept sentinel in this table`);
      assert.ok(r.out.includes(acceptSentinelHint(...ACCEPT[stage])), `${stage}: ${r.out}`);
    }
  });
}

function roundCap({ STAGES, HALT, next, field, runLines, controlDir, acceptSentinelHint }) {
  const checkDir = (stage, body) => controlDir({ [`${STAGES[stage]}-finalize-check.txt`]: body });
  for (const stage of Object.keys(STAGES)) {
    test(`exit 2 with round-cap: ${stage} stops with the dedicated hint`, () => {
      const r = next(stage, 2, checkDir(stage, "round-cap\n"));
      assert.strictEqual(r.rc, 0, r.err);
      assert.strictEqual(field(r.out, "ACTION"), "stop", r.out);
      assert.deepStrictEqual(runLines(r.out), [], r.out);
      const hint = field(r.out, "NEXT_HINT");
      assert.match(hint, /round cap/i);
      assert.match(hint, /no reviewer|nothing (was|is) recorded/i);
      assert.match(hint, /(do not|never)[^.]*re-?run/i);
      assert.match(hint, /(do not|never)[^.]*WORKFLOW_RESET_FROM/i);
      assert.ok(!r.out.includes("not finalized"), r.out);
      assert.ok(!r.out.includes("accept-exit6-residual"), r.out);
      const accept = acceptSentinelHint("review-tests-warnings", "review_tests");
      assert.strictEqual(r.out.includes(accept), stage === "review-tests", r.out);
      assert.strictEqual(r.out.includes("WARNINGS_ACCEPTED"), stage === "review-tests", r.out);
      if (stage !== "make-outline-plan") {
        assert.ok(!r.out.includes("codex-review-loop.escalate"), r.out);
        assert.ok(!r.out.includes("/clarify-intent"), r.out);
      }
    });
  }
  test("round-cap leaves the other finalize-check values and exit 6 alone", () => {
    for (const stage of Object.keys(STAGES)) {
      const failed = next(stage, 2, checkDir(stage, "failed\nFINALIZE-STDERR-3275\n")).out;
      assert.match(failed, HALT, `${stage}: ${failed}`);
      assert.ok(failed.includes("not finalized"), `${stage}: ${failed}`);
      assert.ok(!failed.includes("accept-exit6-residual"), `${stage}: ${failed}`);
      assert.doesNotMatch(next(stage, 2, checkDir(stage, "ok\n")).out, /round cap/i, stage);
      assert.doesNotMatch(next(stage, 6, checkDir(stage, "round-cap\n")).out, /round cap/i, stage);
    }
  });
  for (const stage of ["review-plan-security", "review-code-security"]) {
    test(`round-cap: ${stage} points at the SUMMARY lines, else at its RAW_FILE, and prints a kept summary`, () => {
      const format = STAGES[stage];
      const r = next(stage, 2, controlDir({
        [`${format}-finalize-check.txt`]: "round-cap\n",
        [`${format}-escalation-summary.txt`]: "CAP-SUMMARY-3275 C1\nCAP-SUMMARY-3275 C2\n",
      }));
      const hint = field(r.out, "NEXT_HINT");
      assert.match(hint, /round cap/i);
      assert.match(hint, /SUMMARY lines.*RAW_FILE/);
      assert.ok(hint.includes(`<session-id>-${format}-codex-round-<N>-raw.md`), hint);
      assert.match(r.out, /^SUMMARY: CAP-SUMMARY-3275 C1\nSUMMARY: CAP-SUMMARY-3275 C2$/m);
      assert.doesNotMatch(next(stage, 2, checkDir(stage, "round-cap\n")).out, /^SUMMARY: /m);
    });
  }
  test("round-cap: review-tests returns neither sentinel and no RUN-IN-MAIN line", () => {
    const hint = field(next("review-tests", 2, checkDir("review-tests", "round-cap\n")).out, "NEXT_HINT");
    assert.match(hint, /neither sentinel/i);
    assert.match(hint, /no RUN-IN-MAIN line/i);
  });
}

module.exports = { exits11And12, roundCap };
