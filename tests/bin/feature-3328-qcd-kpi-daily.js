"use strict";
// Tests: bin/lib/qcd-kpi/daily/sources.js, bin/lib/qcd-kpi/daily/day.js, bin/lib/qcd-kpi/daily/sources-gh.js, bin/lib/qcd-kpi/daily/sources-session.js, bin/lib/qcd-kpi/daily/store.js, bin/lib/qcd-kpi/daily/backfill.js, bin/lib/qcd-kpi/cli.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3328, daily-series, backfill, store, malformed-input, boundary, issue-3333, c-rct
// #3328 S8/S9: the daily series (fixture gh / git stubs), the daily store and QCD-KPI backfill, and the
// `qcd-kpi backfill` usage errors. The cases live in ./feature-3328-qcd-kpi-daily/ (Pattern A); this entry only
// wraps each exported case function in caseBegin/caseEnd. Every root is pinned to a temp dir by the world.
// TL3 gap: live gh / git history and the nightly job registration — both need the real repo and network.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const F = require("./feature-3228-qcd-kpi/fixture");

const restore = isolate(); // before the world, which pins its own state roots
const D = require("./feature-3328-qcd-kpi-daily/world");
after(() => { restore(); D.W.cleanup(); });
const SRC = require("./feature-3328-qcd-kpi-daily/sources-cases")();
const ST = require("./feature-3328-qcd-kpi-daily/store-cases")();
const BF = require("./feature-3328-qcd-kpi-daily/backfill-cases")();
const DB = require("./feature-3328-qcd-kpi-daily/day-boundary-cases")();
const RCT = require("./feature-3328-qcd-kpi-daily/c-rct-cases")();

caseBegin("daily-series-catalog", "bin/lib/qcd-kpi/daily/sources.js");
SRC.seriesCatalog();
caseEnd();
caseBegin("daily-series-d-ois", "bin/lib/qcd-kpi/daily/sources.js");
SRC.dOisInOut();
caseEnd();
caseBegin("daily-series-q-xfd", "bin/lib/qcd-kpi/daily/sources.js");
SRC.qXfdInOut();
caseEnd();
caseBegin("daily-series-event-day", "bin/lib/qcd-kpi/daily/sources.js");
SRC.eventDayCounts();
caseEnd();
caseBegin("daily-series-median-and-split", "bin/lib/qcd-kpi/daily/sources.js");
SRC.medianAndSplit();
caseEnd();
caseBegin("daily-series-gh-day-values", "bin/lib/qcd-kpi/daily/sources-gh.js");
SRC.ghDaySeries();
caseEnd();
caseBegin("daily-series-session-day-values", "bin/lib/qcd-kpi/daily/sources-session.js");
SRC.sessionDaySeries();
caseEnd();
caseBegin("daily-day-helpers", "bin/lib/qcd-kpi/daily/day.js");
SRC.dayHelpers();
caseEnd();
caseBegin("daily-gh-query", "bin/lib/qcd-kpi/daily/sources-gh.js");
SRC.ghQuery();
caseEnd();
caseBegin("daily-gh-local-day-boundary", "bin/lib/qcd-kpi/daily/sources-gh.js");
DB.ghBoundary();
caseEnd();
caseBegin("daily-gh-search-margin", "bin/lib/qcd-kpi/daily/sources-gh.js");
DB.searchMargin();
caseEnd();
caseBegin("daily-session-local-day-boundary", "bin/lib/qcd-kpi/daily/sources-session.js");
DB.sessionBoundary();
caseEnd();
caseBegin("daily-session-end-day", "bin/lib/qcd-kpi/daily/sources-session.js");
DB.sessionEndDay();
caseEnd();
caseBegin("daily-c-rct-day-values", "bin/lib/qcd-kpi/daily/sources-session.js");
RCT.dayValues();
caseEnd();
caseBegin("daily-c-rct-restorable", "bin/lib/qcd-kpi/daily/sources.js");
RCT.restorable();
caseEnd();

caseBegin("daily-store-last-row", "bin/lib/qcd-kpi/daily/store.js");
ST.appendAndLastWins();
caseEnd();
caseBegin("daily-store-compaction", "bin/lib/qcd-kpi/daily/store.js");
ST.compaction();
caseEnd();
caseBegin("daily-store-no-rotation", "bin/lib/qcd-kpi/daily/store.js");
ST.noRotation();
caseEnd();

caseBegin("backfill-empty-store", "bin/lib/qcd-kpi/daily/backfill.js");
BF.emptyStoreAndRange();
caseEnd();
caseBegin("backfill-gaps-and-recompute", "bin/lib/qcd-kpi/daily/backfill.js");
BF.gapsAndRecompute();
caseEnd();
caseBegin("backfill-range-flags", "bin/lib/qcd-kpi/daily/backfill.js");
BF.rangeFlags();
caseEnd();
caseBegin("backfill-failure-and-unrestorable", "bin/lib/qcd-kpi/daily/backfill.js");
BF.failureAndUnrestorable();
caseEnd();
caseBegin("backfill-spike-file", "bin/lib/qcd-kpi/daily/backfill.js");
BF.spikeFile();
caseEnd();

// cli(args) -> {status, stdout, stderr}; runs bin/qcd-kpi in the world's temp state dir.
function cli(args) {
  const env = Object.assign({}, process.env, { AGENTS_STATE_DIR: require("node:path").dirname(D.W.ROOTS.logDir) });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [F.CLI, ...args], { cwd: D.W.TMP, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}

caseBegin("backfill-cli-usage", "bin/lib/qcd-kpi/cli.js");
test("3328 S9: the usage text lists the backfill subcommand", () => {
  assert.match(cli(["--help"]).stdout + cli(["--help"]).stderr, /qcd-kpi backfill/);
});
for (const [name, args] of [["--days without a value", ["--days"]], ["--days not a number", ["--days", "abc"]],
  ["--since not a date", ["--since", "2026-13-45"]], ["--days with --since", ["--days", "3", "--since", "2026-12-01"]],
  ["--days with --all", ["--days", "3", "--all"]]]) {
  test(`3328 S9 malformed: backfill ${name} is a usage error (exit 2) that names the flag`, () => {
    const r = cli(["backfill", ...args, "--now", "2026-12-22T03:00:00.000Z"]);
    assert.strictEqual(r.status, 2, r.stderr);
    assert.doesNotMatch(r.stderr, /unknown subcommand/);
    assert.match(r.stderr, /--days|--since|--all/);
  });
}
caseEnd();

// The happy path end to end: bin/qcd-kpi resolves gh / git through PATH, so the fakes of ./fake-cli.js stand in.
caseBegin("backfill-cli-run", "bin/lib/qcd-kpi/cli.js");
test("3328 S9: `qcd-kpi backfill` fills the daily store from the repo start and replaces qcd-kpi-spike.json", () => {
  D.reset();
  const FC = require("./feature-3328-qcd-kpi-daily/fake-cli");
  const fs = require("node:fs");
  const path = require("node:path");
  const work = path.join(D.W.TMP, "backfill-cli");
  const dir = FC.fakeCliDir(path.join(work, "bin"));
  const fixture = path.join(work, "fixture.json");
  const log = path.join(work, "calls.jsonl");
  fs.writeFileSync(fixture, JSON.stringify({
    gh: { issues: [
      { number: 11, title: "a", state: "CLOSED", labels: [], createdAt: D.at("2026-12-20", 10), closedAt: D.at("2026-12-21", 15) },
      { number: 12, title: "b", state: "OPEN", labels: [], createdAt: D.at("2026-12-20", 11), closedAt: null }], prs: [] },
    git: { rootAt: D.at("2026-12-19", 9), ledger: [{ sha: "c1", at: D.at("2026-12-19", 10), paths: ["tests/a.sh"] }] },
  }));
  fs.mkdirSync(path.dirname(D.SPIKE), { recursive: true });
  fs.writeFileSync(D.SPIKE, JSON.stringify({ computed_at: "2026-01-01T00:00:00.000Z", day: "2025-12-31", spikes: [], data_short: 0 }));
  const env = FC.fakeCliEnv(dir, fixture, log, Object.assign({}, process.env, { AGENTS_STATE_DIR: path.dirname(D.W.ROOTS.logDir) }));
  delete env.CLAUDE_CODE_SESSION_ID;
  const started = Date.now();
  const r = spawnSync(process.execPath, [F.CLI, "backfill", "--now", D.NOW.toISOString()], { cwd: D.W.TMP, env, encoding: "utf8", timeout: 120000 });
  assert.ok(r.status === 0 || r.status === 1, `exit ${r.status}: ${r.stderr}`);
  assert.doesNotMatch(String(r.stderr), /unknown subcommand/);
  const want = { in: [0, 2, 0], out: [0, 0, 1] };
  for (const sub of ["in", "out"]) {
    const rows = D.rowsOf("D-OIS", sub);
    const days = D.days("2026-12-19", D.YESTERDAY);
    assert.deepStrictEqual(days.map((d) => rows.has(d) && rows.get(d).status), days.map(() => "measured"), `D-OIS.${sub} rows`);
    assert.deepStrictEqual(days.map((d) => rows.get(d).value), want[sub], `D-OIS.${sub} values`);
    assert.ok(!rows.has(D.TODAY), "the unsettled day is not stored");
  }
  const spike = D.readSpike();
  assert.strictEqual(spike.day, D.YESTERDAY);
  // computed_at is this run's: --now or the wall clock, either way past the stale file's.
  const ts = Date.parse(spike.computed_at);
  assert.ok(ts >= Math.min(started - 1000, D.NOW.getTime()), `computed_at ${spike.computed_at} is this run's`);
  assert.ok(Array.isArray(spike.spikes));
  assert.ok(spike.data_short >= 1, "three days of history leave the series data-short");
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(calls.some((c) => c.cmd === "gh"), "gh was called through PATH");
  assert.ok(calls.some((c) => c.cmd === "git" && c.args.includes("--max-parents=0")), "the repo start came from git rev-list");
});
caseEnd();
