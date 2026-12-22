"use strict";
// S9 QCD-KPI backfill cases of tests/bin/feature-3328-qcd-kpi-daily.js (No case markers: the entry wraps each
// exported function in caseBegin/caseEnd). Assumed API of bin/lib/qcd-kpi/daily/backfill.js: backfill(opts, deps)
// -> Promise; opts {now, days, since, all, id}; deps {series (S8 shape), git (stub), err(line) for stderr lines}.
// repoStartDay(git) -> the local day of the `git rev-list --max-parents=0 HEAD` commit. Never rejects on a fetch failure.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../feature-3228-qcd-kpi/fixture");
const D = require("./world");

const BF = F.load("bin/lib/qcd-kpi/daily/backfill.js");
const RECOMPUTE = D.days("2026-12-06", D.YESTERDAY); // the last 16 settled days
const seedRow = (day, value, kpi = "D-OIS", sub = "in") => JSON.stringify({ kpi, sub, day, value, status: "measured",
  tz: "Asia/Tokyo", computed_at: D.at("2026-12-01") });
function seed(from, to, skip = []) {
  fs.mkdirSync(path.dirname(D.STORE), { recursive: true });
  fs.writeFileSync(D.STORE, D.days(from, to).filter((d) => !skip.includes(d)).map((d) => seedRow(d, 1)).join("\n") + "\n");
}
// run(opts, series) -> {errs}; now is local noon of 2026-12-22, the repo starts 2026-11-20.
async function run(opts, series) {
  const errs = [];
  await BF.backfill(Object.assign({ now: D.NOW.toISOString() }, opts), { series, git: D.git(), err: (l) => errs.push(String(l)) });
  return { errs };
}
const daysOf = (kpi, sub) => [...D.rowsOf(kpi, sub).keys()].sort();

module.exports = () => ({
  emptyStoreAndRange() {
    test("3328 S9: an empty store fills from the repo start to yesterday; today is never written", async () => {
      D.reset();
      const s = D.series("D-OIS", "in");
      await run({}, [s]);
      assert.deepStrictEqual(daysOf("D-OIS", "in"), D.days(D.REPO_START, D.YESTERDAY));
      assert.deepStrictEqual(D.fetched(s), D.days(D.REPO_START, D.YESTERDAY));
      const r = D.rowsOf("D-OIS", "in").get(D.YESTERDAY);
      assert.deepStrictEqual([r.value, r.status], [1, "measured"]);
      assert.ok(typeof r.tz === "string" && r.tz !== "" && Number.isFinite(Date.parse(r.computed_at)), JSON.stringify(r));
    });
    test("3328 S9: repoStartDay reads the root commit through git rev-list --max-parents=0", () => {
      const git = D.git();
      assert.strictEqual(BF.repoStartDay(git), D.REPO_START);
      assert.ok(git.calls.some((a) => a.includes("rev-list") && a.includes("--max-parents=0")));
    });
    test("3328 S9: a series value null is written as missing", async () => {
      D.reset();
      await run({}, [D.series("D-CLT", null, { value: (d) => (d === "2026-12-15" ? null : 3) })]);
      const r = D.storeRows().find((x) => x.kpi === "D-CLT" && x.day === "2026-12-15");
      assert.deepStrictEqual([r.status, r.value], ["missing", null]);
    });
  },

  gapsAndRecompute() {
    test("3328 S9: a gap between stored days is fetched as one range; the last 16 days are fetched again; nothing else", async () => {
      D.reset();
      seed(D.REPO_START, D.YESTERDAY, ["2026-11-25", "2026-11-26", "2026-11-27"]);
      const before = D.storeLines().length;
      const s = D.series("D-OIS", "in");
      await run({}, [s]);
      assert.deepStrictEqual(D.fetched(s), [...D.days("2026-11-25", "2026-11-27"), ...RECOMPUTE]);
      assert.ok(s.calls.some(([f, t]) => f === "2026-11-25" && t === "2026-11-27"), JSON.stringify(s.calls));
      assert.strictEqual(D.storeLines().length - before, 3, "an unchanged recomputed value is not written again");
    });
    test("3328 S9: a recomputed day whose value changed gets one new row", async () => {
      D.reset();
      seed(D.REPO_START, D.YESTERDAY);
      const before = D.storeLines().length;
      await run({}, [D.series("D-OIS", "in", { value: (d) => (d === "2026-12-20" ? 7 : 1) })]);
      assert.strictEqual(D.storeLines().length - before, 1);
      assert.strictEqual(D.rowsOf("D-OIS", "in").get("2026-12-20").value, 7);
    });
  },

  rangeFlags() {
    test("3328 S9: by default the range starts at the store's oldest day, not the repo start", async () => {
      D.reset();
      seed("2026-12-01", D.YESTERDAY);
      await run({}, [D.series("D-OIS", "in")]);
      assert.strictEqual(daysOf("D-OIS", "in")[0], "2026-12-01");
    });
    test("3328 S9: --days N widens the range to the N days before today and recomputes all of them", async () => {
      D.reset();
      seed("2026-12-01", D.YESTERDAY);
      const s = D.series("D-OIS", "in");
      await run({ days: 25 }, [s]);
      assert.strictEqual(daysOf("D-OIS", "in")[0], "2026-11-27");
      assert.deepStrictEqual(D.fetched(s), D.days("2026-11-27", D.YESTERDAY));
    });
    test("3328 S9: --since widens the range to that day; --all to the repo start", async () => {
      D.reset();
      seed("2026-12-01", D.YESTERDAY);
      await run({ since: "2026-11-28" }, [D.series("D-OIS", "in")]);
      assert.strictEqual(daysOf("D-OIS", "in")[0], "2026-11-28");
      await run({ all: true }, [D.series("D-OIS", "in")]);
      assert.deepStrictEqual(daysOf("D-OIS", "in"), D.days(D.REPO_START, D.YESTERDAY));
    });
    test("3328 S9: --id limits the run to that KPI's series and accepts an old id", async () => {
      D.reset();
      const ois = D.series("D-OIS", "in");
      const xfd = D.series("Q-XFD", "in");
      await run({ id: "Q1" }, [ois, xfd]);
      assert.ok(ois.calls.length > 0);
      assert.strictEqual(xfd.calls.length, 0);
    });
  },

  failureAndUnrestorable() {
    test("3328 S9 malformed: a failed range is reported on stderr, left unwritten, the other series go on, and the next run fills it", async () => {
      D.reset();
      seed(D.REPO_START, D.YESTERDAY, ["2026-11-25", "2026-11-26", "2026-11-27"]);
      const bad = D.series("D-OIS", "in", { fails: (f, t) => f <= "2026-11-26" && "2026-11-26" <= t });
      const ok = D.series("Q-CFR", null);
      const { errs } = await run({}, [bad, ok]);
      assert.ok(errs.some((l) => l.includes("D-OIS")), JSON.stringify(errs));
      assert.ok(!D.rowsOf("D-OIS", "in").has("2026-11-26"));
      assert.ok(D.storeRows().some((r) => r.kpi === "Q-CFR" && r.day === D.YESTERDAY));
      const again = D.series("D-OIS", "in");
      await run({}, [again]);
      assert.deepStrictEqual(["2026-11-25", "2026-11-26", "2026-11-27"].map((d) => D.rowsOf("D-OIS", "in").has(d)), [true, true, true]);
    });
    test("3328 S9: days before restorableFrom are written unrestorable once and never fetched", async () => {
      D.reset();
      const mk = () => D.series("Q-ORC", null, { restorableFrom: "2026-12-10" });
      const s = mk();
      await run({}, [s]);
      const unr = () => D.storeRows().filter((r) => r.kpi === "Q-ORC" && r.status === "unrestorable");
      assert.deepStrictEqual(unr().map((r) => r.day).sort(), D.days(D.REPO_START, "2026-12-09"));
      assert.ok(D.fetched(s).every((d) => d >= "2026-12-10"), JSON.stringify(s.calls));
      const s2 = mk();
      await run({}, [s2]);
      assert.strictEqual(unr().length, D.days(D.REPO_START, "2026-12-09").length, "written once");
      assert.ok(D.fetched(s2).every((d) => d >= "2026-12-10"));
    });
  },

  spikeFile() {
    test("3328 S9/S10: the run ends by writing qcd-kpi-spike.json atomically with yesterday's XmR results", async () => {
      D.reset();
      const BASE = [1, 2, 1, 3, 2, 1, 2, 1, 2, 3, 1, 2, 1, 2];
      const recent = D.days("2026-12-07", "2026-12-20");
      const ois = D.series("D-OIS", "in", { good: "down", value: (d) => (d === D.YESTERDAY ? 10 : recent.includes(d) ? BASE[recent.indexOf(d)] : 1) });
      const young = D.series("Q-ORC", null, { restorableFrom: "2026-12-15" });
      await run({}, [ois, young]);
      const sp = D.readSpike();
      assert.ok(Number.isFinite(Date.parse(sp.computed_at)), JSON.stringify(sp));
      assert.strictEqual(sp.day, D.YESTERDAY);
      const hit = sp.spikes.find((x) => x.kpi === "D-OIS" && x.sub === "in");
      assert.ok(hit, JSON.stringify(sp.spikes));
      assert.deepStrictEqual([hit.value, hit.direction, hit.worse], [10, "up", true]);
      assert.ok(sp.data_short >= 1, "Q-ORC has fewer than 14 measured days");
      const names = fs.readdirSync(path.dirname(D.SPIKE)).filter((n) => n !== path.basename(D.STORE) && n !== path.basename(D.SPIKE));
      assert.deepStrictEqual(names, [], "no temp file is left behind");
    });
  },
});
