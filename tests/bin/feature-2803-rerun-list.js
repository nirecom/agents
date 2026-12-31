#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/run-tests-baseline-evidence, bin/workflow/lib/run-tests-baseline-evidence.js
// Tags: TL2, bin, run-tests, rerun-list, hits, scope:issue-specific, input-version, cache-key, baseline, evidence, record, table-driven, issue-3093
// #2803: `run-tests-baseline-evidence rerun-list --session <sid>` prints, one path per line,
// the latest run's failing tests plus the ids of its `worktree-change <id>` HIT lines, so
// SKILL.md can rerun just those. A HIT with no test id means only a full rerun is safe:
// exit 9. The command only reads state.
// #2688: `input-version --session <sid>` prints the branch-rerun cache key (`n1:` + 64 hex digits,
// exit 0) in a fixture repo's cwd, and nothing with exit 1 when no merge base resolves.
// #3093: `record` (--head, 7 / 9-column lines, unrunnable reason, no retired hint) — see the record section.
// TL3 gap: input-version's cost on a large diff, and the model reading record's stderr (RNT-9), are not run.

const { after, test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("f2803-rerun-list");
const { check, eq, show, seed, status, note } = F;
const CLI = "bin/workflow/run-tests-baseline-evidence";

const A = "tests/hooks/a.js";
const B = "tests/hooks/b.js";
const C = "tests/hooks/c.js";
const wcd = (id) => `worktree-change ${id} tree=/x kind=tracked paths=a.txt`;

const fails = () => F.totals.failed;
after(() => process.stdout.write(`Total: ${F.totals.passed} passed, ${F.totals.failed} failed\n`));

let n = 0;
// A session whose latest run failed with `failing` and recorded `hits`.
function failedRun(failing, hits) {
  const sid = `s-2803-rl-${++n}`;
  F.seedPrefix(sid);
  seed(sid, [
    status("run_tests", "pending"),
    note("last_run_failed", true),
    note("last_exit_code", 1),
    note("run_outcome", "fail"),
    note("failing_tests", failing),
    note("hit_count", hits.length),
    note("hit_summary", hits),
  ]);
  return sid;
}

const lines = (stdout) => stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "");
const rerunList = (sid) => F.run(CLI, ["rerun-list", "--session", sid]);

caseBegin("rerun-list-prints-failing-tests-and-hit-ids", "bin/workflow/run-tests-baseline-evidence");
test("rerun-list-prints-failing-tests-and-hit-ids", () => noNewFailures(fails, () => {
  const sid = failedRun([A, B], [wcd(C)]);
  const before = F.eventCount(sid);
  const r = rerunList(sid);
  check("#2803: rerun-list exits 0 when every HIT names a test", () => {
    eq(r.status, 0, `exit (stderr ${show(r.stderr)})`);
  });
  check("#2803: rerun-list prints the failing tests and the worktree-change ids, one per line", () => {
    eq(lines(r.stdout).slice().sort(), [A, B, C], "paths");
  });
  check("#2803: rerun-list writes nothing to state", () => {
    eq(F.eventCount(sid), before, "event count");
  });

  const dup = failedRun([A], [wcd(A)]);
  const d = rerunList(dup);
  check("#2803: a test both failing and HIT is listed once", () => {
    eq(d.status, 0, "exit");
    eq(lines(d.stdout), [A], "paths");
  });

  const hitsOnly = failedRun([], [wcd(B)]);
  const h = rerunList(hitsOnly);
  check("#2803: a run that failed only on an attributed HIT lists the HIT id", () => {
    eq(h.status, 0, "exit");
    eq(lines(h.stdout), [B], "paths");
  });
}));
caseEnd();

caseBegin("rerun-list-exits-9-on-a-hit-without-a-test-id", "bin/workflow/run-tests-baseline-evidence");
test("rerun-list-exits-9-on-a-hit-without-a-test-id", () => noNewFailures(fails, () => {
  for (const [label, hit] of [
    ["command-guard", "command-guard (no test id) gh --version"],
    ["root-decoy", "root-decoy (no test id) /home/u/.claude/agents"],
    ["worktree-change", "worktree-change (no test id) tree=/x kind=tracked paths=a.txt"],
  ]) {
    const sid = failedRun([A], [wcd(B), hit]);
    const before = F.eventCount(sid);
    const r = rerunList(sid);
    check(`#2803: a ${label} HIT with no test id exits 9 (full rerun)`, () => {
      eq(r.status, 9, `exit (stdout ${show(r.stdout)} stderr ${show(r.stderr)})`);
    });
    check(`#2803: the ${label} exit 9 writes nothing to state`, () => {
      eq(F.eventCount(sid), before, "event count");
    });
  }
}));
caseEnd();

caseBegin("rerun-list-requires-a-session", "bin/workflow/run-tests-baseline-evidence");
test("rerun-list-requires-a-session", () => noNewFailures(fails, () => {
  const r = F.run(CLI, ["rerun-list"]);
  check("#2803: rerun-list without --session is a usage error (exit 2)", () => {
    eq(r.status, 2, "exit");
  });
  const known = F.run(CLI, ["rerun-list", "--session", "s-2803-none"]);
  check("#2803: rerun-list is a known subcommand (no 'unknown subcommand' usage error)", () => {
    if (/unknown subcommand/.test(known.stderr)) return `stderr ${show(known.stderr)}`;
    return undefined;
  });
}));
caseEnd();

// #2688 input-version: main@base, feature@head (one extra commit), run from the repo's cwd.
let ivRepo = null;
function inputVersionRepo() {
  if (ivRepo) return ivRepo;
  ivRepo = F.makeRepo("iv-repo", { "tests/bin/t.sh": "#!/usr/bin/env bash\nexit 0\n" }, { topic: "feature" });
  F.writeFiles(ivRepo, { "head.txt": "head\n" });
  F.git(ivRepo, ["add", "-A"]);
  F.git(ivRepo, ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "head"]);
  return ivRepo;
}
const inputVersion = (branches) => {
  const r = F.run(CLI, ["input-version", "--session", `iv-${process.pid}`],
    { cwd: inputVersionRepo(), env: { DEFAULT_BRANCHES: branches }, timeout: 30000 });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr };
};

caseBegin("input-version-prints-a-digest", "bin/workflow/run-tests-baseline-evidence");
test("input-version-prints-a-digest", () => noNewFailures(fails, () => {
  const a = inputVersion("main");
  check("#2688: input-version prints n1: and 64 hex digits and exits 0", () => {
    eq(a.status, 0, `exit (stderr ${show(a.err)})`);
    if (!/^n1:[0-9a-f]{64}$/.test(a.out)) return `stdout ${show(a.out)}`;
    return undefined;
  });
  check("#2688: the same tree gives the same digest", () => {
    if (a.out === "") return "first run printed no digest";
    eq(inputVersion("main").out, a.out, "digest");
    return undefined;
  });
  F.writeFiles(inputVersionRepo(), { "head.txt": "changed\n" });
  const b = inputVersion("main");
  check("#2688: an uncommitted change moves the digest", () => {
    eq(b.status, 0, `exit (stderr ${show(b.err)})`);
    if (b.out === a.out) return `digest unchanged ${show(b.out)}`;
    return undefined;
  });
}));
caseEnd();

caseBegin("input-version-null-exits-1", "bin/workflow/run-tests-baseline-evidence");
test("input-version-null-exits-1", () => noNewFailures(fails, () => {
  const r = inputVersion("nonexistent-2688");
  check("#2688: with no merge base input-version prints nothing and exits 1", () => {
    eq(r.status, 1, `exit (stderr ${show(r.err)})`);
    eq(r.out, "", "stdout");
  });
}));
caseEnd();

// ---- #3093 `record` (moved from the retired #3067 approval test). F.setup above already pinned the state and
// plans dirs, the transcript dir and the session id; the record runs add only their own cwd and run-all cache.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const REC_TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-3093-rec-"));
fs.mkdirSync(path.join(REC_TMP, "cache"));
after(() => fs.rmSync(REC_TMP, { recursive: true, force: true }));
const REC_CLI = path.join(F.ROOT, CLI);
const { appendEvents } = require(path.join(F.ROOT, "hooks", "workflow-state", "state-io", "events"));
const { readState } = require(path.join(F.ROOT, "hooks", "workflow-state"));
const { EXIT } = require(path.join(F.ROOT, "bin", "workflow", "lib", "run-tests-baseline-evidence.js"));

let recSerial = 0;
const recSid = (label) => `rec-${label.replace(/[^A-Za-z0-9-]/g, "_")}-${process.pid}-${++recSerial}`;
const recAnn = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value,
  provenance: "observed", origin: "run-tests-hook" });
const HEAD40 = "0123456789abcdef0123456789abcdef01234567";
const HEAD64 = "0123456789abcdef".repeat(4);
const DIGEST = "ab".repeat(32);
// The retired #3067 sentinel and accept kind: record must never point at them (#3093).
const RETIRED = /BASELINE_UNOBSERVED_ACCEPTED|run-tests-baseline-unobserved/;

// recSeed — pending + fail + failing_tests + unrunnable_count (null writes the tombstone).
function recSeed(id, paths, unrunnable) {
  appendEvents(id, [
    { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" },
    recAnn("run_outcome", "fail"), recAnn("failing_tests", paths), recAnn("unrunnable_count", unrunnable)]);
}

function recCli(args) {
  const r = spawnSync(process.execPath, [REC_CLI, ...args], { cwd: REC_TMP, encoding: "utf8", timeout: 30000,
    env: { ...process.env, RUN_ALL_CACHE_DIR: path.join(REC_TMP, "cache") } });
  return { rc: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}

function recEntry(id) {
  const s = readState(id);
  return (s && s.steps && s.steps.run_tests) || {};
}

// record — rows are [path, class, detail, base_observation?]; extra CLI args (e.g. --head) follow
// --classification. A row is written as the 7-column TSV line unless opts.lines gives raw lines.
function record(label, rows, opts = {}) {
  const id = recSid(label);
  recSeed(id, rows.map((r) => r[0]), opts.unrunnable === undefined ? 0 : opts.unrunnable);
  const f = recCli(["failing", "--session", id]);
  const m = /^SEQ=(\S+)/m.exec(f.out);
  const before = recEntry(id);
  const file = path.join(REC_TMP, `${id}.tsv`);
  const line = ([p, cls, detail, obs]) => [p, cls, detail, "0", "[]", obs || "not-observed", "1"].join("\t");
  fs.writeFileSync(file, (opts.lines ? opts.lines.map((c) => c.join("\t")) : rows.map(line)).join("\n") + "\n");
  const r = recCli(["record", "--session", id, "--seq", m ? m[1] : "1", "--classification", file,
    ...(opts.args || ["--head", HEAD40])]);
  return Object.assign(r, { id, before });
}

function expectPending(r, rc, label) {
  assert.equal(r.rc, rc, `${label}: exit (stderr=${r.err})`);
  const e = recEntry(r.id);
  assert.equal(e.status, "pending", `${label}: status`);
  assert.equal(e.completion_basis ?? null, null, `${label}: completion_basis`);
}

// #3115: a counted UNRUNNABLE no longer blocks the accept; it is what run_tests still waits for. A missing count
// still blocks it, with the reason `failing` shares through preconditions.js.
const REMAINING_1 = /^BASELINE_REMAINING: 1 selected test\(s\) were UNRUNNABLE\b/m;
const REASON_NULL = "the failing run recorded no unrunnable_count; re-run /run-tests";

caseBegin("record-uses-the-shared-unrunnable-reason", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("record-uses-the-shared-unrunnable-reason", () => {
  const rows = [["tests/bin/p.sh", "preexisting", "base-fail"]];
  const accepts = (r) => (recEntry(r.id).failure_accepts || []).map((e) => [e.path, e.state]);
  const one = record("proof-one", rows, { unrunnable: 1 });
  expectPending(one, 1, "one");
  assert.match(one.err, REMAINING_1, "one: the UNRUNNABLE is named as what is left");
  assert.deepEqual(accepts(one), [["tests/bin/p.sh", "valid"]], "one: the failure's accept is recorded");
  const none = record("proof-null", rows, { unrunnable: null });
  expectPending(none, 1, "null");
  assert.ok(none.err.includes(REASON_NULL), `null: ${none.err}`);
  assert.doesNotMatch(none.err, /^BASELINE_REMAINING:/m, "null: nothing is reported as accepted");
  assert.deepEqual(accepts(none), [], "null: no accept is recorded");
});
caseEnd();

caseBegin("head-is-recorded-in-classification", "bin/workflow/run-tests-baseline-evidence");
test("head-is-recorded-in-classification", () => {
  // [name, head, detail, exit]: the pending path (exit 1) and the re-run path (exit 8) both record it.
  for (const [name, head, detail, rc] of [["sha1", HEAD40, "unrunnable-at-base", 1], ["sha256", HEAD64, "unrunnable-at-base", 1],
    ["budget-exhausted", HEAD40, "budget-exhausted", 8]]) {
    const r = record(`head-${name}`, [["tests/bin/h.sh", "undetermined", detail]], { args: ["--head", head] });
    expectPending(r, rc, name);
    assert.equal((recEntry(r.id).baseline_classification || {}).head, head, `${name}: baseline_classification.head`);
    assert.doesNotMatch(r.err, RETIRED, `${name}: no retired baseline-unobserved hint`);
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
    assert.equal(recEntry(r.id).status, "pending", `${name}: state untouched`);
    assert.equal(recEntry(r.id).baseline_classification ?? null, null, `${name}: no classification written`);
  }
});
caseEnd();

caseBegin("BO-record-keeps-6th-column", "bin/workflow/run-tests-baseline-evidence");
test("BO-record-keeps-6th-column", () => {
  const r = record("bo-record6", [["tests/bin/a.sh", "undetermined", "unrunnable-at-base", "not-observed"]]);
  const entries = (recEntry(r.id).baseline_classification || {}).entries || [];
  assert.equal(entries.length, 1, `record stored the 7-column row (rc=${r.rc} err=${r.err.trim()})`);
  assert.equal(entries[0].base_observation, "not-observed", "base_observation is kept");
});
caseEnd();

// #3072 / #3093: `record` refuses a bad TSV line with a usage exit and writes nothing. 7 and 9 columns are
// the well-formed widths; the stderr tail names which parse check refused it.
const PA = "tests/bin/a.sh";
const PB = "tests/bin/b.sh";
const okRow = (p, obs = "not-observed") => [p, "preexisting", "base-fail", "0", "[]", obs, "1"];
const WHY_COLS = /cannot read classification: malformed classification line$/m;
const WHY_OBS = /cannot read classification: malformed classification line \(base_observation\)$/m;
// [name, lines, stderr tail]
const BAD_LINES = [
  ["cols-5-pre-3072", [okRow(PA).slice(0, 5)], WHY_COLS],
  ["cols-6-pre-3088", [okRow(PA).slice(0, 6)], WHY_COLS],
  ["cols-8", [[...okRow(PA), "extra"]], WHY_COLS],
  ["cols-8-empty-trailing", [[...okRow(PA), ""]], WHY_COLS],
  ["cols-10", [[...okRow(PA), "inside", DIGEST, "extra"]], WHY_COLS],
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
  assert.equal(recEntry(control.id).baseline_classification.entries.length, 2, "control: both rows recorded");
  assert.equal(EXIT.USAGE, 2, "the usage exit code");
  for (const [name, badLines, why] of BAD_LINES) {
    const r = record(`bo-shape-${name}`, [[PA], [PB]], { lines: badLines });
    assert.equal(r.rc, EXIT.USAGE, `${name}: usage exit (stderr=${r.err})`);
    assert.match(r.err, why, `${name}: refused by the expected check`);
    assert.equal(recEntry(r.id).baseline_classification ?? null, null, `${name}: no classification written`);
    assert.deepEqual(recEntry(r.id), r.before, `${name}: run_tests state unchanged`);
  }
});
caseEnd();

// #3093 S7: the 9-column line carries scope / scope_digest into the entry; a 7-column line (a carry from before
// #3093) and a scope outside the vocabulary read as undeterminable with digest "-".
caseBegin("record-reads-scope-columns", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("record-reads-scope-columns (9 columns; 7 columns and an unknown scope are undeterminable)", () => {
  const r = record("scope9", [[PA], [PB], ["tests/bin/c.sh"]], { lines: [[...okRow(PA), "outside", DIGEST], okRow(PB),
    [...okRow("tests/bin/c.sh"), "sideways", DIGEST]] });
  assert.equal(r.rc, EXIT.OK, `proof rows complete (stderr=${r.err})`);
  const byPath = Object.fromEntries(((recEntry(r.id).baseline_classification || {}).entries || []).map((e) => [e.path, e]));
  assert.deepEqual([byPath[PA] && byPath[PA].scope, byPath[PA] && byPath[PA].scope_digest], ["outside", DIGEST], "9 columns kept");
  assert.deepEqual([byPath[PB] && byPath[PB].scope, byPath[PB] && byPath[PB].scope_digest], ["undeterminable", "-"], "7 columns");
  const c = byPath["tests/bin/c.sh"];
  assert.deepEqual([c && c.scope, c && c.scope_digest], ["undeterminable", "-"], "unknown scope word");
});
caseEnd();

// The non-matchable base observations keep their value through `record`, stay pending, and print no retired
// baseline-unobserved hint.
const OBS = ["observed", "not-observed", "not-run", "unknown"];
caseBegin("BO-record-non-approvable-observation", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("BO-record-non-approvable-observation", () => {
  for (const obs of OBS.filter((o) => o !== "not-observed")) {
    const r = record(`bo-obs-${obs}`, [[PA, "undetermined", "unrunnable-at-base", obs]]);
    expectPending(r, EXIT.UNMET, obs);
    const entries = (recEntry(r.id).baseline_classification || {}).entries || [];
    assert.deepEqual(entries.map((e) => e.base_observation), [obs], `${obs}: base_observation kept verbatim`);
    assert.doesNotMatch(r.err, RETIRED, `${obs}: no retired baseline-unobserved hint`);
  }
});
caseEnd();
