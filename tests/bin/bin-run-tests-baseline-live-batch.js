#!/usr/bin/env node
"use strict";
// Tests: bin/lib/run-tests-baseline-live/vocabulary.js, bin/lib/run-tests-baseline-live/table1.js
// Tags: TL2, bin, run-tests-baseline, live, scope:issue-specific
// #3071 C4/C6 — live batch node side: (a) vocabulary.js agrees with the old cache word of rtb_branch_run_one
// over the parser's declared domain; (c) table1.js's case comparison agrees with run-tests-baseline-compare.js.
// The per-stage fallback (b) is shell code: tests/bin/bin-run-tests-baseline-live-switch.sh (language-match gate).
// Provisional contracts: vocabulary.branchCacheResult(sideResult, recordedExit) -> word | null (the old path
// caches nothing: rc 2 / rc 1); table1.caseComparison(branch, base, { normalize, renames }) -> { fields, full }.
// Named exception (plan C4, record 6): a non-empty state the parser maps to ?/? reads skip on the old path.
// TL3 gap: a real CLI run through the batch is owned by the corpus (cps_compare_layer).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { P, GUARD, DECOY_LINE, declaredExecProduct, key } = require("./bin-run-tests-baseline-decide-table/_shared");

const restore = isolate();
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const LIVE_DIR = path.join(ROOT, "bin", "lib", "run-tests-baseline-live");
const COMPARE_JS = path.join(ROOT, "bin", "lib", "run-tests-baseline-compare.js");
const fwd = (p) => p.replace(/\\/g, "/");
const BRANCH_RESULTS_RE = /^(pass-after-124|pass-after-other|fails-alone|timeout-after-[1-9][0-9]*s|inconclusive:(skip|rc-124|rc-142|kill-137|kill-143|unsupported|decoy|unrunnable))$/;
const EXITS = ["", "124", "1"];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-live-batch-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// The old reading: rtb_branch_run_one over every row, with rtb_exec_one stubbed to the row's outputs.
const DRIVER = [
  "set -u",
  "R=\"$1\" IN=\"$2\" LOGDIR=\"$3\"",
  "for l in ledger timeout worktree exec branch; do . \"$R/bin/lib/run-tests-baseline-$l.sh\" || exit 98; done",
  "RTB_EXEC_SEQ=0",
  "rtb_exec_one() {",
  "  RTB_EXEC_SEQ=$((RTB_EXEC_SEQ + 1))",
  "  [ \"$X_RCODE\" = 2 ] && return 2",
  "  RTB_EXEC_RC=\"$X_RC\" RTB_EXEC_STATE=\"$X_ST\" RTB_EXEC_TIMEDOUT=\"$X_TO\" RTB_EXEC_UNSUPPORTED=\"$X_US\"",
  "  RTB_EXEC_DECOY=\"$X_DC\" RTB_EXEC_UNRUNNABLE=\"$X_UR\"",
  "  : >\"$4/$RTB_EXEC_SEQ.err\"",
  "  [ \"$X_LK\" -ge 1 ] && printf '%s\\n' \"$G_LINE\" >>\"$4/$RTB_EXEC_SEQ.err\"",
  "  [ \"$X_LK\" -ge 2 ] && printf '%s\\n' \"$D_LINE\" >>\"$4/$RTB_EXEC_SEQ.err\"",
  "  return 0",
  "}",
  "while IFS=$'\\t' read -r id X_RCODE X_RC X_ST X_TO X_US X_DC X_UR X_LK ex; do",
  "  [ \"$X_RC\" = _ ] && X_RC=''",
  "  [ \"$X_ST\" = _ ] && X_ST=''",
  "  [ \"$ex\" = _ ] && ex=''",
  "  rc=0",
  "  rtb_branch_run_one /nonexistent tests/x.sh 60 \"$LOGDIR\" \"$ex\" || rc=$?",
  "  printf '%s\\t%s\\t%s\\n' \"$id\" \"$rc\" \"$RTB_BRANCH_RESULT\"",
  "done <\"$IN\"",
].join("\n");

let oracleCache;
function oracle() {
  if (oracleCache) return oracleCache;
  const rows = [];
  const u = (v) => (v === "" ? "_" : v);
  for (const { e, lines } of declaredExecProduct()) {
    for (const ex of EXITS) {
      rows.push({ e, lines, ex, tsv: [rows.length, e.returnCode, u(e.RTB_EXEC_RC), u(e.RTB_EXEC_STATE), e.RTB_EXEC_TIMEDOUT,
        e.RTB_EXEC_UNSUPPORTED, e.RTB_EXEC_DECOY, e.RTB_EXEC_UNRUNNABLE, lines.length, u(ex)].join("\t") });
    }
  }
  const dir = fs.mkdtempSync(path.join(TMP, "oracle-"));
  fs.mkdirSync(path.join(dir, "logs"));
  fs.writeFileSync(path.join(dir, "driver.sh"), `${DRIVER}\n`);
  fs.writeFileSync(path.join(dir, "in.tsv"), `${rows.map((r) => r.tsv).join("\n")}\n`);
  const r = spawnSync("bash", [fwd(path.join(dir, "driver.sh")), fwd(ROOT), fwd(path.join(dir, "in.tsv")), fwd(path.join(dir, "logs"))], {
    encoding: "utf8", timeout: 50000, maxBuffer: 64 * 1024 * 1024,
    env: Object.assign({}, process.env, { G_LINE: GUARD, D_LINE: DECOY_LINE, RUN_ALL_CACHE_DIR: fwd(path.join(dir, "cache")) }) });
  assert.equal(r.status, 0, `the oracle driver ran: status=${r.status} stderr=${r.stderr}`);
  const out = r.stdout.split("\n").filter(Boolean).map((l) => l.split("\t"));
  assert.equal(out.length, rows.length, "one oracle line per row");
  for (const [id, rc, res] of out) Object.assign(rows[Number(id)], { rc: Number(rc), old: res || "" });
  oracleCache = rows;
  return rows;
}

// Plan C4, record 6: a non-empty state the parser maps to ?/? (the state string is not kept).
const isRecord6 = (row, side) => side.termination === "?" && row.e.RTB_EXEC_STATE !== "" && row.e.RTB_EXEC_DECOY !== "1";
// Decoy + unrunnable with a guard-only hit: the parser drops STATE here, so one side maps to one word.
// Plan C4 keeps rtb_branch_guard_only_fail (STATE=FAIL -> unrunnable) in the shell, ahead of vocabulary.js;
// vocabulary.js is therefore pinned to the word the shell falls through to: inconclusive:decoy.
const isGuardOnlyUnrunnable = (side) => side.termination === "unrunnable" && side.hitKind === "command-guard-hit-only";
const exceptionWord = (row) => (row.e.RTB_EXEC_STATE === "FAIL" ? "inconclusive:unrunnable" : "inconclusive:decoy");
const GUARD_ONLY_VOCAB_WORD = "inconclusive:decoy";

caseBegin("LB-vocab-oracle-premise", "bin/lib/run-tests-baseline-comparison-side-result.js");
test("LB-premise: outside record 6 the old cache word is a function of (parser output, recorded exit)", () => {
  const seen = new Map();
  const clashes = [];
  for (const row of oracle()) {
    const side = P().parseComparisonSideResult(row.e, row.lines);
    if (row.rc === 0) assert.match(row.old, BRANCH_RESULTS_RE, `row ${row.tsv}: old word in the cache vocabulary`);
    if (isRecord6(row, side)) {
      assert.equal(row.rc === 0 ? row.old : "inconclusive:skip", "inconclusive:skip", `record 6 row ${row.tsv}: the old reading is skip`);
      continue;
    }
    if (isGuardOnlyUnrunnable(side)) {
      assert.equal(row.old, exceptionWord(row), `guard-only unrunnable row ${row.tsv}: old word follows STATE=FAIL`);
      continue;
    }
    const k = `${key(side)}|${row.ex}`;
    const word = row.rc === 0 ? row.old : null;
    const prev = seen.get(k);
    if (prev && prev.word !== word) clashes.push(`${k}: ${prev.word} (${prev.tsv}) vs ${word} (${row.tsv})`);
    if (!prev) seen.set(k, { word, tsv: row.tsv });
  }
  assert.deepEqual(clashes.slice(0, 10), [], `${clashes.length} parser outputs read two old words`);
});
caseEnd();

caseBegin("LB-vocab-matches-old", "bin/lib/run-tests-baseline-live/vocabulary.js");
test("LB-vocab: branchCacheResult equals the old reading over the declared domain x recorded exit", () => {
  const V = require(path.join(LIVE_DIR, "vocabulary.js"));
  assert.equal(typeof V.branchCacheResult, "function", "vocabulary.js exports branchCacheResult");
  let compared = 0;
  let guardOnly = 0;
  for (const row of oracle()) {
    const side = P().parseComparisonSideResult(row.e, row.lines);
    if (isRecord6(row, side)) continue;
    const got = V.branchCacheResult(side, row.ex);
    if (isGuardOnlyUnrunnable(side)) {
      // Pinned: the same word whatever STATE was; the STATE=FAIL rows take the shell's guard-only word instead.
      assert.equal(got, row.rc === 0 ? GUARD_ONLY_VOCAB_WORD : null, `guard-only unrunnable row ${row.tsv}`);
      if (row.rc === 0 && row.e.RTB_EXEC_STATE !== "FAIL") assert.equal(got, row.old, `guard-only row ${row.tsv}: equals the old word`);
      guardOnly += 1;
      continue;
    }
    if (row.rc === 0) {
      assert.equal(got, row.old, `row ${row.tsv}: ${JSON.stringify(side)}`);
      assert.match(got, BRANCH_RESULTS_RE, `row ${row.tsv}: the word is in RTB_BRANCH_RESULTS_RE`);
    } else {
      assert.equal(got, null, `row ${row.tsv}: the old path caches nothing (rc ${row.rc})`);
    }
    compared += 1;
  }
  assert.ok(compared > 7000, `the whole domain was compared (${compared})`);
  assert.ok(guardOnly > 0, `the guard-only unrunnable inputs were reached (${guardOnly})`);
});
caseEnd();

// (c) Fixture result dirs: cases.tsv `seq\tstate\tname`, fail-details.tsv `seq\tname\tdetail`.
function resDir(name, side) {
  const d = path.join(TMP, "res", name);
  if (!side) return d;
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "cases.tsv"), side.cases.map((c) => `${c.join("\t")}\n`).join(""));
  fs.writeFileSync(path.join(d, "fail-details.tsv"), side.details.map((c) => `${c.join("\t")}\n`).join(""));
  return d;
}
const S = (cases, details) => ({ cases, details });
const SCENARIOS = [
  ["same", S([["1", "FAIL", "a"]], [["1", "a", "boom"]]), S([["1", "FAIL", "a"]], [["1", "a", "boom"]])],
  ["new", S([["1", "FAIL", "a"]], [["1", "a", "boom"]]), S([["1", "FAIL", "a"]], [["1", "a", "boom"], ["1", "a", "bang"]])],
  ["no-records", S([], []), S([], [])],
  ["branch-missing", S([["1", "FAIL", "a"]], [["1", "a", "boom"]]), S([], [])],
  ["base-missing", S([], []), S([["1", "FAIL", "a"]], [["1", "a", "boom"]])],
  ["interrupted-missing", S([["1", "FAIL", "a"]], [["1", "a", "boom"]]), S([["1", "FAIL", "b"]], [["1", "b", "boom"]])],
  ["open-at-end", S([["1", "FAIL", "a"]], []), S([["1", "OPEN", "a"]], [])],
  ["root-path-normalized", S([["1", "FAIL", "a"]], [["1", "a", "at /base/wt/x.sh:3"]]),
    S([["1", "FAIL", "a"]], [["1", "a", `at ${fwd(ROOT)}/x.sh:3`]])],
  ["branch-dir-absent", S([["1", "FAIL", "a"]], [["1", "a", "boom"]]), null],
];

function compareCli(baseRes, branchRes, end, map) {
  const r = spawnSync(process.execPath, [COMPARE_JS, "--base-res", baseRes, "--branch-res", branchRes, "--file", "tests/x.sh",
    "--rename-map", map, "--root", ROOT, "--base-wt", path.join(TMP, "base-wt"), "--branch-end", end], { encoding: "utf8", timeout: 30000 });
  const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT\t"));
  assert.ok(line, `the comparer printed RESULT: ${r.stdout} ${r.stderr}`);
  const [, verdict, count, head, fpBase, fpBranch] = line.split("\t");
  return { verdict, count: Number(count), head: JSON.parse(head), fpBase, fpBranch };
}

caseBegin("LB-table1-matches-rtb-compare", "bin/lib/run-tests-baseline-live/table1.js");
test("LB-table1: caseComparison's normal and interrupted readings equal the comparer's RESULT on fixtures", () => {
  const T = require(path.join(LIVE_DIR, "table1.js"));
  const { makeNormalizer } = require(path.join(ROOT, "bin", "lib", "run-tests-baseline-compare", "normalize.js"));
  assert.equal(typeof T.caseComparison, "function", "table1.js exports caseComparison");
  const map = path.join(TMP, "rename-map.tsv");
  fs.writeFileSync(map, "");
  const opts = { normalize: makeNormalizer({ root: ROOT, baseWt: path.join(TMP, "base-wt") }), renames: [] };
  for (const [name, base, branch] of SCENARIOS) {
    const baseRes = resDir(`${name}-base`, base);
    const branchRes = resDir(`${name}-branch`, branch);
    const { fields, full } = T.caseComparison({ resDir: branchRes }, { resDir: baseRes }, opts);
    for (const [field, end] of [["branchRecordsAsNormal", "normal"], ["branchRecordsAsInterrupted", "interrupted"]]) {
      const want = compareCli(baseRes, branchRes, end, map);
      assert.equal(fields[field], want.verdict, `${name} ${end}: verdict`);
      assert.equal(full[field].count, want.count, `${name} ${end}: count`);
      assert.deepEqual(full[field].head, want.head, `${name} ${end}: head`);
      assert.equal(full[field].fpBase, want.fpBase, `${name} ${end}: fpBase`);
      assert.equal(full[field].fpBranch, want.fpBranch, `${name} ${end}: fpBranch`);
    }
    assert.equal(fields.branchRecordsIgnored, compareCli(baseRes, resDir(`${name}-none`), "normal", map).verdict,
      `${name}: branch records ignored reads as an absent branch dir`);
  }
});
caseEnd();
