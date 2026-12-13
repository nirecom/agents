#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/run-tests-baseline-evidence/disposition.js, bin/workflow/lib/run-tests-baseline-evidence.js, bin/workflow/lib/run-tests-baseline-evidence/approval.js, bin/workflow/lib/run-tests-baseline-evidence/preconditions.js, bin/workflow/run-tests-baseline-evidence
// Tags: TL2, run-tests, baseline, evidence, disposition, approval, table-driven, scope:issue-specific
// lang-check: ignore -- MSG_UNKNOWN / MSG_LEGACY pin the user-facing Japanese refusal reasons verbatim (#3072).
// #3067 step 1: the approvable boundary (closed list in disposition.js), the shared unrunnable
// precondition, the approval hint `record` prints on exit 1 / 8, and `--head` recording. The
// bin/run-tests-baseline --head hand-off is TL2-covered by feature-2431-run-tests-baseline-cli-head.sh.
// TL3 gap (what this test does NOT catch):
// - The model reading the stderr hint and asking the user (skills/run-tests RNT-9).
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const LIB = path.join(ROOT, "bin", "workflow", "lib", "run-tests-baseline-evidence");
const CLI = path.join(ROOT, "bin", "workflow", "run-tests-baseline-evidence");

// Fixture isolation: pin the state / plans dirs to temp and unset the session ID.
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-3067-appr-"));
fs.mkdirSync(path.join(TMP, "transcripts"));
fs.mkdirSync(path.join(TMP, "cache"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
process.env.RUN_ALL_CACHE_DIR = path.join(TMP, "cache");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events"));
const { readState } = require(path.join(ROOT, "hooks", "workflow-state"));
const disposition = () => require(path.join(LIB, "disposition.js"));
const approval = () => require(path.join(LIB, "approval.js"));
const preconditions = () => require(path.join(LIB, "preconditions.js"));

let serial = 0;
const sid = (label) => `ap-${label.replace(/[^A-Za-z0-9-]/g, "_")}-${process.pid}-${++serial}`;
const ann = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value,
  provenance: "observed", origin: "run-tests-hook" });
const HEAD40 = "0123456789abcdef0123456789abcdef01234567";
const HEAD64 = "0123456789abcdef".repeat(4);
const SENTINEL_NAME = "WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED";

// seed — pending + fail + failing_tests + unrunnable_count (null writes the tombstone).
function seed(id, paths, unrunnable) {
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

// record — rows are [path, class, detail, base_observation?]; extra CLI args (e.g. --head) follow
// --classification. #3072: the TSV carries the 6th column, not-observed unless the row names one.
function record(label, rows, opts = {}) {
  const id = sid(label);
  seed(id, rows.map((r) => r[0]), opts.unrunnable === undefined ? 0 : opts.unrunnable);
  const f = cli(["failing", "--session", id]);
  const m = /^SEQ=(\S+)/m.exec(f.out);
  const before = entry(id);
  const file = path.join(TMP, `${id}.tsv`);
  // #3088: the 7th column is `attempted` (0|1).
  const line = ([p, cls, detail, obs]) => [p, cls, detail, "0", "[]", obs || "not-observed", "1"].join("\t");
  // opts.lines — raw TSV lines as column arrays, written verbatim in place of the rows (shape rejections).
  fs.writeFileSync(file, (opts.lines ? opts.lines.map((c) => c.join("\t")) : rows.map(line)).join("\n") + "\n");
  const r = cli(["record", "--session", id, "--seq", m ? m[1] : "1", "--classification", file,
    ...(opts.args || ["--head", HEAD40])]);
  return Object.assign(r, { id, before });
}

// #3072: a row carries base_observation (default not-observed). missing-at-base is not-run (the base never
// ran); the unknown / near-miss details are observed — their not-observed boundary is feature-3072's.
const row = (cls, detail, obs = "not-observed") => ({ class: cls, detail, base_observation: obs });
// [name, class, detail, approvable, base_observation?]
const APPROVABLE_ROWS = [
  ["rerun-budget", "undetermined", "budget-exhausted", true],
  ["rerun-worktree", "undetermined", "worktree-create-failed", true],
  ["rerun-exec-setup", "undetermined", "exec-setup-failed", true],
  ["rerun-state", "undetermined", "state-RUNNING-at-base", true],
  ["rerun-via-rename", "undetermined", "budget-exhausted-via-rename:tests/bin/old.sh", true],
  ["rerun-state-via-rename", "undetermined", "state-foo_bar-at-base-via-rename:tests/bin/old.sh", true],
  ["unrunnable-at-base", "undetermined", "unrunnable-at-base", true],
  ["ambiguous-124", "undetermined", "ambiguous-exit-124", true],
  ["ambiguous-142", "undetermined", "ambiguous-exit-142", true],
  ["missing-at-base", "undetermined", "missing-at-base", false, "not-run"],
  ["compare-failed", "undetermined", "compare-failed", false],
  ["broken", "broken", "base-pass", false],
  ["new-case-missing-at-base", "new-case-failure-on-branch", "case-records-missing-at-base", false],
  ["new-case-missing-on-branch", "new-case-failure-on-branch", "case-records-missing-on-branch", false],
  ["new-case-new-lines", "new-case-failure-on-branch", "fails-at-base-exit-1-new-lines", false],
  ["passes-alone", "passes-alone-on-branch", "exit-1-then-pass", false],
  ["file-verdict-fails-at-base", "file-verdict-preexisting", "fails-at-base-exit-1", false],
  ["unknown-detail", "undetermined", "no-such-cause-3067", false, "observed"],
  ["unrunnable-via-rename", "undetermined", "unrunnable-at-base-via-rename:x", false],
  ["ambiguous-124-near-miss", "undetermined", "ambiguous-exit-124X", false, "observed"],
  ["ambiguous-142-near-miss", "undetermined", "ambiguous-exit-1420", false, "observed"],
  ["unrunnable-near-miss", "undetermined", "unrunnable-at-baseX", false, "observed"],
  ["approvable-detail-wrong-class", "broken", "unrunnable-at-base", false],
  ["proof", "preexisting", "base-fail", false],
  ["auto-class", "flaky-timeout-on-branch", "exit-124-then-pass", false],
  ["auto-file-verdict", "file-verdict-preexisting", "no-case-records", false],
];

caseBegin("approvable-table", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("approvable-table", () => {
  const { isApprovable } = disposition();
  for (const [name, cls, detail, want, obs] of APPROVABLE_ROWS) {
    assert.equal(isApprovable(row(cls, detail, obs)), want, `${name}: isApprovable(${cls}/${detail})`);
  }
});
caseEnd();

caseBegin("auto-details-are-never-approvable", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("auto-details-are-never-approvable", () => {
  const { isApprovable, AUTO_UNDETERMINED, APPROVABLE_UNDETERMINED, dispositionOf } = disposition();
  const auto = [...AUTO_UNDETERMINED];
  const appr = [...APPROVABLE_UNDETERMINED];
  assert.ok(auto.length >= 10, `AUTO_UNDETERMINED exported (${auto.length})`);
  assert.deepEqual([...appr].sort(), ["ambiguous-exit-124", "ambiguous-exit-142", "unrunnable-at-base"]);
  assert.deepEqual(auto.filter((d) => appr.includes(d)), [], "AUTO_UNDETERMINED and the approvable list are disjoint");
  for (const d of auto) {
    assert.equal(dispositionOf(row("undetermined", d)), "auto", `${d}: control, still auto`);
    assert.equal(isApprovable(row("undetermined", d)), false, `${d}: an auto detail is not approvable`);
  }
});
caseEnd();

// [name, rows, ok, approved details]
const AGGREGATES = [
  ["approvable-plus-missing", [row("undetermined", "unrunnable-at-base"), row("undetermined", "missing-at-base", "not-run")], false, ["unrunnable-at-base"]],
  ["auto-plus-approvable", [row("undetermined", "skip-at-base"), row("undetermined", "ambiguous-exit-124")], true, ["ambiguous-exit-124"]],
  ["proof-plus-rerun", [row("preexisting", "base-fail"), row("undetermined", "budget-exhausted")], true, ["budget-exhausted"]],
  ["all-auto", [row("undetermined", "skip-at-base"), row("undetermined", "timeout-at-base")], false, []],
  ["empty", [], false, []],
];

caseBegin("approvable-aggregate", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("approvable-aggregate", () => {
  const { approvable } = disposition();
  for (const [name, rows, ok, approved] of AGGREGATES) {
    const got = approvable(rows);
    assert.equal(got.ok, ok, `${name}: ok`);
    assert.deepEqual(got.rows.map((e) => e.detail), approved, `${name}: rows are the approvable rows only`);
    if (name === "approvable-plus-missing") {
      assert.deepEqual(got.blocking.map((e) => e.detail), ["missing-at-base"], `${name}: blocking`);
    }
  }
});
caseEnd();

// [name, detail, exit]
const HINTED = [
  ["rerun-hint", "budget-exhausted", 8],
  ["rerun-state-hint", "state-RUNNING-at-base", 8],
  ["unrunnable-at-base-hint", "unrunnable-at-base", 1],
  ["ambiguous-124-hint", "ambiguous-exit-124", 1],
  ["ambiguous-142-hint", "ambiguous-exit-142", 1],
];

function expectPending(r, rc, label) {
  assert.equal(r.rc, rc, `${label}: exit (stderr=${r.err})`);
  const e = entry(r.id);
  assert.equal(e.status, "pending", `${label}: status`);
  assert.equal(e.completion_basis ?? null, null, `${label}: completion_basis`);
}

caseBegin("record-prints-approval-hint", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
test("record-prints-approval-hint", () => {
  const { APPROVAL_SENTINEL_FORM } = approval();
  assert.match(APPROVAL_SENTINEL_FORM, new RegExp(SENTINEL_NAME));
  for (const [name, detail, rc] of HINTED) {
    const r = record(name, [["tests/bin/t.sh", "undetermined", detail]]);
    expectPending(r, rc, name);
    assert.ok(r.err.includes(APPROVAL_SENTINEL_FORM), `${name}: stderr names the sentinel: ${r.err}`);
  }
});
caseEnd();

// #3262: the handler refuses a reason without `step=… kind=…`, so the hint must give the accept reason
// form (the permissions.ask prompt on the standalone echo is the approval), not the retired dialog CLI.
caseBegin("approval-hint-gives-accept-reason-form", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
test("approval-hint-gives-accept-reason-form", () => {
  const { APPROVAL_SENTINEL_FORM } = approval();
  assert.match(APPROVAL_SENTINEL_FORM, /step=run_tests kind=run-tests-baseline-unobserved/, "sentinel form carries step= and kind=");
  assert.doesNotMatch(APPROVAL_SENTINEL_FORM, /answer=<seq>/, "no retired answer=<seq> slot");
  const r = record("hint-accept-reason", [["tests/bin/t.sh", "undetermined", HINTED[0][1]]]);
  assert.doesNotMatch(r.err, /accept-approval-dialog/, `stderr no longer names the dialog CLI: ${r.err}`);
  assert.match(r.err, /step=run_tests kind=run-tests-baseline-unobserved/, `stderr gives the accept reason form: ${r.err}`);
  assert.equal(approval().DIALOG_STEP, undefined, "DIALOG_STEP is removed");
});
caseEnd();

// [name, rows, unrunnable, exit]
const UNHINTED = [
  ["mixed-with-missing", [["tests/bin/a.sh", "undetermined", "unrunnable-at-base"], ["tests/bin/b.sh", "undetermined", "missing-at-base", "not-run"]], 0, 1],
  ["unrunnable-count-1", [["tests/bin/a.sh", "undetermined", "unrunnable-at-base"]], 1, 1],
  ["unrunnable-count-null", [["tests/bin/a.sh", "undetermined", "ambiguous-exit-124"]], null, 1],
  ["missing-only", [["tests/bin/a.sh", "undetermined", "missing-at-base", "not-run"]], 0, 1],
];

caseBegin("record-withholds-hint-when-not-approvable", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("record-withholds-hint-when-not-approvable", () => {
  for (const [name, rows, unrunnable, rc] of UNHINTED) {
    const r = record(name, rows, { unrunnable });
    expectPending(r, rc, name);
    assert.doesNotMatch(r.err, new RegExp(SENTINEL_NAME), `${name}: no approval hint`);
  }
});
caseEnd();

const REASON_1 = "1 selected test(s) were UNRUNNABLE; install the missing runtime and re-run /run-tests";
const REASON_NULL = "the failing run recorded no unrunnable_count; re-run /run-tests";
// [name, unrunnable_count, want]
const PRECONDITIONS = [["zero", 0, null], ["one", 1, REASON_1], ["null", null, REASON_NULL]];

caseBegin("unrunnable-precondition-values", "bin/workflow/lib/run-tests-baseline-evidence/preconditions.js");
test("unrunnable-precondition-values", () => {
  const { unrunnablePrecondition } = preconditions();
  for (const [name, count, want] of PRECONDITIONS) {
    assert.equal(unrunnablePrecondition({ unrunnable_count: count }), want, name);
  }
  assert.match(unrunnablePrecondition({ unrunnable_count: 3 }), /^3 selected test\(s\) were UNRUNNABLE/);
});
caseEnd();

caseBegin("record-uses-the-shared-unrunnable-reason", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("record-uses-the-shared-unrunnable-reason", () => {
  const { unrunnablePrecondition } = preconditions();
  for (const [name, count] of [["one", 1], ["null", null]]) {
    const r = record(`proof-${name}`, [["tests/bin/p.sh", "preexisting", "base-fail"]], { unrunnable: count });
    expectPending(r, 1, name);
    assert.ok(r.err.includes(unrunnablePrecondition({ unrunnable_count: count })), `${name}: ${r.err}`);
  }
});
caseEnd();

caseBegin("head-is-recorded-in-classification", "bin/workflow/run-tests-baseline-evidence");
test("head-is-recorded-in-classification", () => {
  // [name, head, detail, exit]: the pending path (exit 1) and the re-run path (exit 8) both record it.
  for (const [name, head, detail, rc] of [["sha1", HEAD40, "unrunnable-at-base", 1], ["sha256", HEAD64, "unrunnable-at-base", 1],
    ["budget-exhausted", HEAD40, "budget-exhausted", 8]]) {
    const r = record(`head-${name}`, [["tests/bin/h.sh", "undetermined", detail]], { args: ["--head", head] });
    expectPending(r, rc, name);
    assert.equal((entry(r.id).baseline_classification || {}).head, head, `${name}: baseline_classification.head`);
  }
});
caseEnd();

// [name, head]
const BAD_HEADS = [["upper", HEAD40.toUpperCase()], ["short", HEAD40.slice(1)], ["long", `${HEAD40}0`],
  ["symbolic", "HEAD"], ["non-hex", `${HEAD40.slice(1)}g`], ["empty", ""]];

caseBegin("bad-head-is-usage-error", "bin/workflow/run-tests-baseline-evidence");
test("bad-head-is-usage-error", () => {
  const control = record("goodhead-control", [["tests/bin/h.sh", "preexisting", "base-fail"]], { args: ["--head", HEAD40] });
  assert.equal(control.rc, 0, `control: a valid --head is accepted (stderr=${control.err})`);
  for (const [name, head] of BAD_HEADS) {
    const r = record(`badhead-${name}`, [["tests/bin/h.sh", "preexisting", "base-fail"]], { args: ["--head", head] });
    assert.equal(r.rc, 2, `${name}: exit (stderr=${r.err})`);
    assert.equal(entry(r.id).status, "pending", `${name}: state untouched`);
    assert.equal(entry(r.id).baseline_classification ?? null, null, `${name}: no classification written`);
  }
});
caseEnd();

// #3072 C8: approvable = (a) rerun, or (b) pending undetermined with base_observation=not-observed, minus a
// -via-rename detail and compare-failed. The `off` emission of the 6th column is the corpus off run's (bash).
const DECIDE = path.join(ROOT, "bin", "lib", "run-tests-baseline-decide");
const OBS = ["observed", "not-observed", "not-run", "unknown"];
const RENAME = "-via-rename:tests/bin/old.sh";
const MSG_UNKNOWN = "merge base の観測結果を判定できませんでした（live batch の失敗）。`bin/run-tests-baseline` を再実行すれば直ります";
const MSG_LEGACY = "この classification は #3072 より前の形式です。`bin/run-tests-baseline` を再実行すれば直ります";

// detailDomain() — decide's undetermined outputs, the outside-decide details, both closed lists,
// compare-failed and an unknown detail, each also with a rename suffix.
function detailDomain() {
  const { evaluate } = require(path.join(DECIDE, "evaluate.js"));
  const { DECIDE_ROWS, enumerateComparisonSideResultDomain } = require(path.join(DECIDE, "rows.js"));
  const { AUTO_UNDETERMINED, APPROVABLE_UNDETERMINED } = disposition();
  const set = new Set([...AUTO_UNDETERMINED, ...APPROVABLE_UNDETERMINED, "compare-failed", "no-such-cause-3072",
    "worktree-create-failed", "missing-at-base", "home-claude-ref", "budget-exhausted", "exceeds-budget",
    "exec-setup-failed", "base-launcher-predates-result-conversion", "state-RUNNING-at-base", "state-foo_bar-at-base", "state-foo-bar-at-base"]);
  const same = { branchRecordsAsNormal: "same", branchRecordsAsInterrupted: "same", branchRecordsIgnored: "same" };
  const fail1 = { verdict: "FAIL", termination: "completed", exitCode: 1, hitKind: "none" };
  for (const r of enumerateComparisonSideResultDomain()) {
    for (const [br, base] of [[r, null], [fail1, r]]) {
      const o = evaluate(DECIDE_ROWS, { branchResult: br, baseResult: base, testFileChange: "unchanged", caseComparison: same }).output;
      if (o.class === "undetermined") set.add(o.detail);
    }
  }
  return [...set].flatMap((d) => [d, `${d}${RENAME}`]);
}

// oracle(detail, obs) — plan C8 3: rerun, or (b) with its named exceptions (#3071: a non-rerun state detail too).
function oracle(detail, obs) {
  const d = disposition().dispositionOf({ class: "undetermined", detail });
  if (d === "rerun") return true;
  return d === "pending" && obs === "not-observed" && !/-via-rename:/.test(detail) && detail !== "compare-failed"
    && !(detail.startsWith("state-") && detail.endsWith("-at-base"));
}

caseBegin("BO-boundary-product", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("BO-boundary-product", () => {
  const { isApprovable } = disposition();
  const domain = detailDomain();
  assert.ok(domain.length >= 40, `the detail domain is populated (${domain.length})`);
  const wrong = [];
  for (const detail of domain) {
    for (const obs of OBS) {
      const got = isApprovable(row("undetermined", detail, obs));
      if (got !== oracle(detail, obs)) wrong.push(`${detail} x ${obs}: got ${got}`);
    }
  }
  for (const [cls, detail] of [["broken", "passes-at-base"], ["new-case-failure-on-branch", "case-records-missing-at-base"],
    ["preexisting", "fails-at-base-exit-1"], ["file-verdict-preexisting", "no-case-records"]]) {
    if (isApprovable(row(cls, detail))) wrong.push(`${cls}/${detail} x not-observed`);
  }
  assert.deepEqual(wrong, [], "isApprovable departs from the C8 oracle");
});
caseEnd();

caseBegin("BO-rerun-via-rename-stays-approvable", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("BO-rerun-via-rename-stays-approvable", () => {
  const { isApprovable } = disposition();
  for (const base of ["budget-exhausted", "worktree-create-failed", "exec-setup-failed", "state-RUNNING-at-base"]) {
    for (const obs of OBS) assert.equal(isApprovable(row("undetermined", `${base}${RENAME}`, obs)), true, `${base}${RENAME} x ${obs}`);
  }
});
caseEnd();

// base_observation as C8 1 derives it: group i decides without the base (not-run); otherwise the base
// side result's termination (completed -> observed, anything else -> not-observed).
caseBegin("BO-b-equals-old-allowlist", "bin/workflow/lib/run-tests-baseline-evidence/disposition.js");
test("BO-b-equals-old-allowlist", () => {
  const { evaluate } = require(path.join(DECIDE, "evaluate.js"));
  const { DECIDE_ROWS, enumerateDecideInputDomain } = require(path.join(DECIDE, "rows.js"));
  const { isApprovable, dispositionOf, APPROVABLE_UNDETERMINED } = disposition();
  const groupOf = new Map(DECIDE_ROWS.map((r) => [r.id, r.group]));
  const b = new Set();
  const addIfB = (e) => { if (dispositionOf(e) !== "rerun" && isApprovable(e)) b.add(e.detail); };
  let n = 0;
  for (const input of enumerateDecideInputDomain()) {
    const { rowId, output } = evaluate(DECIDE_ROWS, input);
    if (output.class !== "undetermined") continue;
    n += 1;
    const obs = groupOf.get(rowId) === "i" || input.baseResult === null ? "not-run"
      : input.baseResult.termination === "completed" ? "observed" : "not-observed";
    addIfB(row(output.class, output.detail, obs));
  }
  for (const detail of ["missing-at-base", "worktree-create-failed", "home-claude-ref"]) addIfB(row("undetermined", detail, "not-run"));
  assert.ok(n > 1000, `undetermined decide outputs reached (${n})`);
  assert.deepEqual([...b].sort(), [...APPROVABLE_UNDETERMINED].sort(), "the (b) set equals the old allowlist");
});
caseEnd();

// reject(label, detail, obs) — approvalRejection for a pending state with one classified row; obs null
// leaves base_observation out (the pre-#3072 state).
function reject(label, detail, obs) {
  const id = sid(label);
  const P = "tests/bin/a.sh";
  seed(id, [P], 0);
  const e = { path: P, class: "undetermined", detail, new_lines: { count: 0, head: [] } };
  if (obs !== null) e.base_observation = obs;
  appendEvents(id, [{ kind: "step_annotation", step: "run_tests", key: "baseline_classification",
    value: { base: "f".repeat(40), head: HEAD40, entries: [e] }, provenance: "observed", origin: "run-tests-baseline-evidence" }]);
  return approval().approvalRejection({ sessionId: id, entry: entry(id), currentHead: HEAD40 });
}

caseBegin("BO-rejections", "bin/workflow/lib/run-tests-baseline-evidence/approval.js");
test("BO-rejections", () => {
  assert.equal(reject("bo-control", "unrunnable-at-base", "not-observed"), null, "control: unrunnable-at-base x not-observed is approvable");
  const wrong = [];
  for (const [label, detail, obs, want] of [
    ["bo-missing-not-run", "missing-at-base", "not-run", "not approvable (missing-at-base)"],
    ["bo-observed", "unrunnable-at-base", "observed", "not approvable (unrunnable-at-base)"],
    ["bo-unrunnable-not-run", "unrunnable-at-base", "not-run", "not approvable (unrunnable-at-base)"],
    ["bo-via-rename", `unrunnable-at-base${RENAME}`, "not-observed", `not approvable (unrunnable-at-base${RENAME})`],
    ["bo-compare-failed", "compare-failed", "not-observed", "not approvable (compare-failed)"],
    ["bo-unknown", "unrunnable-at-base", "unknown", MSG_UNKNOWN],
    ["bo-legacy", "unrunnable-at-base", null, MSG_LEGACY],
  ]) {
    const why = reject(label, detail, obs);
    if (typeof why !== "string" || !why.includes(want)) wrong.push(`${label}: got [${why}], want it to contain [${want}]`);
  }
  assert.deepEqual(wrong, [], "rejections");
});
caseEnd();

caseBegin("BO-record-keeps-6th-column", "bin/workflow/run-tests-baseline-evidence");
test("BO-record-keeps-6th-column", () => {
  const r = record("bo-record6", [["tests/bin/a.sh", "undetermined", "unrunnable-at-base", "not-observed"]]);
  const entries = (entry(r.id).baseline_classification || {}).entries || [];
  assert.equal(entries.length, 1, `record stored the 7-column row (rc=${r.rc} err=${r.err.trim()})`);
  assert.equal(entries[0].base_observation, "not-observed", "base_observation is kept");
});
caseEnd();

// #3072: `record` refuses a bad TSV line with a usage exit and writes nothing. The stderr tail names
// which parse check refused it, so a 5-column line cannot pass on the base_observation check alone.
const { EXIT } = require(path.join(ROOT, "bin", "workflow", "lib", "run-tests-baseline-evidence.js"));
const PA = "tests/bin/a.sh";
const PB = "tests/bin/b.sh";
// #3088: a well-formed line has 7 columns (the 7th is `attempted`).
const okRow =(p, obs = "not-observed") => [p, "preexisting", "base-fail", "0", "[]", obs, "1"];
const WHY_COLS = /cannot read classification: malformed classification line$/m;
const WHY_OBS = /cannot read classification: malformed classification line \(base_observation\)$/m;
// [name, lines, stderr tail]
const BAD_LINES = [
  ["cols-5-pre-3072", [okRow(PA).slice(0, 5)], WHY_COLS],
  ["cols-6-pre-3088", [okRow(PA).slice(0, 6)], WHY_COLS],
  ["cols-8", [[...okRow(PA), "extra"]], WHY_COLS],
  ["cols-8-empty-trailing", [[...okRow(PA), ""]], WHY_COLS],
  ["obs-empty", [okRow(PA, "")], WHY_OBS],
  ["obs-unknown-word", [okRow(PA, "seen")], WHY_OBS],
  ["obs-wrong-case", [okRow(PA, "Not-Observed")], WHY_OBS],
  ["obs-padded", [okRow(PA, " observed")], WHY_OBS],
  ["batch-valid-then-bad-obs", [okRow(PA), okRow(PB, "bogus")], WHY_OBS],
  ["batch-valid-then-5-cols", [okRow(PA), okRow(PB).slice(0, 5)], WHY_COLS],
];

caseBegin("BO-record-rejects-bad-line-shape", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("BO-record-rejects-bad-line-shape", () => {
  const control = record("bo-shape-control", [[PA], [PB]], { lines: [okRow(PA), okRow(PB, "observed")] });
  assert.equal(control.rc, EXIT.OK, `control: well-formed 7-column lines complete (stderr=${control.err})`);
  assert.equal(entry(control.id).baseline_classification.entries.length, 2, "control: both rows recorded");
  assert.equal(EXIT.USAGE, 2, "the usage exit code");
  for (const [name, lines, why] of BAD_LINES) {
    const r = record(`bo-shape-${name}`, [[PA], [PB]], { lines });
    assert.equal(r.rc, EXIT.USAGE, `${name}: usage exit (stderr=${r.err})`);
    assert.match(r.err, why, `${name}: refused by the expected check`);
    assert.equal(entry(r.id).baseline_classification ?? null, null, `${name}: no classification written`);
    assert.deepEqual(entry(r.id), r.before, `${name}: run_tests state unchanged`);
  }
});
caseEnd();

// The non-approvable base observations keep their value through `record` and withhold the hint even
// on the approvable detail (unrunnable-at-base x not-observed is the hinted control in HINTED).
caseBegin("BO-record-non-approvable-observation", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("BO-record-non-approvable-observation", () => {
  for (const obs of OBS.filter((o) => o !== "not-observed")) {
    const r = record(`bo-obs-${obs}`, [[PA, "undetermined", "unrunnable-at-base", obs]]);
    expectPending(r, EXIT.UNMET, obs);
    const entries = (entry(r.id).baseline_classification || {}).entries || [];
    assert.deepEqual(entries.map((e) => e.base_observation), [obs], `${obs}: base_observation kept verbatim`);
    assert.doesNotMatch(r.err, new RegExp(SENTINEL_NAME), `${obs}: no approval hint`);
  }
});
caseEnd();
