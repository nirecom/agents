"use strict";
// The exit 3 cases, and the #3373 hints, of tests/bin/feature-3275-codex-review-loop-actions.js. Holds no case markers.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");

// The reviews whose fallback the brief hands out in file groups; the other stages launch their reviewer themselves.
const GROUPED = ["review-tests", "review-code-security"];
const REVIEWER = {
  "make-outline-plan": "outline-reviewer",
  "make-detail-plan": "detail-reviewer",
  "review-plan-security": "plan-security-reviewer",
};

function launchesReviewer({ ROOT, NEUTRAL, STAGES, next, runLines }) {
  const reviewerModel = () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "resolve-role-model"), "--role", "reviewer"], {
      cwd: NEUTRAL, encoding: "utf8", timeout: 30000,
    });
    return ((r.stdout || "").match(/^model=(\S+)/m) || [])[1];
  };
  test("exit 3: every stage gives its --fallback-brief run as a RUN= line and does not halt", () => {
    for (const stage of Object.keys(STAGES)) {
      const out = next(stage, 3).out;
      assert.doesNotMatch(out, /^ACTION=(blocked|abort|done)$/m, `${stage}: ${out}`);
      const brief = runLines(out).filter((l) => l.includes(`skills/${stage}/scripts/`));
      assert.ok(brief.some((l) => /--fallback-brief|run-fallback-review\.sh/.test(l)), `${stage} RUN= fallback: ${out}`);
    }
  });
  test("exit 3: a plan stage launches its REVIEWER_AGENT with the reviewer model", () => {
    const model = reviewerModel();
    for (const [stage, reviewer] of Object.entries(REVIEWER)) {
      const out = next(stage, 3).out;
      assert.ok(out.includes(reviewer), `${stage} exit 3 names ${reviewer}: ${out}`);
      const viaResolver = out.includes("resolve-role-model") && /--role reviewer([^-a-z]|$)/m.test(out);
      const viaValue = Boolean(model) && new RegExp(`model[=:] ?\`?${model}([^-a-z0-9]|$)`, "m").test(out);
      assert.ok(viaResolver || viaValue, `${stage} exit 3 passes the reviewer model: ${out}`);
    }
  });
}

function briefFailure({ STAGES, next, field }) {
  for (const stage of Object.keys(STAGES)) {
    test(`exit 3: ${stage} covers a non-zero exit of the brief step`, () => {
      const hint = field(next(stage, 3).out, "NEXT_HINT");
      const near = /(brief|RUN line|step 1)[^\n]{0,160}non-?zero(?!-size)|non-?zero(?!-size)[^\n]{0,160}(brief|RUN line|step 1)/i;
      assert.match(hint, near);
    });
    test(`exit 3: ${stage} treats exit 1 of the brief run as a refusal, not a round`, () => {
      const refusal = (field(next(stage, 3).out, "NEXT_HINT").match(/exit 1 of the brief run[^;]*/) || [""])[0];
      for (const want of [/refusal/i, /HALT/, /no reviewer/i, /no sentinel/i]) assert.match(refusal, want);
    });
  }
}

function groupedFallback({ STAGES, next, field }) {
  const hintOf = (stage, exit) => field(next(stage, exit).out, "NEXT_HINT");
  for (const stage of GROUPED) {
    test(`exit 3: ${stage} follows the NEXT: lines of the brief`, () => {
      assert.match(hintOf(stage, 3), /NEXT:/);
    });
    test(`exit 3: ${stage} neither halts on one group's INPUT_ERROR nor maps a status: line to --prestaged-exec`, () => {
      const hint = hintOf(stage, 3);
      assert.doesNotMatch(hint, /INPUT_ERROR/);
      assert.doesNotMatch(hint, /status:/);
      assert.doesNotMatch(hint, /--prestaged-exec <COMPLETE\|PARTIAL\|ABSENT>/);
    });
    test(`exit 1: ${stage} is rerun as it is when files are unreviewed and no concern is open`, () => {
      assert.match(hintOf(stage, 1), /unreviewed/i);
    });
  }
  test("exit 0: only review-code-security reads the unreviewed note, and reruns itself for it", () => {
    for (const stage of Object.keys(STAGES)) {
      const hint = hintOf(stage, 0);
      assert.strictEqual(/unreviewed=/.test(hint), stage === "review-code-security", `${stage}: ${hint}`);
    }
    assert.ok(hintOf("review-code-security", 0).includes("/review-code-security"));
  });
  test("exits 0 and 1: a plan stage has no unreviewed file to name", () => {
    for (const stage of Object.keys(REVIEWER)) {
      for (const exit of [0, 1]) assert.doesNotMatch(hintOf(stage, exit), /unreviewed/i, `${stage} exit ${exit}`);
    }
  });
}

module.exports = { launchesReviewer, briefFailure, groupedFallback };
