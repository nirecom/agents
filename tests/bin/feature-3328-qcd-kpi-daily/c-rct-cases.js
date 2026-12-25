"use strict";
// #3333 S6 cases of tests/bin/feature-3328-qcd-kpi-daily.js: the C-RCT daily series (No case markers: the entry
// wraps the exported functions in caseBegin/caseEnd). Loading this file points TL3_LAUNCH_LEDGER into the world's
// temp dir for the whole entry, so its `qcd-kpi backfill` child reads no real launch ledger either.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../feature-3228-qcd-kpi/fixture");
const { uuid } = require("../../lib/pm-state-fixture");
const D = require("./world");

const W = D.W;
const SRC = F.load("bin/lib/qcd-kpi/daily/sources.js");
const BF = F.load("bin/lib/qcd-kpi/daily/backfill.js");
const LEDGER = path.join(W.TMP, "launch-ledger", "launches.jsonl");
process.env.TL3_LAUNCH_LEDGER = LEDGER;

const launch = (n, at) => ({ at, session_id: uuid(n), test: "tests/hooks/TL3-fixture.sh" });
const input = (at, id, tokens) => W.assistant(at, id, { input_tokens: tokens });
function reset(...launches) {
  D.reset();
  fs.rmSync(path.dirname(LEDGER), { recursive: true, force: true });
  if (launches.length) F.writeLines(LEDGER, launches);
}
function transcript(n, records) {
  const file = path.join(W.ROOTS.transcriptBase, "C--Temp-tl3-fixture", `${uuid(n)}.jsonl`);
  F.writeLines(file, records);
  fs.utimesSync(file, D.NOW, D.NOW);
  return file;
}
function series() {
  const ctx = { gh: W.gh(), git: D.git(), now: D.NOW, roots: Object.assign({}, W.ROOTS) };
  const s = SRC.seriesList(ctx).find((x) => x.kpi === "C-RCT");
  assert.ok(s, "no series C-RCT");
  return s;
}
const fill = async () => BF.backfill({ now: D.NOW.toISOString() }, { series: [series()], git: D.git(), err: () => {} });

module.exports = () => ({
  dayValues() {
    test("3333 S6: C-RCT puts each message on its own local day, over a range read once; a day without usage is null", async () => {
      reset(launch(1, D.at("2026-11-25")));
      const test1 = transcript(1, [input(D.at("2026-12-01", 23), "a1", 100), input(D.at("2026-12-02", 0), "a2", 300), input(D.at("2026-12-05"), "a3", 900)]);
      transcript(2, [input(D.at("2026-12-01"), "b1", 300), input(D.at("2026-12-02"), "b2", 100), input(D.at("2026-12-03"), "b3", 50), input(D.at("2026-11-30", 23), "b0", 900)]);
      const range = { from: "2026-12-01", to: "2026-12-04" };
      const real = fs.readFileSync;
      let reads = 0;
      fs.readFileSync = function (file, ...rest) { if (path.resolve(String(file)) === path.resolve(test1)) reads += 1; return real.call(this, file, ...rest); };
      let rows;
      try { rows = await series().fetch(range); } finally { fs.readFileSync = real; }
      assert.deepStrictEqual(rows, [{ day: "2026-12-01", value: 25 }, { day: "2026-12-02", value: 75 }, { day: "2026-12-03", value: 0 }, { day: "2026-12-04", value: null }]);
      assert.strictEqual(reads, 1, "one read of the transcript for the four days");
    });
  },

  restorable() {
    test("3333 S6 boundary: C-RCT is restorable from the local day after the ledger's oldest row", async () => {
      reset(launch(1, D.at("2026-12-10", 0)), launch(2, D.at("2026-12-15"))); // local midnight: still 12-09 in UTC
      assert.strictEqual(await series().restorableFrom(D.NOW), "2026-12-11");
    });
    test("3333 S6: backfill stores the C-RCT days up to the ledger's first day as unrestorable and measures the later ones", async () => {
      reset(launch(1, D.at("2026-12-10", 10)));
      transcript(1, [input(D.at("2026-12-10", 11), "a1", 100), input(D.at("2026-12-12"), "a2", 100)]);
      transcript(2, [input(D.at("2026-12-10"), "b1", 100), input(D.at("2026-12-12"), "b2", 300)]);
      assert.strictEqual(await fill(), 0);
      const rows = D.rowsOf("C-RCT", null);
      const of = (status) => [...rows.values()].filter((r) => r.status === status).map((r) => r.day).sort();
      assert.deepStrictEqual(of("unrestorable"), D.days(D.REPO_START, "2026-12-10"));
      assert.deepStrictEqual(of("measured"), ["2026-12-12"]);
      assert.strictEqual(rows.get("2026-12-12").value, 25);
    });
    test("3333 S6: without a launch ledger backfill stores no measured C-RCT day (a 0 would read as no test usage)", async () => {
      reset();
      transcript(2, [input(D.at("2026-12-12"), "b1", 300)]);
      await fill();
      assert.deepStrictEqual([...D.rowsOf("C-RCT", null).values()].filter((r) => r.status === "measured"), []);
    });
    test("3333 S6: an existing launch ledger that cannot be read makes restorableFrom reject, and backfill stores no C-RCT row", async () => {
      reset();
      fs.mkdirSync(LEDGER, { recursive: true }); // a directory in the file's place fails to read on every OS
      transcript(2, [input(D.at("2026-12-12"), "b1", 300)]);
      await assert.rejects(series().restorableFrom(D.NOW), /launch ledger unreadable/);
      assert.strictEqual(await fill(), 1, "the failed series is reported");
      assert.deepStrictEqual([...D.rowsOf("C-RCT", null).values()], [], "an unrestorable row would never be retried");
    });
  },
});
