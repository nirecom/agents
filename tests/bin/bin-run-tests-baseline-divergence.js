#!/usr/bin/env node
"use strict";
// Tests: bin/run-tests-baseline-divergence
// Tags: TL2, bin, run-tests-baseline, decide-shadow, divergence, scope:issue-specific
// #3071 C2 — the divergence log collector: reads v1 and v2 logs together, decodes the escaped path columns,
// maps groups to layers (i/iii->2, ii->3, iv->4, v1 -> unknown), filters by --days, and --check exits 1 unless
// every run in the window has unrecorded=0 and a SUMMARY line, and the old-vs-decide runs alone give 20+ runs,
// one COMPARED in each of groups i-iv and an oldest run at least <days>-1 days old. The default dir is
// RUN_ALL_CACHE_DIR, else HOME/.claude/run-all (+ baseline/decide-shadow).
//   node bin/run-tests-baseline-divergence [--dir <dir>] [--days N] [--check]; exit 0 / 1; the unrecorded
//   list prints each path decoded; a window holding v1 COMPARED lines names the layer "unknown".
// TL3 gap: logs written by real CLI runs over 30 days are not reproduced; fixtures stand in for them.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "run-tests-baseline-divergence");
const D = () => require(path.join(ROOT, "bin", "lib", "run-tests-baseline-decide.js"));
const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;
const HEADER = "# run-tests-baseline decide shadow v1";
const BR = JSON.stringify({ verdict: "FAIL", termination: "completed", exitCode: 1, hitKind: "none" });

// One row id per group, read from the table (never listed by hand).
function idOf(group) {
  const row = D().DECIDE_ROWS.find((r) => r.group === group);
  assert.ok(row, `the table has a row of group ${group}`);
  return row.id;
}

// compared(rel, result, rowId|null) — a COMPARED line; null rowId gives the 9-column v1 form.
function compared(rel, result, rowId) {
  const cols = ["COMPARED", rel, "broken", "passes-at-base", "broken", "passes-at-base", result, BR, "null"];
  return (rowId ? [...cols, rowId] : cols).join("\t");
}

// The evidence span asks for an oldest run <= now-(days-1) days; read.js keeps runs >= now-days days. OLD sits
// an hour inside that one-day slot (the CLI's now is a few seconds after NOW), so no second drift flips it.
const MARGIN = 3600;
const oldFor = (days) => NOW - (days - 1) * DAY - MARGIN;
const OLD = oldFor(30);

// writeLog(dir, n, { epoch, v1, direction, summary, body }) — one log file as the shadow writes it:
// header, RUN, body, SUMMARY (summary:false drops the SUMMARY line).
function writeLog(dir, n, opts) {
  const o = Object.assign({ epoch: NOW - 60, v1: false, direction: "old-vs-decide", summary: true, body: [] }, opts);
  const run = ["RUN", o.epoch, `head${n}`, "b2"].concat(o.v1 ? [] : ["format=v2", `direction=${o.direction}`]).join("\t");
  const cmp = o.body.filter((l) => l.startsWith("COMPARED\t")).length;
  const summary = ["SUMMARY", `compared=${cmp}`, "matched=0", "recorded=0", "unrecorded=0",
    `no_comparison=${o.body.length - cmp}`, "skipped=-", "elapsed_ms=1"].join("\t");
  const f = path.join(dir, `divergence-host-${o.epoch}-${n}.tsv`);
  fs.writeFileSync(f, `${[HEADER, run, ...o.body].concat(o.summary ? [summary] : []).join("\n")}\n`);
  fs.utimesSync(f, o.epoch, o.epoch);
}

// A window that passes --check: `runs` v2 RUN lines of `direction` (old-vs-decide), one matched COMPARED of
// each group spread over them, the first run at `oldest` (OLD) and the rest a minute ago.
function goodWindow(dir, runs = 20, extra = {}) {
  const groups = extra.groups || ["i", "ii", "iii", "iv"];
  const direction = extra.direction || "old-vs-decide";
  const oldest = extra.oldest === undefined ? OLD : extra.oldest;
  for (let n = 0; n < runs; n += 1) {
    const body = n < groups.length ? [compared(`tests/bin/g${n}.sh`, "match", idOf(groups[n]))] : [];
    writeLog(dir, n, { body, direction, epoch: n === 0 ? oldest : NOW - 60 });
  }
}

function run(dir, args = []) {
  const r = spawnSync(process.execPath, [CLI, "--dir", dir, ...args], { encoding: "utf8", timeout: 30000, cwd: dir });
  assert.ok(fs.existsSync(CLI), `the collector exists: ${CLI}`);
  return r;
}

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rtb-divergence-"));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

caseBegin("DV-check-passes", "bin/run-tests-baseline-divergence");
test("DV-check-ok: unrecorded=0, 20 RUN lines and COMPARED in every group -> --check exit 0", () => withDir((dir) => {
  goodWindow(dir);
  const r = run(dir, ["--check"]);
  assert.equal(r.status, 0, `exit 0: stdout=${r.stdout} stderr=${r.stderr}`);
  const plain = run(dir);
  assert.equal(plain.status, 0, `without --check the report exits 0: ${plain.stderr}`);
}));
caseEnd();

caseBegin("DV-check-fails", "bin/run-tests-baseline-divergence");
test("DV-check-ng: each of the three conditions alone makes --check exit 1 (and the report alone still exits 0)", () => {
  const cases = [
    { name: "19 RUN lines", build: (dir) => goodWindow(dir, 19) },
    { name: "one unrecorded row", build: (dir) => { goodWindow(dir); writeLog(dir, 99, { body: [compared("tests/bin/u.sh", "unrecorded", idOf("iv"))] }); } },
    { name: "no COMPARED in group iv", build: (dir) => goodWindow(dir, 20, { groups: ["i", "ii", "iii"] }) },
    { name: "no COMPARED in group i", build: (dir) => goodWindow(dir, 20, { groups: ["ii", "iii", "iv"] }) },
    { name: "group iv only as v1 lines (layer unknown)", build: (dir) => {
      goodWindow(dir, 20, { groups: ["i", "ii", "iii"] });
      writeLog(dir, 98, { v1: true, body: [compared("tests/bin/v1.sh", "match", null)] });
    } },
    { name: "only NO_COMPARISON lines", build: (dir) => {
      for (let n = 0; n < 20; n += 1) writeLog(dir, n, { body: ["NO_COMPARISON\ttests/bin/n.sh\toutside-decide"] });
    } },
    { name: "empty directory", build: () => {} },
  ];
  for (const c of cases) {
    withDir((dir) => {
      c.build(dir);
      const r = run(dir, ["--check"]);
      assert.equal(r.status, 1, `${c.name}: --check exit 1: stdout=${r.stdout} stderr=${r.stderr}`);
      assert.equal(run(dir).status, 0, `${c.name}: the report without --check exits 0`);
    });
  }
});
caseEnd();

caseBegin("DV-recorded-is-not-unrecorded", "bin/run-tests-baseline-divergence");
test("DV-recorded: recorded:<id> rows count as recorded, so a window with them still passes --check", () => withDir((dir) => {
  goodWindow(dir);
  writeLog(dir, 97, { body: [compared("tests/bin/r.sh", "recorded:discrepancy-3", idOf("ii"))] });
  const r = run(dir, ["--check"]);
  assert.equal(r.status, 0, `exit 0: stdout=${r.stdout} stderr=${r.stderr}`);
}));
caseEnd();

caseBegin("DV-v1-v2-mixed-decode", "bin/run-tests-baseline-divergence");
test("DV-decode: v1 and v2 logs read together; the unrecorded list shows tab / LF / backslash paths decoded", () => withDir((dir) => {
  const raws = ["tests/bin/a\tb.sh", "tests/bin/c\nd.sh", "tests/bin/e\\f.sh"];
  const esc = (p) => p.replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n");
  writeLog(dir, 1, { v1: true, body: [compared(esc(raws[0]), "unrecorded", null)] });
  writeLog(dir, 2, { body: [compared(esc(raws[1]), "unrecorded", idOf("iv")), compared(esc(raws[2]), "unrecorded", idOf("i"))] });
  const r = run(dir);
  assert.equal(r.status, 0, `the report exits 0: stderr=${r.stderr}`);
  for (const raw of raws) assert.ok(r.stdout.includes(raw), `decoded path ${JSON.stringify(raw)} listed: ${JSON.stringify(r.stdout)}`);
  assert.match(r.stdout, /unknown/, "the v1 COMPARED line is counted under layer unknown");
  assert.equal(run(dir, ["--check"]).status, 1, "unrecorded rows fail --check");
}));
caseEnd();

caseBegin("DV-days-window", "bin/run-tests-baseline-divergence");
test("DV-days: RUN lines older than --days (default 30) leave the window; a longer window takes them back", () => withDir((dir) => {
  goodWindow(dir, 19);
  // 59 days + MARGIN old: outside 30 days, and old enough to be the evidence span of --days 60.
  writeLog(dir, 50, { epoch: oldFor(60) });
  assert.equal(run(dir, ["--check"]).status, 1, "default 30 days: the 59-day-old RUN is out, 19 remain");
  assert.equal(run(dir, ["--check", "--days", "30"]).status, 1, "--days 30 explicitly: same");
  assert.equal(run(dir, ["--check", "--days", "60"]).status, 0, "--days 60: the old RUN is back, 20 lines spanning 59+ days");
  const r = run(dir, ["--days", "60"]);
  assert.match(r.stdout, /^RUN runs=20 /m, `--days 60 reads 20 runs: ${r.stdout}`);
  assert.match(run(dir).stdout, /^RUN runs=19 /m, "the default window reads 19 runs");
  writeLog(dir, 51, { epoch: oldFor(60), body: [compared("tests/bin/old.sh", "unrecorded", idOf("iv"))] });
  assert.equal(run(dir, ["--check"]).status, 1, "default window: still 19 RUN lines");
  assert.equal(run(dir, ["--check", "--days", "60"]).status, 1, "--days 60 now also takes in the old unrecorded row");
}));
test("DV-days-out-of-window: a run older than --days is not read at all, even as the oldest evidence", () => withDir((dir) => {
  goodWindow(dir, 20, { oldest: NOW - 30 * DAY - MARGIN });
  const r = run(dir, ["--check"]);
  assert.equal(r.status, 1, `the 30-day+ run leaves the window (19 runs, no span): ${r.stdout}`);
  assert.match(r.stdout, /^RUN runs=19 /m, r.stdout);
}));
caseEnd();

// #3071 C2 step 3 aggregates. Provisional contract (layout is unfixed): one stdout line per layer names it
// ("layer 2") with match=N recorded=N unrecorded=N; one line per NO_COMPARISON reason names it with =N or :N;
// a line names RUN with the RUN count and the SUMMARY count; a RUN/SUMMARY mismatch prints a warning (or error).
function lineWith(out, re) { return out.split("\n").find((l) => re.test(l)) || ""; }
function countOf(line, key) { const m = new RegExp(`\\b(?:${key})\\s*[=:]\\s*(\\d+)`, "i").exec(line); return m ? Number(m[1]) : null; }
function writeExact(dir, n, body, withSummary = true) {
  const cmp = body.filter((l) => l.startsWith("COMPARED\t"));
  const k = (p) => cmp.filter((l) => p(l.split("\t")[6])).length;
  const summary = ["SUMMARY", `compared=${cmp.length}`, `matched=${k((r) => r === "match")}`,
    `recorded=${k((r) => r.startsWith("recorded:"))}`, `unrecorded=${k((r) => r === "unrecorded")}`,
    `no_comparison=${body.length - cmp.length}`, "skipped=-", "elapsed_ms=1"].join("\t");
  const run = ["RUN", NOW - 60, `head${n}`, "b2", "format=v2", "direction=old-vs-decide"].join("\t");
  const lines = [HEADER, run, ...body].concat(withSummary ? [summary] : []);
  fs.writeFileSync(path.join(dir, `divergence-host-${NOW - 60}-${n}.tsv`), `${lines.join("\n")}\n`);
}
function aggregateFixture(dir, withSummaryOnLast) {
  writeExact(dir, 1, [compared("tests/bin/a.sh", "match", idOf("i")), compared("tests/bin/b.sh", "match", idOf("iii")),
    compared("tests/bin/c.sh", "unrecorded", idOf("i")), "NO_COMPARISON\ttests/bin/n1.sh\tbudget-short"]);
  writeExact(dir, 2, [compared("tests/bin/d.sh", "recorded:discrepancy-3", idOf("ii")), compared("tests/bin/e.sh", "match", idOf("ii")),
    "NO_COMPARISON\ttests/bin/n2.sh\toutside-decide"]);
  writeExact(dir, 3, ["NO_COMPARISON\ttests/bin/n3.sh\tbudget-short"], withSummaryOnLast);
}

caseBegin("DV-aggregate-counts", "bin/run-tests-baseline-divergence");
test("DV-aggregate: per-layer match/recorded/unrecorded, per-reason NO_COMPARISON and RUN vs SUMMARY counts are exact", () => withDir((dir) => {
  aggregateFixture(dir, true);
  const r = run(dir);
  assert.equal(r.status, 0, `the report exits 0: stderr=${r.stderr}`);
  const want = { 2: { match: 2, recorded: 0, unrecorded: 1 }, 3: { match: 1, recorded: 1, unrecorded: 0 } };
  for (const [layer, counts] of Object.entries(want)) {
    const line = lineWith(r.stdout, new RegExp(`layer\\s*${layer}\\b`));
    for (const [key, n] of Object.entries(counts)) assert.equal(countOf(line, key), n, `layer ${layer} ${key}: line [${line}] out=${r.stdout}`);
  }
  for (const [reason, n] of [["budget-short", 2], ["outside-decide", 1]]) {
    assert.equal(countOf(lineWith(r.stdout, new RegExp(reason)), reason), n, `NO_COMPARISON ${reason}=${n}: out=${r.stdout}`);
  }
  const runLine = lineWith(r.stdout, /\bRUN\b/i);
  assert.equal(countOf(runLine, "RUN|runs"), 3, `RUN count 3: [${runLine}]`);
  assert.equal(countOf(runLine, "SUMMARY|summaries|summary"), 3, `SUMMARY count 3: [${runLine}]`);
  assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /mismatch|warn/i, "matching counts print no warning");
}));
test("DV-aggregate-mismatch: a RUN line with no SUMMARY line prints the two counts and a warning", () => withDir((dir) => {
  aggregateFixture(dir, false);
  const r = run(dir);
  const runLine = lineWith(r.stdout, /\bRUN\b/i);
  assert.equal(countOf(runLine, "RUN|runs"), 3, `RUN count 3: [${runLine}]`);
  assert.equal(countOf(runLine, "SUMMARY|summaries|summary"), 2, `SUMMARY count 2: [${runLine}]`);
  assert.match(`${r.stdout}\n${r.stderr}`, /mismatch|warn|error/i, `the mismatch is reported: out=${r.stdout} err=${r.stderr}`);
}));
caseEnd();

caseBegin("DV-ignores-other-files", "bin/run-tests-baseline-divergence");
test("DV-glob: only divergence-*.tsv files are read", () => withDir((dir) => {
  goodWindow(dir);
  fs.writeFileSync(path.join(dir, "other.tsv"), `${compared("tests/bin/x.sh", "unrecorded", idOf("iv"))}\n`);
  fs.writeFileSync(path.join(dir, "divergence-x.txt"), `${compared("tests/bin/y.sh", "unrecorded", idOf("iv"))}\n`);
  assert.equal(run(dir, ["--check"]).status, 0, "rows outside divergence-*.tsv do not count");
}));
caseEnd();

// #3071 C7 fix: only old-vs-decide runs are evidence (runs, groups, span); unrecorded and SUMMARY hold over all runs.
caseBegin("DV-evidence-direction", "bin/run-tests-baseline-divergence");
test("DV-direction: decide-vs-old runs alone never satisfy --check; their unrecorded rows still fail it", () => {
  const cases = [
    { name: "decide-vs-old only", want: 1, unmet: /old-vs-decide runs=0 .*group i: no old-vs-decide.*oldest old-vs-decide run=-/s,
      build: (dir) => goodWindow(dir, 20, { direction: "decide-vs-old" }) },
    { name: "19 old-vs-decide + 1 decide-vs-old", want: 1, unmet: /old-vs-decide runs=19 /,
      build: (dir) => { goodWindow(dir, 19); writeLog(dir, 90, { direction: "decide-vs-old" }); } },
    { name: "group iv only in a decide-vs-old run", want: 1, unmet: /group iv: no old-vs-decide COMPARED row/,
      build: (dir) => {
        goodWindow(dir, 20, { groups: ["i", "ii", "iii"] });
        writeLog(dir, 91, { direction: "decide-vs-old", body: [compared("tests/bin/iv.sh", "match", idOf("iv"))] });
      } },
    { name: "span only from a decide-vs-old run", want: 1, unmet: /oldest old-vs-decide run=\d+ /,
      build: (dir) => { goodWindow(dir, 20, { oldest: NOW - 60 }); writeLog(dir, 92, { direction: "decide-vs-old", epoch: OLD }); } },
    { name: "unrecorded row in a decide-vs-old run", want: 1, unmet: /unrecorded=1 \(want 0\)/,
      build: (dir) => {
        goodWindow(dir);
        writeLog(dir, 93, { direction: "decide-vs-old", body: [compared("tests/bin/u.sh", "unrecorded", idOf("ii"))] });
      } },
    { name: "control: old-vs-decide evidence plus matched decide-vs-old runs", want: 0, unmet: null,
      build: (dir) => { goodWindow(dir); writeLog(dir, 94, { direction: "decide-vs-old", body: [compared("tests/bin/m.sh", "match", idOf("iv"))] }); } },
  ];
  for (const c of cases) {
    withDir((dir) => {
      c.build(dir);
      const r = run(dir, ["--check"]);
      assert.equal(r.status, c.want, `${c.name}: --check exit ${c.want}: stdout=${r.stdout} stderr=${r.stderr}`);
      if (c.unmet) assert.match(r.stdout, c.unmet, `${c.name}: unmet line: ${r.stdout}`);
      else assert.doesNotMatch(r.stdout, /check: unmet/, `${c.name}: nothing unmet`);
    });
  }
});
caseEnd();

caseBegin("DV-evidence-span", "bin/run-tests-baseline-divergence");
test("DV-span: the oldest old-vs-decide run must be at least <days>-1 days old (an hour on each side)", () => {
  for (const [name, days, oldest, want] of [
    ["30 days: 29d - 1h old", 30, NOW - 29 * DAY + MARGIN, 1],
    ["30 days: 29d + 1h old", 30, NOW - 29 * DAY - MARGIN, 0],
    ["10 days: 9d - 1h old", 10, NOW - 9 * DAY + MARGIN, 1],
    ["10 days: 9d + 1h old", 10, NOW - 9 * DAY - MARGIN, 0],
    ["30 days: every run a minute old", 30, NOW - 60, 1],
  ]) {
    withDir((dir) => {
      goodWindow(dir, 20, { oldest });
      const r = run(dir, ["--check", "--days", String(days)]);
      assert.equal(r.status, want, `${name}: --check exit ${want}: stdout=${r.stdout}`);
      if (want === 1) assert.match(r.stdout, /check: unmet oldest old-vs-decide run=/, `${name}: the span is the unmet line`);
    });
  }
});
caseEnd();

caseBegin("DV-summary-required", "bin/run-tests-baseline-divergence");
test("DV-summary: one run in the window without its SUMMARY line fails --check, whatever its direction", () => {
  for (const direction of ["old-vs-decide", "decide-vs-old"]) {
    withDir((dir) => {
      goodWindow(dir);
      writeLog(dir, 95, { direction, summary: false });
      const r = run(dir, ["--check"]);
      assert.equal(r.status, 1, `${direction}: --check exit 1: stdout=${r.stdout}`);
      assert.match(r.stdout, /check: unmet summary=20 \(want 21/, `${direction}: the summary line is unmet: ${r.stdout}`);
    });
  }
});
caseEnd();

// The default dir: RUN_ALL_CACHE_DIR when set, else HOME/.claude/run-all. HOME and USERPROFILE point at temp, so
// the real home is neither read nor written.
caseBegin("DV-default-dir", "bin/run-tests-baseline-divergence");
test("DV-default-dir: HOME/.claude/run-all is read when RUN_ALL_CACHE_DIR is unset; a set RUN_ALL_CACHE_DIR wins", () => withDir((tmp) => {
  const home = path.join(tmp, "home");
  const cache = path.join(tmp, "cache");
  const homeLogs = path.join(home, ".claude", "run-all", "baseline", "decide-shadow");
  const cacheLogs = path.join(cache, "baseline", "decide-shadow");
  fs.mkdirSync(homeLogs, { recursive: true });
  fs.mkdirSync(cacheLogs, { recursive: true });
  const bare = (extraEnv) => {
    const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home }, extraEnv);
    if (!("RUN_ALL_CACHE_DIR" in extraEnv)) delete env.RUN_ALL_CACHE_DIR;
    return spawnSync(process.execPath, [CLI, "--check"], { encoding: "utf8", timeout: 30000, cwd: tmp, env });
  };
  goodWindow(homeLogs);
  const fromHome = bare({});
  assert.equal(fromHome.status, 0, `unset RUN_ALL_CACHE_DIR reads HOME: ${fromHome.stdout} ${fromHome.stderr}`);
  assert.match(fromHome.stdout, /^RUN runs=20 /m, fromHome.stdout);
  const fromCache = bare({ RUN_ALL_CACHE_DIR: cache });
  assert.equal(fromCache.status, 1, `a set RUN_ALL_CACHE_DIR (empty) wins over HOME: ${fromCache.stdout}`);
  assert.match(fromCache.stdout, /^RUN runs=0 /m, fromCache.stdout);
  goodWindow(cacheLogs);
  writeLog(homeLogs, 96, { body: [compared("tests/bin/u.sh", "unrecorded", idOf("i"))] });
  assert.equal(bare({ RUN_ALL_CACHE_DIR: cache }).status, 0, "RUN_ALL_CACHE_DIR's good window, HOME's unrecorded row unread");
  assert.equal(bare({}).status, 1, "control: HOME now holds the unrecorded row");
}));
caseEnd();
