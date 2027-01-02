"use strict";
// Tests: bin/lib/qcd-kpi/measure.js, bin/lib/qcd-kpi/cli.js, bin/lib/qcd-kpi/set.js, bin/lib/qcd-kpi/sets/v6.json, hooks/lib/qcd-kpi/cadence.js, hooks/lib/qcd-kpi/ledger.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3383, cadence, schedule-slot, attempt, lock, set-version
// TL3 gap (what this test does NOT catch):
// - whether the real D-OIS source answers within the time that measure.lock allows
// - whether two timers of a real host start at the same moment and meet on the lock
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("./feature-3383-reconcile/fixture");
const Q = require("./feature-3228-qcd-kpi/fixture");

const LIMIT = { timeout: 90000 };
const LEDGER = Q.ledgerPathIn(F.LOGS);
const OUT = F.at("measured.log");
const SET_FILE = F.at("set.json");
const REGISTRY = path.join(__dirname, "feature-3383-qcd-kpi-cadence", "registry.js");
const NOW = "2026-12-10T03:00:30.000Z";
const SLOT = "2026-12-10T03:00:00.000Z";
const VALUES = { "D-OIS": 5, "C-WPS": 7 };
const kpi = (id, cadence, over) => Q.row(id, { cadence, source: "fx3383", formula: { kind: "count", of: id }, ...over });
const SET = Q.set(6, [kpi("D-OIS", "every-slot"), kpi("C-WPS", "daily")]);

const argsOf = (o) => [Q.CLI, "measure", "--now", o.now || NOW, "--set", SET_FILE, "--source-registry", REGISTRY, ...(o.targets || []).flatMap((t) => ["--target", t])];
const optionsOf = (o) => ({ cwd: F.TMP, timeout: 60000, windowsHide: true, env: { ...process.env, FX_KPI: JSON.stringify({ out: OUT, delayMs: o.delayMs || 0, values: o.values || VALUES }) } });
const cli = (o = {}) => spawnSync(process.execPath, argsOf(o), { ...optionsOf(o), encoding: "utf8" });
function begin(o) {
  const child = spawn(process.execPath, argsOf(o), { ...optionsOf(o), stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, stderr })));
}
async function until(what, ready) {
  for (const end = Date.now() + 30000; Date.now() < end;) {
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}
function start(rows = [], set = SET) {
  F.reset();
  fs.rmSync(OUT, { force: true });
  F.writeJson(F.MARKER, F.marker("cron-jobs"));
  F.writeJson(SET_FILE, set);
  if (rows.length) Q.writeLines(LEDGER, rows);
}
const ledger = () => Q.readLines(LEDGER);
const measured = (id) => (fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").split("\n").filter((l) => l === id).length : 0);
const past = (id, over) => Q.ledgerRow({ kpi_id: id, kpi_set_version: 6, measured_at: NOW, schedule_slot: SLOT, attempt: 1, ...over });
const NONE = { value: null, status: "unmeasured", reason: "fixture" };
const ok = (r) => assert.strictEqual(r.status, 0, r.stderr);
const holdMeasure = () => {
  const got = F.load("hooks/lib/cron-jobs/lock.js").tryAcquire(F.load("hooks/lib/cron-jobs/files.js").lockPath("measure"));
  assert.ok(got.ok, "fixture: measure.lock not taken");
  return got;
};

caseBegin("target arguments", "bin/lib/qcd-kpi/cli.js");
const parse = (...a) => F.load("bin/lib/qcd-kpi/cli.js").parseArgs(["measure", ...a]);
test("one and several --target flags become a list in the given order", LIMIT, () => {
  assert.deepStrictEqual(parse("--target", `D-OIS=${SLOT},1`).opts.target, [{ id: "D-OIS", slot: SLOT, attempt: 1 }]);
  assert.deepStrictEqual(parse("--target", `C-WPS=${SLOT},1`, "--target", `D-OIS=${SLOT},2`).opts.target, [{ id: "C-WPS", slot: SLOT, attempt: 1 }, { id: "D-OIS", slot: SLOT, attempt: 2 }]);
});
test("another flag given twice still keeps its last value", LIMIT, () => {
  assert.strictEqual(parse("--now", SLOT, "--now", NOW, "--target", `D-OIS=${SLOT},1`).opts.now, NOW);
});
for (const [label, targets] of [
  ["no slot", ["D-OIS"]], ["empty slot", ["D-OIS=,1"]], ["no attempt", [`D-OIS=${SLOT}`]], ["empty attempt", [`D-OIS=${SLOT},`]], ["no id", [`=${SLOT},1`]],
  ["slot is no date", ["D-OIS=later,1"]], ["attempt 0", [`D-OIS=${SLOT},0`]], ["fractional attempt", [`D-OIS=${SLOT},1.5`]], ["attempt is no number", [`D-OIS=${SLOT},x`]],
  ["a third part", [`D-OIS=${SLOT},1,2`]], ["the same KPI twice", [`D-OIS=${SLOT},1`, `D-OIS=${SLOT},2`]],
]) {
  test(`--target with ${label}: exit 2 and nothing is measured`, LIMIT, () => {
    start();
    const r = cli({ targets });
    assert.deepStrictEqual([r.status, measured("D-OIS"), ledger()], [2, 0, []], `${label}: ${r.stderr}`);
    assert.match(r.stderr, /--target/, label);
    assert.doesNotMatch(r.stderr, /unknown flag/, label);
  });
}
caseEnd();

caseBegin("measuring exactly the given targets", "bin/lib/qcd-kpi/measure.js");
for (const [label, targets, want] of [
  ["one target", [`D-OIS=${SLOT},1`], [["D-OIS", SLOT, 1, 5]]],
  ["two targets", [`D-OIS=${SLOT},2`, `C-WPS=${SLOT},1`], [["D-OIS", SLOT, 2, 5], ["C-WPS", SLOT, 1, 7]]],
  ["a KPI the set does not have", [`Q-NONE=${SLOT},1`], []],
]) {
  test(`${label}: the ledger rows carry the slot and the attempt`, LIMIT, () => {
    start();
    const r = cli({ targets });
    if (want.length) ok(r);
    assert.doesNotMatch(r.stderr, /unknown flag/, label);
    assert.deepStrictEqual(ledger().map((x) => [x.kpi_id, x.schedule_slot, x.attempt, x.value]).sort(), want.slice().sort(), label);
  });
}
for (const [label, id, rows, attempt, runs] of [
  ["the slot has a value", "D-OIS", [past("D-OIS")], 2, 0],
  ["attempt 1 had no value", "D-OIS", [past("D-OIS", NONE)], 2, 1],
  ["attempt 1 had no value, attempt 1 again", "D-OIS", [past("D-OIS", NONE)], 1, 0],
  ["attempt 2 was first and had no value", "D-OIS", [past("D-OIS", { ...NONE, attempt: 2 })], 1, 0],
  ["both attempts had no value", "D-OIS", [past("D-OIS", NONE), past("D-OIS", { ...NONE, attempt: 2 })], 2, 0],
  ["an old row without slot and attempt counts for its slot", "D-OIS", [past("D-OIS", { schedule_slot: undefined, attempt: undefined })], 2, 0],
  ["the row belongs to the slot before", "D-OIS", [past("D-OIS", { schedule_slot: "2026-12-09T15:00:00.000Z" })], 1, 1],
  ["a daily KPI measured for another slot of the same local date", "C-WPS", [past("C-WPS", { schedule_slot: "2026-12-10T01:00:00.000Z" })], 1, 0],
  ["a daily KPI measured the day before", "C-WPS", [past("C-WPS", { schedule_slot: "2026-12-09T03:00:00.000Z" })], 1, 1],
]) {
  test(`${label}: attempt ${attempt} measures ${runs} time(s)`, LIMIT, () => {
    start(rows);
    ok(cli({ targets: [`${id}=${SLOT},${attempt}`] }));
    assert.deepStrictEqual([measured(id), ledger().length], [runs, rows.length + runs], label);
  });
}
caseEnd();

caseBegin("a manual run plans its own targets", "bin/lib/qcd-kpi/measure.js");
test("it measures what is open, writes a start and an end row, and the next one measures nothing", LIMIT, () => {
  start();
  ok(cli());
  assert.deepStrictEqual(ledger().map((x) => [x.kpi_id, x.schedule_slot, x.attempt]).sort(), [["C-WPS", SLOT, 1], ["D-OIS", SLOT, 1]]);
  const rows = F.jobLogRows();
  for (const event of ["start", "end"]) {
    const ids = rows.filter((r) => r.event === event).flatMap((r) => r.targets.map((t) => `${t.id},${t.attempt}`));
    assert.deepStrictEqual(ids.sort(), ["C-WPS,1", "D-OIS,1"], event);
  }
  ok(cli());
  assert.strictEqual(ledger().length, 2);
});
test("without a value D-OIS is measured twice in total, the daily KPI once", LIMIT, () => {
  start();
  for (let i = 0; i < 3; i += 1) ok(cli({ values: {} }));
  assert.deepStrictEqual([measured("D-OIS"), measured("C-WPS")], [2, 1]);
  assert.deepStrictEqual(ledger().filter((r) => r.kpi_id === "D-OIS").map((r) => r.attempt), [1, 2]);
});
for (const [label, id, measuredAt, now, runs] of [
  ["D-OIS 12 h later, in the next slot", "D-OIS", "2026-12-10T03:00:30.000Z", "2026-12-10T15:00:30.000Z", 1],
  ["D-OIS later in the same slot", "D-OIS", "2026-12-10T03:00:30.000Z", "2026-12-10T14:00:00.000Z", 0],
  ["a daily KPI 18 h later, on the next day", "C-WPS", "2026-12-09T09:00:00.000Z", "2026-12-10T03:00:30.000Z", 1],
]) {
  test(`${label}: an old ledger row leaves ${runs} measurement`, LIMIT, () => {
    start([past(id, { measured_at: measuredAt, schedule_slot: undefined, attempt: undefined })]);
    ok(cli({ now }));
    assert.strictEqual(measured(id), runs, label);
  });
}
caseEnd();

caseBegin("a manual run and the runner meet on measure.lock", "bin/lib/qcd-kpi/measure.js");
for (const attempt of [1, 2]) {
  for (const [label, values] of [["with a value", VALUES], ["without a value", {}]]) {
    test(`both chose attempt ${attempt}, ${label}: it is measured once`, LIMIT, async () => {
      const before = attempt === 2 ? [past("D-OIS", NONE), past("C-WPS")] : [];
      start(before);
      const lock = holdMeasure();
      const both = [begin({ targets: [`D-OIS=${SLOT},${attempt}`], values }), begin({ values })];
      try {
        await until("the manual run's start row", () => F.jobLogRows().some((r) => r.event === "start" && r.targets.some((t) => t.id === "D-OIS" && t.attempt === attempt)));
        assert.strictEqual(measured("D-OIS"), 0, "a measurement ran without the lock");
      } finally { lock.release(); }
      for (const r of await Promise.all(both)) ok(r);
      assert.deepStrictEqual([measured("D-OIS"), ledger().filter((r) => r.kpi_id === "D-OIS" && r.attempt === attempt).length], [1, 1]);
    });
  }
}
test("attempt 2 holds the lock first: attempt 1 is not measured after it", LIMIT, async () => {
  start();
  const second = begin({ targets: [`D-OIS=${SLOT},2`], values: {}, delayMs: 1500 });
  await until("the measurement of attempt 2", () => measured("D-OIS") === 1);
  ok(await begin({ targets: [`D-OIS=${SLOT},1`], values: {} }));
  ok(await second);
  assert.deepStrictEqual([measured("D-OIS"), ledger().map((r) => r.attempt)], [1, [2]]);
});
for (const [label, take] of [
  ["held by a live process", () => holdMeasure().release],
  ["unreadable", () => { F.writeJson(path.join(F.PC_DIR, "measure.lock"), "{broken"); return () => {}; }],
]) {
  test(`measure.lock is ${label}: the KPI is not measured and the reason is shown`, LIMIT, async () => {
    start();
    const free = take();
    const shown = [];
    const opts = { now: NOW, set: SET_FILE, "source-registry": REGISTRY, target: [{ id: "D-OIS", slot: SLOT, attempt: 1 }] };
    process.env.FX_KPI = JSON.stringify({ out: OUT, values: VALUES });
    try {
      await F.load("bin/lib/qcd-kpi/measure.js").measure(opts, { out: (l) => shown.push(l), err: (l) => shown.push(l) }, { measureWaitMs: 200 });
    } finally { delete process.env.FX_KPI; free(); }
    assert.deepStrictEqual([measured("D-OIS"), ledger()], [0, []]);
    assert.match(shown.join("\n"), /D-OIS[\s\S]*measure\.lock|measure\.lock[\s\S]*D-OIS/, label);
  });
}
caseEnd();

const S = F.load("bin/lib/qcd-kpi/set.js");
const shipped = (version) => {
  const found = S.shippedSets().find((s) => s.version === version);
  assert.ok(found, `v${version} is not shipped`);
  return found;
};

caseBegin("what version 6 changes", "bin/lib/qcd-kpi/sets/v6.json");
test("v6 is v5 with another version, another date and D-OIS on every slot", LIMIT, () => {
  const [v5, v6] = [shipped(5), shipped(6)];
  assert.deepStrictEqual(v6, { ...v5, version: 6, adopted_at: v6.adopted_at, kpis: v5.kpis.map((r) => (r.id === "D-OIS" ? { ...r, cadence: "every-slot" } : r)) });
  assert.ok(v6.adopted_at >= v5.adopted_at, `adopted ${v6.adopted_at}`);
  assert.strictEqual(v6.kpis.find((r) => r.id === "C-WPS").cadence, "daily");
});
caseEnd();

caseBegin("the every-slot cadence in the set schema", "bin/lib/qcd-kpi/set.js");
for (const [cadence, valid] of [["every-slot", true], ["daily", true], ["weekly", true], ["hourly", false], ["Every-Slot", false]]) {
  test(`cadence ${cadence} is ${valid ? "valid" : "invalid"}`, LIMIT, () => {
    assert.strictEqual(S.validateSet(Q.set(6, [kpi("D-OIS", cadence)])).errors.length === 0, valid, cadence);
  });
}
test("the cadence is no part of the meaning of a KPI", LIMIT, () => {
  const sets = [Q.set(5, [kpi("D-OIS", "daily")]), Q.set(6, [kpi("D-OIS", "every-slot")])];
  assert.deepStrictEqual([S.definitionHash(sets[0].kpis[0]) === S.definitionHash(sets[1].kpis[0]), S.validateIdStability(sets).errors], [true, []]);
});
caseEnd();

caseBegin("series, baseline and WARN days continue into version 6", "hooks/lib/qcd-kpi/ledger.js");
test("seven days of WARN under v5 are promoted by the first v6 row, on the old baseline", LIMIT, () => {
  const row = kpi("D-OIS", "every-slot", { baseline: { mode: "tracking" }, warn: [{ kind: "ratio", tolerance: 0.01 }], hard: [{ kind: "ratio", tolerance: 5 }] });
  const hash = S.definitionHash(row);
  const day = (n) => new Date(Date.parse(NOW) - n * 24 * 3600 * 1000).toISOString();
  const broken = { breached: true, terms: ["ratio"], reference: false };
  start([7, 6, 5, 4, 3, 2, 1].map((n) => Q.ledgerRow({ kpi_id: "D-OIS", kpi_set_version: 5, definition_hash: hash, measured_at: day(n), value: 5, baseline: 4, warn: broken })), Q.set(6, [row]));
  ok(cli({ targets: [`D-OIS=${SLOT},1`] }));
  const last = ledger().pop();
  assert.deepStrictEqual([last.kpi_set_version, last.definition_hash, last.baseline, last.warn.since, last.warn.promoted, last.cadence], [6, hash, 4, day(7), true, "every-slot"]);
  const series = F.load("hooks/lib/qcd-kpi/ledger.js").series("D-OIS", ledger());
  assert.deepStrictEqual([series.length, series.some((r) => r.hash_changed)], [8, false]);
});
caseEnd();

caseBegin("when a value is stale and when a weekly one is due", "hooks/lib/qcd-kpi/cadence.js");
const H = 3600 * 1000;
for (const [hours, due] of [[155, false], [156, true]]) {
  test(`weekly, measured ${hours} h ago: ${due ? "due" : "not due"}`, LIMIT, () => {
    const now = new Date(NOW);
    assert.strictEqual(F.load("hooks/lib/qcd-kpi/cadence.js").isDue("weekly", new Date(now.getTime() - hours * H).toISOString(), now), due, `${hours} h`);
  });
}
for (const [cadence, limit] of [["every-slot", 48 * H], ["daily", 48 * H], ["weekly", 14 * 24 * H]]) {
  test(`${cadence}: stale only past ${limit / H} h`, LIMIT, () => {
    const { isStale, STALE_MS } = F.load("hooks/lib/qcd-kpi/cadence.js");
    const now = new Date(NOW);
    const ago = (ms) => new Date(now.getTime() - ms).toISOString();
    assert.deepStrictEqual([STALE_MS[cadence], isStale(cadence, ago(limit), now), isStale(cadence, ago(limit + 1), now), isStale(cadence, null, now)], [limit, false, true, true], cadence);
  });
}
caseEnd();
