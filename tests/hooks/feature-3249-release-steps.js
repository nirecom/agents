#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-state/record-step-verdict/release-steps.js
// Tags: TL2, release-phase, final-report, push-branch, merge-to-main, record-step-verdict, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
// checkReleaseCompletion(sid, step, status, gate, opts, resolveTrusted): null for anything that is not a
// declared release completion; pre_final_report_gate and final_report are refused by declaration (#3382:
// only the closing CLI sets them, feature-3382-close-marks.js); a declared push/merge with no repository
// to read evidence from is refused fail-closed, and the advance gate reads only resolveTrusted.
// The forge/git evidence branches are tests/bin/feature-2527-release-phase/mark-step-evidence.sh's.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const F = require("./feature-2852-reset-allowance/fixture");
const R = F.mod("hooks/workflow-state/record-step-verdict/release-steps.js");
const check = R.checkReleaseCompletion;
const noTrusted = () => { throw new Error("resolveTrusted must not be called here"); };
let n = 0;
const sid = (tag) => `f3249-rs-${tag}-${++n}`;
const assertRefused = (r, step, detailRe, skillRe, label) => {
  assert.ok(r && r.ok === false, `${label}: refused: ${JSON.stringify(r)}`);
  assert.strictEqual(r.code, 2, `${label}: code`);
  assert.strictEqual(r.kind, "no-release-evidence", `${label}: kind`);
  assert.match(r.detail, detailRe, `${label}: detail`);
  assert.match(r.message, new RegExp(`^record-step-verdict: ${step} NOT recorded`), `${label}: message head`);
  assert.match(r.message, skillRe, `${label}: names the step's skill`);
};

caseBegin("not-a-release-completion-is-null", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("a non-complete status, a non-release step, or a non-declaring gate answers null without reading anything", () => {
  const s = sid("null");
  const ROWS = [
    ["push_branch pending", "push_branch", "pending", "sentinel"],
    ["merge_to_main skipped", "merge_to_main", "skipped", "mark"],
    ["run_tests complete", "run_tests", "complete", "sentinel"],
    ["push_branch via an observed gate", "push_branch", "complete", "observed"],
    ["merge_to_main with no gate", "merge_to_main", "complete", undefined],
    ["final_report pending", "final_report", "pending", "sentinel"],
    ["final_report via an observed gate", "final_report", "complete", "observed"],
    ["pre_final_report_gate pending", "pre_final_report_gate", "pending", "mark"],
    ["pre_final_report_gate via an observed gate", "pre_final_report_gate", "complete", "observed"],
  ];
  for (const [label, step, status, gate] of ROWS) {
    assert.strictEqual(check(s, step, status, gate, { repoDir: null }, noTrusted), null, label);
  }
  assert.deepStrictEqual(R.RELEASE_STEPS, ["push_branch", "merge_to_main"]);
});
caseEnd();

caseBegin("closing-marks-refused-by-declaration","hooks/workflow-state/record-step-verdict/release-steps.js");
test("both closing marks are refused on every declaring gate, whether or not the delivery is settled", () => {
  const open = sid("open");
  F.seed(open, F.completeRange("workflow_init", "merge_to_main"));
  const done = sid("done");
  F.seed(done, F.completeRange("workflow_init", "pre_final_report_gate"));
  const reset = sid("reset");
  F.seed(reset, [...F.completeRange("workflow_init", "final_report"), F.st("merge_to_main", "pending")]);
  for (const [name, s] of Object.entries({ open, done, reset })) {
    for (const step of ["pre_final_report_gate", "final_report"]) {
      for (const gate of ["sentinel", "advance", "mark"]) {
        assertRefused(check(s, step, "complete", gate, {}, noTrusted), step, /./, /\/session-close/, `${name}/${step}/${gate}`);
      }
    }
  }
});
caseEnd();

caseBegin("final-report-no-state-fails-closed", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("final_report of a session with no state file is refused, never accepted", () => {
  const r = check(sid("nostate"), "final_report", "complete", "sentinel", {}, noTrusted);
  assert.ok(r && r.ok === false, `no state: refused: ${JSON.stringify(r)}`);
  assert.strictEqual(r.kind, "no-release-evidence", JSON.stringify(r));
});
caseEnd();

caseBegin("no-repository-refuses-release", "hooks/workflow-state/record-step-verdict/release-steps.js");
test("push_branch / merge_to_main with no repository are refused; advance reads resolveTrusted, never opts.repoDir", () => {
  const s = sid("norepo");
  F.seed(s, F.completeRange("workflow_init", "push_branch"));
  const NO_REPO = /^no repository to read the evidence from$/;
  const ROWS = [
    ["push_branch sentinel, opts empty", "push_branch", "sentinel", {}, /\/commit-push/],
    ["push_branch mark, opts null", "push_branch", "mark", null, /\/commit-push/],
    ["merge_to_main sentinel, repoDir empty", "merge_to_main", "sentinel", { repoDir: "" }, /\/merge-to-main/],
  ];
  for (const [label, step, gate, opts, skillRe] of ROWS) {
    assertRefused(check(s, step, "complete", gate, opts, noTrusted), step, NO_REPO, skillRe, label);
  }
  for (const step of ["push_branch", "merge_to_main"]) {
    let calls = 0;
    const trusted = () => { calls += 1; return null; };
    const r = check(s, step, "complete", "advance", { repoDir: process.cwd() }, trusted);
    assertRefused(r, step, NO_REPO, /NOT recorded/, `${step} advance: opts.repoDir is ignored`);
    assert.strictEqual(calls, 1, `${step} advance: resolveTrusted is read once`);
  }
});
caseEnd();
