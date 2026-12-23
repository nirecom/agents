#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/run-tests-baseline-evidence/disposition.js, bin/workflow/run-tests-baseline-evidence
// Tags: TL2, run-tests, baseline, evidence, disposition, auto-accept, table-driven, scope:issue-specific
// #2688 T1 - the record allowlist. Verify via the record CLI whether each class/detail becomes "recorded / auto-accepted /
// re-run requested (exit 8) / pending (exit 1)", plus the multi-row aggregation rule.
// TL3 gap: the end-to-end path from a real /run-tests failure to baseline is substituted by
// tests/bin/feature-2688-branch-rerun.sh on a fixture repo. Duration on a real CI host is out of scope.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "workflow", "run-tests-baseline-evidence");
const DISPOSITION_JS = path.join(ROOT, "bin", "workflow", "lib", "run-tests-baseline-evidence", "disposition.js");

// Fixture isolation: pin the state / plans dirs to temp and unset the session ID.
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-2688-disp-"));
fs.mkdirSync(path.join(TMP, "transcripts"));
fs.mkdirSync(path.join(TMP, "cache"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
process.env.RUN_ALL_CACHE_DIR = path.join(TMP, "cache");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events"));
const { readState } = require(path.join(ROOT, "hooks", "workflow-state"));

let serial = 0;
const sid = (label) => `dp-${label.replace(/[^A-Za-z0-9-]/g, "_")}-${process.pid}-${++serial}`;
const ann = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value,
  provenance: "observed", origin: "run-tests-hook" });

// seed — pending + fail + failing_tests + unrunnable_count.
function seed(id, paths, unrunnable = 0) {
  appendEvents(id, [
    { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" },
    ann("run_outcome", "fail"), ann("failing_tests", paths), ann("unrunnable_count", unrunnable)]);
}

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

function entry(id) {
  const s = readState(id);
  return (s && s.steps && s.steps.run_tests) || {};
}

// record - rows are [path, class, detail], written as the #3088 7-column TSV (new_count 0, empty head,
// base_observation=observed: the base ran to completion, so no row turns approvable and every exit /
// basis below stays as before; attempted=1). seed, then get seq via failing, then record.
const OBSERVED = "\tobserved\t1";
function record(label, rows, unrunnable = 0) {
  const id = sid(label);
  seed(id, rows.map((r) => r[0]), unrunnable);
  return recordTsv(id, rows.map((r) => [...r, "0", "[]", "observed", "1"].join("\t")).join("\n") + "\n");
}

// recordTsv - record an already seeded session with the TSV text as given (no padding).
function recordTsv(id, text) {
  const f = cli(["failing", "--session", id]);
  const m = /^SEQ=(\S+)/m.exec(f.out);
  const file = path.join(TMP, `${id}-${++serial}.tsv`);
  fs.writeFileSync(file, text);
  const r = cli(["record", "--session", id, "--seq", m ? m[1] : "1", "--classification", file]);
  return Object.assign(r, { id });
}

// expect - rc 0 is complete with a basis; anything else stays pending with no completion_basis.
function expectOutcome(r, rc, basis) {
  assert.equal(r.rc, rc, `exit (stderr=${r.err})`);
  const e = entry(r.id);
  if (basis === null) {
    assert.equal(e.status, "pending");
    assert.equal(e.completion_basis ?? null, null);
  } else {
    assert.equal(e.status, "complete");
    assert.equal(e.completion_basis, basis);
    assert.match(r.out, new RegExp(`^RECORDED completion_basis=${basis}$`, "m"));
  }
}

const PRE = "baseline-preexisting";
const AUTO = "baseline-auto-accepted";
// Each allowlist row (normal cases), plus unknown details and boundaries (error cases). [class, detail, exit, basis]
const ROWS = [
  ["preexisting", "base-fail", 0, PRE],
  ["preexisting-inherited", "same-base", 0, PRE],
  ["flaky-timeout-on-branch", "exit-124-then-pass", 0, AUTO],
  ["undetermined", "ambiguous-exit-137", 0, AUTO],
  ["undetermined", "ambiguous-exit-143", 0, AUTO],
  ["undetermined", "skip-at-base", 0, AUTO],
  ["undetermined", "unsupported-at-base", 0, AUTO],
  ["undetermined", "base-launcher-predates-result-conversion", 0, AUTO],
  ["undetermined", "timeout-at-base", 0, AUTO],
  ["undetermined", "root-decoy-hit-at-base", 0, AUTO],
  ["undetermined", "root-decoy-hit-on-branch", 0, AUTO],
  ["undetermined", "home-claude-ref", 0, AUTO],
  ["undetermined", "budget-exhausted", 8, null],
  ["undetermined", "worktree-create-failed", 8, null],
  ["undetermined", "exec-setup-failed", 8, null],
  ["undetermined", "state-RUNNING-at-base", 8, null],
  ["broken", "base-pass", 1, null],
  ["passes-alone-on-branch", "exit-1-then-pass", 1, null],
  ["undetermined", "missing-at-base", 1, null],
  ["undetermined", "no-such-cause-2688", 1, null],
  ["undetermined", "state-RUNNING", 1, null],
  // #3015: the raw ledger value keeps its N; the reader must strip it back to timeout-at-base.
  ["undetermined", "timeout-at-base-after-300s", 1, null],
  // #3015 fix round: a rerun detail with a rename suffix (rtb_cls_append_via) still means the
  // classification did not finish, so the suffix is stripped for the rerun check only. An auto
  // detail keeps its exact match, so the same suffix leaves it pending (fail-closed). The bare
  // budget-exhausted / timeout-at-base rows above are the regression controls.
  ["undetermined", "budget-exhausted-via-rename:tests/bin/old.sh", 8, null],
  ["undetermined", "worktree-create-failed-via-rename:tests/bin/old.sh", 8, null],
  ["undetermined", "exec-setup-failed-via-rename:tests/bin/old.sh", 8, null],
  ["undetermined", "state-foo_bar-at-base-via-rename:tests/bin/old.sh", 8, null],
  ["undetermined", "timeout-at-base-via-rename:tests/bin/old.sh", 1, null],
  ["undetermined", "budget-exhausted-via-rename:", 8, null],
  ["undetermined", "budget-exhaustedX", 1, null],
  // #3047: a completed measurement above the stage maximum settles as auto; the rename suffix keeps
  // an auto detail pending (exact match), and a near-miss spelling stays pending.
  ["undetermined", "exceeds-budget", 0, AUTO],
  ["undetermined", "exceeds-budget-via-rename:tests/bin/old.sh", 1, null],
  ["undetermined", "exceeds-budgetX", 1, null],
  // #3055: a branch decoy hit against a base failure of an unchanged test is auto; the rename suffix
  // and a near-miss spelling stay pending (exact match).
  ["undetermined", "root-decoy-hit-on-branch-via-rename:tests/bin/old.sh", 1, null],
  ["undetermined", "root-decoy-hit-on-branchX", 1, null],
  // #3093 S6 (was #2956 table 1 auto): test-file-changed blocks whatever its scope, and a 7-column
  // no-case-records row reads as scope undeterminable, so it blocks too (rename suffix stripped).
  ["file-verdict-preexisting", "test-file-changed", 1, null],
  ["file-verdict-preexisting", "no-case-records", 1, null],
  ["file-verdict-preexisting", "test-file-changed-via-rename:tests/bin/old-t.sh", 1, null],
  ["file-verdict-preexisting", "no-case-records-via-rename:tests/bin/old-t.sh", 1, null],
  ["file-verdict-preexisting", "fails-at-base-exit-1", 1, null],
  ["file-verdict-preexisting", "test-file-changedx", 1, null],
  ["new-case-failure-on-branch", "case-records-missing-on-branch", 1, null],
  ["new-case-failure-on-branch", "case-records-missing-at-base", 1, null],
  ["new-case-failure-on-branch", "fails-at-base-exit-1-new-lines", 1, null],
];
// ambiguous-exit-137 / -143 must match exactly. Similar values stay pending.
const AMBIGUOUS_BOUNDARY = ["ambiguous-exit-1", "ambiguous-exit-13", "ambiguous-exit-1370", "ambiguous-exit-137x"];

caseBegin("disposition-module-present", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("disposition-module-present", () => {
  assert.ok(fs.existsSync(DISPOSITION_JS), "disposition.js is not implemented yet");
});
caseEnd();

caseBegin("allow-list-row-dispositions", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("allow-list-row-dispositions", async (t) => {
  for (const [cls, detail, rc, basis] of ROWS) {
    await t.test(`${cls}/${detail}`, () => {
      expectOutcome(record(detail, [["tests/bin/t.sh", cls, detail]]), rc, basis);
    });
  }
});
caseEnd();

caseBegin("ambiguous-exit-exact-match-only", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("ambiguous-exit-exact-match-only", async (t) => {
  for (const detail of AMBIGUOUS_BOUNDARY) {
    await t.test(detail, () => {
      expectOutcome(record(detail, [["tests/bin/t.sh", "undetermined", detail]]), 1, null);
    });
  }
});
caseEnd();

caseBegin("aggregate-pending-beats-rerun", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("aggregate-pending-beats-rerun", () => {
  expectOutcome(record("agg1", [["tests/bin/a1.sh", "broken", "base-pass"],
    ["tests/bin/a2.sh", "undetermined", "budget-exhausted"]]), 1, null);
});
caseEnd();

caseBegin("aggregate-rerun-beats-auto-accept", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("aggregate-rerun-beats-auto-accept", () => {
  expectOutcome(record("agg2", [["tests/bin/b1.sh", "undetermined", "skip-at-base"],
    ["tests/bin/b2.sh", "undetermined", "worktree-create-failed"]]), 8, null);
});
caseEnd();

caseBegin("aggregate-basis-from-any-auto-accept", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("aggregate-basis-from-any-auto-accept", () => {
  expectOutcome(record("agg3", [["tests/bin/c1.sh", "preexisting", "base-fail"],
    ["tests/bin/c2.sh", "undetermined", "timeout-at-base"]]), 0, AUTO);
  expectOutcome(record("agg4", [["tests/bin/d1.sh", "preexisting", "base-fail"],
    ["tests/bin/d2.sh", "preexisting-inherited", "same-base"]]), 0, PRE);
});
caseEnd();

caseBegin("aggregate-new-case-failure-beats-file-verdict", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("aggregate-new-case-failure-beats-file-verdict", () => {
  expectOutcome(record("agg5", [["tests/bin/g1.sh", "file-verdict-preexisting", "no-case-records"],
    ["tests/bin/g2.sh", "new-case-failure-on-branch", "case-records-missing-on-branch"]]), 1, null);
  expectOutcome(record("agg6", [["tests/bin/h1.sh", "preexisting", "base-fail"],
    ["tests/bin/h2.sh", "file-verdict-preexisting", "test-file-changed"]]), 1, null);
});
caseEnd();

// #3015 fix round: the module-level aggregate counts a renamed rerun row as a rerun request.
caseBegin("aggregate-rerun-via-rename", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("aggregate-rerun-via-rename", () => {
  const { aggregate } = require(DISPOSITION_JS);
  const got = aggregate([{ class: "undetermined", detail: "budget-exhausted-via-rename:tests/bin/old.sh" }]);
  assert.equal(got.verdict, "rerun");
  assert.equal(got.count, 1);
  assert.equal(got.basis, null);
});
caseEnd();

// #2956 S8 / #3072: the classification file has 6 columns; the 3-column form is a usage error.
caseBegin("three-column-classification-is-usage-error", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("three-column-classification-is-usage-error", () => {
  const id = sid("three-col");
  seed(id, ["tests/bin/t.sh"]);
  const r = recordTsv(id, "tests/bin/t.sh\tpreexisting\tbase-fail\n");
  assert.equal(r.rc, 2, `stderr=${r.err}`);
  assert.equal(entry(id).status, "pending");
  expectOutcome(recordTsv(id, `tests/bin/t.sh\tpreexisting\tbase-fail\t0\t[]${OBSERVED}\n`), 0, PRE);
});
caseEnd();

// #2956 S9: a row with new lines is kept in baseline_new_lines_seen; a new run (the hook's own
// RUN_TOMBSTONES) and a later green record leave it in place, so the PR can still disclose it.
caseBegin("new-lines-seen-written-and-kept-across-runs", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("new-lines-seen-written-and-kept-across-runs", () => {
  const { markStep } = require(path.join(ROOT, "hooks", "workflow-state"));
  const { RUN_TOMBSTONES } = require(path.join(ROOT, "hooks", "workflow-run-tests", "record-run.js"));
  const id = sid("nls");
  const p = "tests/bin/n1.sh";
  seed(id, [p, "tests/bin/n2.sh"]);
  const r1 = recordTsv(id, `${p}\tnew-case-failure-on-branch\tfails-at-base-exit-1-new-lines\t2\t["line L1","line L2"]${OBSERVED}\n`
    + `tests/bin/n2.sh\tpreexisting\tbase-fail\t0\t[]${OBSERVED}\n`);
  expectOutcome(r1, 1, null);
  const want = (e, label) => {
    const seen = e.baseline_new_lines_seen || {};
    assert.ok(seen[p], `${label}: ${p} missing in ${JSON.stringify(seen)}`);
    assert.equal(seen[p].count, 2, label);
    assert.equal(seen[p].class, "new-case-failure-on-branch", label);
    assert.match(JSON.stringify(seen[p].head), /line L1/, label);
    assert.equal(seen["tests/bin/n2.sh"], undefined, `${label}: a row with no new lines is not kept`);
  };
  want(entry(id), "written");
  markStep(id, "run_tests", "pending", Object.assign({ run_outcome: "fail", failing_tests: [p],
    unrunnable_count: 0 }, RUN_TOMBSTONES));
  assert.equal(entry(id).baseline_classification ?? null, null, "control: the next run cleared the classification");
  want(entry(id), "after the next run");
  expectOutcome(recordTsv(id, `${p}\tpreexisting\tbase-fail\t0\t[]${OBSERVED}\n`), 0, PRE);
  want(entry(id), "after the fixed run completes");
});
caseEnd();

caseBegin("auto-accept-keeps-the-unrunnable-gate", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("auto-accept-keeps-the-unrunnable-gate", () => {
  expectOutcome(record("unr", [["tests/bin/e1.sh", "undetermined", "skip-at-base"]], 2), 1, null);
});
caseEnd();

caseBegin("listless-hint-asks-for-a-rerun", "bin/workflow/run-tests-baseline-evidence");
test("listless-hint-asks-for-a-rerun", () => {
  const id = sid("listless");
  seed(id, []);
  const r = cli(["failing", "--session", id]);
  assert.equal(r.rc, 3);
  assert.match(r.err, /\/run-tests/);
  assert.doesNotMatch(r.err, /BASELINE_ACCEPTED|baseline-accept/);
});
caseEnd();

caseBegin("accept-subcommand-removed", "bin/workflow/run-tests-baseline-evidence");
test("accept-subcommand-removed", () => {
  const id = sid("acc");
  seed(id, ["tests/bin/f1.sh"]);
  const r = cli(["accept", "--session", id]);
  assert.equal(r.rc, 2, `accept must be an unknown subcommand (usage), stderr=${r.err}`);
  assert.doesNotMatch(r.out, /RECORDED/);
  const help = cli(["--help"]);
  assert.doesNotMatch(help.out + help.err, /\baccept\b/, "usage text must not list accept");
  assert.equal(entry(id).status, "pending");
});
caseEnd();

// recordNine - rows are [path, class, detail, base_observation, scope], written as the #3093 9-column TSV.
const DIG = "b".repeat(64);
function recordNine(label, rows) {
  const id = sid(label);
  seed(id, rows.map((r) => r[0]));
  return recordTsv(id, rows.map(([p, c, d, obs, scope]) => [p, c, d, "0", "[]", obs, "1", scope, DIG].join("\t")).join("\n") + "\n");
}

// #3093 S6: an unverifiable row (no-case-records, or a pending undetermined row the base never
// completed) is auto only when its scope is outside; test-file-changed always blocks; the auto,
// rerun and proof rows and the rename / compare-failed / observed exclusions do not move.
// [class, detail, base_observation, scope, exit, basis]
const FV = "file-verdict-preexisting";
const SCOPE_ROWS = [
  [FV, "no-case-records", "observed", "outside", 0, AUTO],
  [FV, "no-case-records-via-rename:tests/bin/old-t.sh", "observed", "outside", 0, AUTO],
  [FV, "no-case-records", "observed", "inside", 1, null],
  [FV, "no-case-records", "observed", "undeterminable", 1, null],
  [FV, "no-case-records", "observed", "maybe", 1, null],
  [FV, "test-file-changed", "observed", "outside", 1, null],
  ["undetermined", "unrunnable-at-base", "not-observed", "outside", 0, AUTO],
  ["undetermined", "ambiguous-exit-124", "not-observed", "outside", 0, AUTO],
  ["undetermined", "unrunnable-at-base", "not-observed", "inside", 1, null],
  ["undetermined", "unrunnable-at-base", "not-observed", "undeterminable", 1, null],
  ["undetermined", "unrunnable-at-base-via-rename:tests/bin/old.sh", "not-observed", "outside", 1, null],
  ["undetermined", "compare-failed", "not-observed", "outside", 1, null],
  ["undetermined", "missing-at-base", "observed", "outside", 1, null],
  // User decision 2026-12-21: only an inside exceeds-budget row blocks; outside / undeterminable stay auto.
  ["undetermined", "exceeds-budget", "observed", "inside", 1, null],
  ["undetermined", "exceeds-budget", "observed", "outside", 0, AUTO],
  ["undetermined", "exceeds-budget", "observed", "undeterminable", 0, AUTO],
  ["undetermined", "timeout-at-base", "observed", "undeterminable", 0, AUTO],
  ["undetermined", "budget-exhausted", "not-observed", "outside", 8, null],
  ["preexisting", "base-fail", "observed", "inside", 0, PRE],
];

caseBegin("scope-routes-unverifiable-rows", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("scope-routes-unverifiable-rows", async (t) => {
  for (const [cls, detail, obs, scope, rc, basis] of SCOPE_ROWS) {
    await t.test(`${cls}/${detail}/${obs}/${scope}`, () => {
      expectOutcome(recordNine(detail, [["tests/bin/t.sh", cls, detail, obs, scope]]), rc, basis);
    });
  }
});
caseEnd();

// #3093: the commit gate re-computes a row only when isDiffBound. An outside exceeds-budget auto row is
// bound, since a later edit that puts it inside would block it; an outside timeout-at-base row stays auto either way.
// [detail, base_observation, scope, disposition, isDiffBound]
const BOUND_ROWS = [
  ["exceeds-budget", "observed", "outside", "auto", true],
  ["exceeds-budget", "observed", "inside", "pending", true],
  ["exceeds-budget", "observed", "undeterminable", "auto", false],
  ["timeout-at-base", "observed", "outside", "auto", false],
  ["unrunnable-at-base", "not-observed", "outside", "auto", true],
  // A re-run row is a block row whatever its scope (it can keep failing the same way), so the gate binds it.
  ["budget-exhausted", "not-observed", "outside", "rerun", true],
  ["worktree-create-failed", "not-observed", "inside", "rerun", true],
  ["exec-setup-failed", "not-observed", "undeterminable", "rerun", true],
  ["state-RUNNING-at-base", "not-observed", "inside", "rerun", true],
  ["budget-exhausted-via-rename:tests/bin/old.sh", "not-observed", "inside", "rerun", true],
];

// isBlockRow: a re-run row is one; an auto row and a pending non-block row are not. [class, detail, obs, scope, block]
const BLOCK_ROWS = [
  ["undetermined", "budget-exhausted", "not-observed", "inside", true],
  ["undetermined", "worktree-create-failed", "not-observed", "outside", true],
  ["undetermined", "exec-setup-failed", "not-observed", "undeterminable", true],
  ["undetermined", "state-foo_bar-at-base", "not-observed", "inside", true],
  ["undetermined", "unrunnable-at-base", "not-observed", "inside", true],
  ["undetermined", "timeout-at-base", "observed", "inside", false],
  ["undetermined", "state-foo-bar-at-base", "not-observed", "inside", false],
  ["broken", "base-pass", "observed", "inside", false],
  ["preexisting", "base-fail", "observed", "inside", false],
];

caseBegin("rerun-rows-are-block-rows", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("rerun-rows-are-block-rows", async (t) => {
  const { isBlockRow } = require(DISPOSITION_JS);
  for (const [cls, detail, obs, scope, block] of BLOCK_ROWS) {
    await t.test(`${cls}/${detail}/${scope}`, () => {
      assert.equal(isBlockRow({ class: cls, detail, base_observation: obs, scope }), block);
    });
  }
});
caseEnd();

caseBegin("diff-bound-rows-include-outside-exceeds-budget", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("diff-bound-rows-include-outside-exceeds-budget", async (t) => {
  const { dispositionOf, isDiffBound } = require(DISPOSITION_JS);
  for (const [detail, obs, scope, disposition, bound] of BOUND_ROWS) {
    await t.test(`${detail}/${obs}/${scope}`, () => {
      const row = { class: "undetermined", detail, base_observation: obs, scope };
      assert.equal(dispositionOf(row), disposition, "disposition");
      assert.equal(isDiffBound(row), bound, "isDiffBound");
    });
  }
});
caseEnd();

// #3071 security fix, kept under #3093: a state-shaped detail outside RERUN_STATE_RE (a non-word
// middle) never turns auto even when outside; the word form stays a rerun, and near-miss non-state
// shapes are ordinary unverifiable rows. A detail with a newline cannot reach the TSV, so it is not listed.
// [detail, exit under not-observed + outside]
const STATE_SHAPE_CASES = [
  ["state-foo-bar-at-base", 1],
  ["state--at-base", 1],
  ["state- -at-base", 1],
  ["state-x.y-at-base", 1],
  ["state-foo-bar-at-base-via-rename:tests/bin/old.sh", 1],
  ["state-RUNNING-at-base", 8],
  ["state-foo_bar-at-base", 8],
  ["state-9-at-base", 8],
  ["state-x", 0],
  ["x-state-y-at-base", 0],
  ["state-at-base", 0],
  ["state-foo-at-basex", 0],
];

caseBegin("state-shaped-non-word-detail-never-auto", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("state-shaped-non-word-detail-never-auto", async (t) => {
  for (const [detail, rc] of STATE_SHAPE_CASES) {
    await t.test(JSON.stringify(detail), () => {
      const r = recordNine(detail, [["tests/bin/t.sh", "undetermined", detail, "not-observed", "outside"]]);
      expectOutcome(r, rc, rc === 0 ? AUTO : null);
    });
  }
});
caseEnd();
