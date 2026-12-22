#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/run-tests-baseline-evidence.js, bin/workflow/lib/run-tests-baseline-evidence/prior.js, bin/workflow/run-tests-baseline-evidence
// Tags: TL2, run-tests, baseline, evidence, prior, no-progress, table-driven, scope:issue-specific
// #3088: the classification TSV carries a 7th `attempted` column, `record` keeps the seq it was made
// for, `failing` hands the kept classification back (PRIOR_KEY / PRIOR lines), and a re-run of the same
// interval that leaves at least as many re-run requests stops with exit 10 (NO_PROGRESS) instead of 8.
// The CLI side (carry-over, ordering) is feature-3088-baseline-carry-*.sh's.

const { test, after } = require("node:test");
// TL3 gap (what this test does NOT catch):
// - the real run_tests state written by a real /run-tests session and read back by the next
//   baseline run of that session; fixture state files stand in here.
// Closest-to-action mitigation: no bin/check-verification-gate.sh category applies (a bin/ test
// matches none of pwsh-required, hook-registration, skill-orchestration, installer, merge-base-suspect).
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-3088-prior-"));
fs.mkdirSync(path.join(TMP, "transcripts"));
fs.mkdirSync(path.join(TMP, "cache"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
process.env.RUN_ALL_CACHE_DIR = path.join(TMP, "cache");
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events"));
const { readState } = require(path.join(ROOT, "hooks", "workflow-state"));
const evidence = () => require(path.join(ROOT, "bin", "workflow", "lib", "run-tests-baseline-evidence.js"));
const prior = () => require(path.join(LIB, "prior.js"));

let serial = 0;
const sid = (label) => `pr-${label.replace(/[^A-Za-z0-9-]/g, "_")}-${process.pid}-${++serial}`;
const ann = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value,
  provenance: "observed", origin: "run-tests-hook" });
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const HEAD2 = "1123456789abcdef0123456789abcdef01234567";
const BASE = "fedcba9876543210fedcba9876543210fedcba98";
const BASE2 = "eedcba9876543210fedcba9876543210fedcba98";
// #3093 retired the dedicated approval sentinel; a run with re-run rows (exit 8 / 10) is refused by the generic
// unrunnable exit (detail S9), so its stderr offers no accept sentinel at all.
const RETIRED = /BASELINE_UNOBSERVED_ACCEPTED|run-tests-baseline-unobserved/;
const ANY_ACCEPT = /WORKFLOW_RUN_TESTS_\w*ACCEPTED/;
const PA = "tests/bin/a.sh";
const PB = "tests/bin/b.sh";

const pending = () => ({ kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" });
function seed(id, paths) {
  appendEvents(id, [pending(), ann("run_outcome", "fail"), ann("failing_tests", paths), ann("unrunnable_count", 0)]);
}

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

const entry = (id) => ((readState(id) || {}).steps || {}).run_tests || {};
const seqOf = (id) => {
  const m = /^SEQ=(\S+)/m.exec(cli(["failing", "--session", id]).out);
  return m ? m[1] : "1";
};

// [path, class, detail, attempted?, obs?] -> one 7-column TSV line.
const line = ([p, cls, detail, att = "1", obs = "not-observed"]) => [p, cls, detail, "0", "[]", obs, att].join("\t");

// recordRun(id, rows, opts) — one `record` against the session's current seq (opts.seq overrides);
// opts.base / opts.head default to BASE / HEAD, null leaves the flag out.
function recordRun(id, rows, opts = {}) {
  const file = path.join(TMP, `${id}-${++serial}.tsv`);
  fs.writeFileSync(file, (opts.raw || rows.map(line)).join("\n") + "\n");
  const base = opts.base === undefined ? BASE : opts.base;
  const head = opts.head === undefined ? HEAD : opts.head;
  return cli(["record", "--session", id, "--seq", opts.seq || seqOf(id), "--classification", file,
    ...(base === null ? [] : ["--base", base]), ...(head === null ? [] : ["--head", head])]);
}

function fresh(label, paths) {
  const id = sid(label);
  seed(id, paths);
  return id;
}

const BUDGET_A = [PA, "undetermined", "budget-exhausted"];
const BUDGET_B = [PB, "undetermined", "budget-exhausted"];
const PRE_B = [PB, "preexisting", "base-fail"];

// The six leading columns of a TSV line; the 7th (attempted) column is the case input.
const SIX = [PA, "preexisting", "base-fail", "0", "[]", "not-observed"];
const MALFORMED = /malformed classification line/;
// { name, input: the whole TSV line, want: the parsed attempted mark, or MALFORMED }
const TSV_SHAPE = [
  { name: "attempted-1", input: [...SIX, "1"].join("\t"), want: true },
  { name: "attempted-0", input: [...SIX, "0"].join("\t"), want: false },
  { name: "attempted-empty", input: [...SIX, ""].join("\t"), want: MALFORMED },
  { name: "attempted-2", input: [...SIX, "2"].join("\t"), want: MALFORMED },
  { name: "attempted-minus-1", input: [...SIX, "-1"].join("\t"), want: MALFORMED },
  { name: "attempted-yes", input: [...SIX, "yes"].join("\t"), want: MALFORMED },
  { name: "attempted-true", input: [...SIX, "true"].join("\t"), want: MALFORMED },
  { name: "attempted-leading-space", input: [...SIX, " 1"].join("\t"), want: MALFORMED },
  { name: "attempted-leading-zero", input: [...SIX, "01"].join("\t"), want: MALFORMED },
  { name: "missing-column-pre-3088", input: SIX.join("\t"), want: MALFORMED },
  { name: "extra-column", input: [...SIX, "1", "extra"].join("\t"), want: MALFORMED },
];

caseBegin("seven-column-tsv-shape", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("seven-column-tsv-shape", () => {
  const { parseClassification } = evidence();
  for (const { name, input, want } of TSV_SHAPE) {
    if (want instanceof RegExp) {
      assert.throws(() => parseClassification(input), want, `${name}: rejected`);
    } else {
      const got = parseClassification(input);
      assert.deepEqual(got.map((e) => [e.path, e.attempted]), [[PA, want]], `${name}: accepted`);
    }
  }
  const both = parseClassification([line([PA, "preexisting", "base-fail", "1"]), line([PB, "preexisting", "base-fail", "0"])].join("\n"));
  assert.deepEqual(both.map((e) => e.attempted), [true, false], "two lines: attempted kept per line");
});
caseEnd();

// #3093: the 8th / 9th columns (scope, scope_digest). A 7-column row or an unknown scope reads as
// undeterminable / `-`; 8 or 10 columns stay malformed.
const DIG = "a".repeat(64);
const SEVEN = [...SIX, "1"];
// { name, input, want: [scope, scope_digest], or MALFORMED }
const SCOPE_SHAPE = [
  { name: "nine-outside", input: [...SEVEN, "outside", DIG].join("\t"), want: ["outside", DIG] },
  { name: "nine-inside", input: [...SEVEN, "inside", DIG].join("\t"), want: ["inside", DIG] },
  { name: "nine-undeterminable", input: [...SEVEN, "undeterminable", DIG].join("\t"), want: ["undeterminable", DIG] },
  { name: "nine-scope-out-of-vocabulary", input: [...SEVEN, "maybe", DIG].join("\t"), want: ["undeterminable", "-"] },
  { name: "seven-column-legacy", input: SEVEN.join("\t"), want: ["undeterminable", "-"] },
  { name: "eight-column", input: [...SEVEN, "outside"].join("\t"), want: MALFORMED },
  { name: "ten-column", input: [...SEVEN, "outside", DIG, "x"].join("\t"), want: MALFORMED },
  { name: "nine-bad-attempted", input: [...SIX, "yes", "outside", DIG].join("\t"), want: MALFORMED },
];

caseBegin("nine-column-scope-shape", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("nine-column-scope-shape", () => {
  const { parseClassification } = evidence();
  for (const { name, input, want } of SCOPE_SHAPE) {
    if (want instanceof RegExp) {
      assert.throws(() => parseClassification(input), want, `${name}: rejected`);
    } else {
      const got = parseClassification(input);
      assert.deepEqual(got.map((e) => [e.path, e.attempted, e.scope, e.scope_digest]), [[PA, true, ...want]], `${name}: accepted`);
    }
  }
});
caseEnd();

caseBegin("record-and-failing-carry-the-scope", "bin/workflow/run-tests-baseline-evidence");
test("record-and-failing-carry-the-scope", () => {
  const id = fresh("scope-carry", [PA, PB]);
  const raw = [[...BUDGET_A, "0", "[]", "not-observed", "1", "inside", DIG], [...PRE_B, "0", "[]", "not-observed", "1", "outside", DIG]]
    .map((r) => r.join("\t"));
  const r = recordRun(id, [], { raw });
  assert.equal(r.rc, 8, `a budget-exhausted row is still a re-run request (stderr=${r.err})`);
  const bc = entry(id).baseline_classification || {};
  assert.deepEqual((bc.entries || []).map((e) => [e.path, e.scope, e.scope_digest]), [[PA, "inside", DIG], [PB, "outside", DIG]], "scope kept per entry");
  assert.deepEqual(priorOut(cli(["failing", "--session", id]).out), [
    `PRIOR_KEY\t${HEAD}\t${BASE}`,
    `PRIOR\trerun\t1\tundetermined\tbudget-exhausted\t0\t[]\tnot-observed\tinside\t${DIG}\t${PA}`,
    `PRIOR\tcarry\t1\tpreexisting\tbase-fail\t0\t[]\tnot-observed\toutside\t${DIG}\t${PB}`,
  ]);
});
caseEnd();

caseBegin("exit-code-table", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("exit-code-table", () => {
  const { EXIT } = evidence();
  assert.equal(EXIT.NO_PROGRESS, 10, "NO_PROGRESS is exit 10");
  assert.equal(EXIT.RERUN, 8, "RERUN stays 8");
  assert.ok(!Object.values(EXIT).includes(9), "9 stays free (the CLI's rerun-list uses it)");
});
caseEnd();

caseBegin("record-keeps-seq-and-attempted", "bin/workflow/run-tests-baseline-evidence");
test("record-keeps-seq-and-attempted", () => {
  const id = fresh("keep", [PA, PB]);
  const seq = seqOf(id);
  const r = recordRun(id, [[...BUDGET_A, "1"], [...PRE_B, "0"]], { seq });
  assert.equal(r.rc, 8, `a budget-exhausted row is a re-run request (stderr=${r.err})`);
  const bc = entry(id).baseline_classification || {};
  assert.equal(bc.seq, Number(seq), "baseline_classification.seq is the seq it was recorded for");
  assert.equal(bc.base, BASE);
  assert.equal(bc.head, HEAD);
  assert.deepEqual((bc.entries || []).map((e) => [e.path, e.attempted]), [[PA, true], [PB, false]], "attempted kept per entry");
});
caseEnd();

// prior lines from the `failing` stdout.
const priorOut = (out) => out.split("\n").filter((l) => /^PRIOR(_KEY)?\t/.test(l));

caseBegin("failing-hands-back-the-kept-classification", "bin/workflow/run-tests-baseline-evidence");
test("failing-hands-back-the-kept-classification", () => {
  const id = fresh("handback", [PA, PB]);
  const before = cli(["failing", "--session", id]);
  assert.deepEqual(priorOut(before.out), [], "control: no classification yet, no PRIOR lines");
  assert.equal(recordRun(id, [[...BUDGET_A, "0"], [...PRE_B, "1"]]).rc, 8);
  const f = cli(["failing", "--session", id]);
  assert.equal(f.rc, 0, `failing still lists (stderr=${f.err})`);
  assert.ok(f.out.startsWith("SEQ="), "SEQ line stays first");
  // #3093: a 7-column row reads as scope undeterminable / digest `-`, carried before the path.
  assert.deepEqual(priorOut(f.out), [
    `PRIOR_KEY\t${HEAD}\t${BASE}`,
    `PRIOR\trerun\t0\tundetermined\tbudget-exhausted\t0\t[]\tnot-observed\tundeterminable\t-\t${PA}`,
    `PRIOR\tcarry\t1\tpreexisting\tbase-fail\t0\t[]\tnot-observed\tundeterminable\t-\t${PB}`,
  ]);
});
caseEnd();

// [name, mutate(id) after the first record, record opts]
const NO_PRIOR = [
  ["seq-moved", (id) => appendEvents(id, [pending()]), {}],
  ["base-null", () => {}, { base: null }],
  ["head-null", () => {}, { head: null }],
];

caseBegin("failing-withholds-prior-lines", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("failing-withholds-prior-lines", () => {
  for (const [name, mutate, opts] of NO_PRIOR) {
    const id = fresh(`withhold-${name}`, [PA]);
    assert.equal(recordRun(id, [BUDGET_A], opts).rc, 8, `${name}: first record`);
    mutate(id);
    const f = cli(["failing", "--session", id]);
    assert.equal(f.rc, 0, `${name}: failing lists (stderr=${f.err})`);
    assert.deepEqual(priorOut(f.out), [], `${name}: no PRIOR lines`);
  }
  // A pre-#3088 annotation carries no seq.
  const id = fresh("withhold-legacy", [PA]);
  appendEvents(id, [{ kind: "step_annotation", step: "run_tests", key: "baseline_classification", provenance: "observed",
    origin: "run-tests-baseline-evidence", value: { base: BASE, head: HEAD,
      entries: [{ path: PA, class: "undetermined", detail: "budget-exhausted", new_lines: { count: 0, head: [] }, base_observation: "not-observed" }] } }]);
  assert.deepEqual(priorOut(cli(["failing", "--session", id]).out), [], "legacy: no PRIOR lines");
});
caseEnd();

// [name, first rows, second rows, second-record opts, mutate between, want exit]
const PROGRESS = [
  ["same-count-stops", [BUDGET_A], [BUDGET_A], {}, null, 10],
  ["more-requests-stops", [BUDGET_A, PRE_B], [BUDGET_A, BUDGET_B], {}, null, 10],
  ["fewer-requests-continues", [BUDGET_A, BUDGET_B], [BUDGET_A, PRE_B], {}, null, 8],
  ["head-changed-continues", [BUDGET_A], [BUDGET_A], { head: HEAD2 }, null, 8],
  ["base-changed-continues", [BUDGET_A], [BUDGET_A], { base: BASE2 }, null, 8],
  ["base-null-both-stops", [BUDGET_A], [BUDGET_A], { base: null, firstBase: null }, null, 10],
  ["base-null-then-sha-continues", [BUDGET_A], [BUDGET_A], { firstBase: null }, null, 8],
  ["base-sha-then-null-continues", [BUDGET_A], [BUDGET_A], { base: null }, null, 8],
  ["seq-moved-continues", [BUDGET_A], [BUDGET_A], {}, (id) => appendEvents(id, [pending()]), 8],
];

caseBegin("no-progress-exit-boundary", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("no-progress-exit-boundary", () => {
  for (const [name, first, second, opts, mutate, want] of PROGRESS) {
    const id = fresh(name, [PA, PB].slice(0, Math.max(first.length, second.length)));
    const r1 = recordRun(id, first, "firstBase" in opts ? { base: opts.firstBase } : {});
    assert.equal(r1.rc, 8, `${name}: the first run has no prior, so exit 8 (stderr=${r1.err})`);
    if (mutate) mutate(id);
    const r2 = recordRun(id, second, opts);
    assert.equal(r2.rc, want, `${name}: second run (stderr=${r2.err})`);
    assert.equal(entry(id).status, "pending", `${name}: run_tests stays pending`);
    assert.equal((entry(id).baseline_classification || {}).seq, Number(seqOf(id)), `${name}: the classification is still written`);
    if (opts.base === null) assert.equal(entry(id).baseline_classification.base, null, `${name}: base recorded as null`);
  }
});
caseEnd();

caseBegin("no-progress-unresolved-base-guidance", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("no-progress-unresolved-base-guidance", () => {
  const id = fresh("np-null-base", [PA]);
  assert.equal(recordRun(id, [BUDGET_A], { base: null }).rc, 8, "first record without a base");
  const r = recordRun(id, [BUDGET_A], { base: null });
  assert.equal(r.rc, 10, `no base on both sides is the same interval (stderr=${r.err})`);
  assert.match(r.err, /merge base/i, "names the unresolved merge base");
  assert.match(r.err, /RNT-1/, "points to /run-tests RNT-1");
  assert.ok(r.err.includes(`NO_PROGRESS: ${PA} detail=budget-exhausted attempted=1`), r.err);
  const shaId = fresh("np-sha-base", [PA]);
  assert.equal(recordRun(shaId, [BUDGET_A]).rc, 8);
  const s = recordRun(shaId, [BUDGET_A]);
  assert.equal(s.rc, 10, `sha-base stop (stderr=${s.err})`);
  assert.doesNotMatch(s.err, /RNT-1/, "a resolved base gets no merge-base guidance");
});
caseEnd();

caseBegin("legacy-prior-never-stops", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("legacy-prior-never-stops", () => {
  const id = fresh("legacy-prior", [PA]);
  appendEvents(id, [{ kind: "step_annotation", step: "run_tests", key: "baseline_classification", provenance: "observed",
    origin: "run-tests-baseline-evidence", value: { base: BASE, head: HEAD,
      entries: [{ path: PA, class: "undetermined", detail: "budget-exhausted", new_lines: { count: 0, head: [] }, base_observation: "not-observed" }] } }]);
  const r = recordRun(id, [BUDGET_A]);
  assert.equal(r.rc, 8, `a prior without seq is not comparable (stderr=${r.err})`);
});
caseEnd();

caseBegin("pending-verdict-stays-exit-1", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("pending-verdict-stays-exit-1", () => {
  const missing = [PB, "undetermined", "missing-at-base", "0", "not-run"];
  const id = fresh("pending", [PA, PB]);
  assert.equal(recordRun(id, [BUDGET_A, missing]).rc, 1, "first: pending wins over rerun");
  const r = recordRun(id, [BUDGET_A, missing]);
  assert.equal(r.rc, 1, `second, same count: still exit 1 (stderr=${r.err})`);
  assert.doesNotMatch(r.err, /NO_PROGRESS:/, "no NO_PROGRESS lines on a pending verdict");
});
caseEnd();

caseBegin("rerun-reason-says-rerun-the-baseline-only", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("rerun-reason-says-rerun-the-baseline-only", () => {
  const r = recordRun(fresh("rerun-reason", [PA]), [BUDGET_A]);
  assert.equal(r.rc, 8);
  assert.match(r.err, /1 failing test\(s\) could not be classified this time; re-run bin\/run-tests-baseline only/);
  assert.match(r.err, /re-running \/run-tests discards the kept classification/);
  assert.doesNotMatch(r.err, RETIRED, "exit 8: the retired baseline-unobserved hint is gone");
  assert.doesNotMatch(r.err, ANY_ACCEPT, "exit 8: re-run rows are never offered an accept sentinel (S9)");
});
caseEnd();

caseBegin("no-progress-reason-content", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("no-progress-reason-content", () => {
  const id = fresh("np-reason", [PA, PB]);
  const rows = [[...BUDGET_A, "1"], [PB, "undetermined", "exec-setup-failed", "0"]];
  assert.equal(recordRun(id, rows).rc, 8);
  const r = recordRun(id, rows);
  assert.equal(r.rc, 10, `stderr=${r.err}`);
  assert.ok(r.err.includes(`NO_PROGRESS: ${PA} detail=budget-exhausted attempted=1`), r.err);
  assert.ok(r.err.includes(`NO_PROGRESS: ${PB} detail=exec-setup-failed attempted=0`), r.err);
  assert.match(r.err, /--per-test-timeout/, "budget guidance names the per-test timeout");
  assert.match(r.err, /\/run-tests/, "budget guidance names a full /run-tests run");
  assert.match(r.err, /root-decoy-hit-at-base/, "the #3008 distinction sentence");
  assert.match(r.err, /home-claude-ref/, "the #3008 distinction sentence");
  assert.doesNotMatch(r.err, RETIRED, "exit 10: the retired baseline-unobserved hint is gone");
  assert.doesNotMatch(r.err, ANY_ACCEPT, "exit 10: re-run rows are never offered an accept sentinel (S9)");
});
caseEnd();

const row = (detail, attempted = true, cls = "undetermined") =>
  ({ path: `tests/bin/${detail}.sh`, class: cls, detail, new_lines: { count: 0, head: [] }, base_observation: "not-observed", attempted });

caseBegin("no-progress-guidance-is-per-detail", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("no-progress-guidance-is-per-detail", () => {
  const { noProgressReason } = prior();
  const budget = noProgressReason([row("budget-exhausted")]);
  const env = noProgressReason([row("exec-setup-failed", false)]);
  assert.match(budget, /--per-test-timeout/, "budget: per-test-timeout guidance");
  assert.doesNotMatch(env, /--per-test-timeout/, "environment-only: no budget guidance");
  assert.match(env, /NO_PROGRESS: tests\/bin\/exec-setup-failed\.sh detail=exec-setup-failed attempted=0/);
  for (const d of ["worktree-create-failed", "state-WEIRD-at-base"]) {
    assert.match(noProgressReason([row(d)]), new RegExp(`NO_PROGRESS: tests/bin/${d}\\.sh detail=${d} attempted=1`), d);
  }
});
caseEnd();

caseBegin("no-progress-guidance-unresolved-base", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("no-progress-guidance-unresolved-base", () => {
  const { noProgressReason } = prior();
  const unresolved = noProgressReason([row("budget-exhausted")], { baseUnresolved: true });
  assert.match(unresolved, /merge base/i, "baseUnresolved: names the merge base");
  assert.match(unresolved, /RNT-1/, "baseUnresolved: points to /run-tests RNT-1");
  assert.match(unresolved, /NO_PROGRESS: tests\/bin\/budget-exhausted\.sh/, "baseUnresolved: NO_PROGRESS lines stay");
  assert.doesNotMatch(noProgressReason([row("budget-exhausted")]), /RNT-1/, "no opts: no RNT-1 line");
  assert.doesNotMatch(noProgressReason([row("budget-exhausted")], { baseUnresolved: false }), /RNT-1/, "false: no RNT-1 line");
});
caseEnd();

caseBegin("rerun-count-counts-rerun-dispositions", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("rerun-count-counts-rerun-dispositions", () => {
  const { rerunCount } = prior();
  const rerun = ["budget-exhausted", "worktree-create-failed", "exec-setup-failed", "state-RUNNING-at-base"].map((d) => row(d));
  const other = [row("skip-at-base"), row("missing-at-base"), row("exceeds-budget"), row("base-fail", true, "preexisting")];
  assert.equal(rerunCount(rerun), 4);
  assert.equal(rerunCount(other), 0);
  assert.equal(rerunCount([...rerun, ...other]), 4);
  assert.equal(rerunCount([]), 0);
});
caseEnd();

// [name, prior, seq, head, base, want]
const P = (over = {}) => Object.assign({ seq: 5, head: HEAD, base: BASE, entries: [] }, over);
const COMPARABLE = [
  ["same-interval", P(), 5, HEAD, BASE, true],
  ["seq-differs", P(), 6, HEAD, BASE, false],
  ["head-differs", P(), 5, HEAD2, BASE, false],
  ["base-differs", P(), 5, HEAD, BASE2, false],
  // Carry needs a sha base, so a null base on both sides is not comparable (sameInterval covers it).
  ["base-null-both", P({ base: null }), 5, HEAD, null, false],
  ["no-seq", P({ seq: undefined }), 5, HEAD, BASE, false],
  ["no-prior", null, 5, HEAD, BASE, false],
];

caseBegin("comparable-interval-key", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("comparable-interval-key", () => {
  const { comparable } = prior();
  for (const [name, p, seq, head, base, want] of COMPARABLE) {
    assert.equal(Boolean(comparable(p, seq, head, base)), want, name);
  }
});
caseEnd();

// [name, prior, seq, head, base, want]
const SAME_INTERVAL = [
  ["same-interval", P(), 5, HEAD, BASE, true],
  ["base-null-both", P({ base: null }), 5, HEAD, null, true],
  ["base-absent-prior", P({ base: undefined }), 5, HEAD, null, true],
  ["prior-null-base-current-sha", P({ base: null }), 5, HEAD, BASE, false],
  ["prior-sha-current-null", P(), 5, HEAD, null, false],
  ["head-differs", P({ base: null }), 5, HEAD2, null, false],
  ["head-null", P({ base: null, head: null }), 5, null, null, false],
  ["seq-differs", P({ base: null }), 6, HEAD, null, false],
  ["no-seq", P({ base: null, seq: undefined }), 5, HEAD, null, false],
  ["no-entries", { seq: 5, head: HEAD, base: null }, 5, HEAD, null, false],
  ["no-prior", null, 5, HEAD, null, false],
];

caseBegin("same-interval-key", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("same-interval-key", () => {
  const { sameInterval } = prior();
  assert.equal(typeof sameInterval, "function", "prior.js exports sameInterval");
  for (const [name, p, seq, head, base, want] of SAME_INTERVAL) {
    assert.equal(Boolean(sameInterval(p, seq, head, base)), want, name);
  }
});
caseEnd();

const asLines = (x) => (Array.isArray(x) ? x : String(x || "").split("\n").filter(Boolean));

caseBegin("prior-lines-shape", "bin/workflow/lib/run-tests-baseline-evidence/prior.js");
test("prior-lines-shape", () => {
  const { priorLines } = prior();
  const kept = { path: PB, class: "preexisting", detail: "base-fail", new_lines: { count: 2, head: ["x", "y\tz"] }, base_observation: "observed", attempted: true,
    scope: "outside", scope_digest: DIG };
  // #3093: the scope and its digest ride before the path; an entry without them reads as undeterminable / `-`.
  const e = { updated_seq: 5, baseline_classification: P({ entries: [row("budget-exhausted", false), kept] }) };
  assert.deepEqual(asLines(priorLines(e)), [
    `PRIOR_KEY\t${HEAD}\t${BASE}`,
    "PRIOR\trerun\t0\tundetermined\tbudget-exhausted\t0\t[]\tnot-observed\tundeterminable\t-\ttests/bin/budget-exhausted.sh",
    `PRIOR\tcarry\t1\tpreexisting\tbase-fail\t2\t${JSON.stringify(["x", "y\tz"])}\tobserved\toutside\t${DIG}\t${PB}`,
  ]);
  for (const [name, bc] of [["seq-moved", P({ seq: 4 })], ["head-null", P({ head: null })], ["base-null", P({ base: null })], ["no-seq", P({ seq: undefined })]]) {
    assert.deepEqual(asLines(priorLines({ updated_seq: 5, baseline_classification: bc })), [], name);
  }
  assert.deepEqual(asLines(priorLines({ updated_seq: 5 })), [], "no classification");
});
caseEnd();
