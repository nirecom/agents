"use strict";
// Cases of tests/bin/feature-3228-cron-jobs.js: which jobs one launch starts, for which slot and at which attempt (#3383).
const assert = require("node:assert");
const { test } = require("node:test");
const { F, LIMIT, S, SLOT3, SLOT15, world, runCronJobs, names, dOis, hold } = require("./runner-world");

function launchCases() {
  test("D-OIS goes first, each child sits between its start and end row, and the finish runs last", LIMIT, async () => {
    const w = world();
    assert.strictEqual(await runCronJobs(w), 0);
    assert.deepStrictEqual([names(w)[0], dOis(w), [...names(w)].sort()], ["qcd-kpi", [`${SLOT3},1`], ["audit-test-debt", "qcd-kpi", "qcd-kpi-backfill"]]);
    for (const n of names(w)) {
      const i = w.events.indexOf(`job:${n}`);
      assert.deepStrictEqual(w.events.slice(i - 1, i + 2), [`start:${n}`, `job:${n}`, `end:${n}`]);
    }
    assert.strictEqual(w.events[w.events.length - 1], "reconcile");
    assert.deepStrictEqual([w.reconciled.length, w.reconciled[0].from, w.reconciled[0].timer, Boolean(w.reconciled[0].runnerLock)], [1, "runner", "cron-jobs", true]);
    assert.strictEqual(w.decided[0].write, true);
    const [start, end] = ["start", "end"].map((e) => w.rows.find((r) => r.event === e && r.name === "qcd-kpi"));
    assert.ok(start.run_id && start.run_id === end.run_id, "the end row is not tied to its start row");
    assert.deepStrictEqual([end.exit_code, end.targets.find((t) => t.id === "D-OIS")], [0, { id: "D-OIS", slot: SLOT3, attempt: 1 }]);
  });
  test("a second launch for the same slot starts no job", LIMIT, async () => {
    const w = world();
    await runCronJobs(w);
    const done = w.jobs.length;
    assert.strictEqual(await runCronJobs(w), 0);
    assert.strictEqual(w.jobs.length, done);
  });
}

function arrivingSlotCases() {
  test("the slot of 15:00 arrives during a long job: D-OIS runs before the jobs still waiting", LIMIT, async () => {
    const w = world({ onJob: (n, t, x) => { if (n !== "qcd-kpi" && x.jobs.length === 2) x.clock = Date.parse(SLOT15) + 10 * S; } });
    assert.strictEqual(await runCronJobs(w), 0);
    assert.deepStrictEqual([names(w)[2], w.jobs[2].targets], ["qcd-kpi", [{ id: "D-OIS", slot: SLOT15, attempt: 1 }]]);
    assert.strictEqual(w.jobs.length, 4, "the waiting job was dropped or a daily one ran twice");
  });
  test("the slot arrives during the last job: it is taken over before the finish", LIMIT, async () => {
    const w = world({ onJob: (n, t, x) => { if (x.jobs.length === 3) x.clock = Date.parse(SLOT15) + 10 * S; } });
    await runCronJobs(w);
    assert.deepStrictEqual([dOis(w), w.reconciled.length], [[`${SLOT3},1`, `${SLOT15},1`], 1]);
  });
  for (const [label, left, waits] of [["4 min 59 s", 299 * S, true], ["5 min 1 s", 301 * S, false]]) {
    test(`${label} to the next slot: ${waits ? "waits until 1 s after it and measures" : "finishes without waiting"}`, LIMIT, async () => {
      const w = world({ onJob: (n, t, x) => { if (x.jobs.length === 3) x.clock = Date.parse(SLOT15) - left; } });
      assert.strictEqual(await runCronJobs(w), 0);
      assert.deepStrictEqual([w.sleeps, dOis(w).length], waits ? [[left + S], 2] : [[], 1]);
    });
  }
}

function secondRunnerCases() {
  test("runner.lock is held: exit 0 with no job, no request, no decision and no finish", LIMIT, async () => {
    const w = world();
    const other = hold("runner");
    const code = await runCronJobs(w);
    other.release();
    assert.deepStrictEqual([code, w.jobs, w.requests, w.decided, w.reconciled], [0, [], 0, [], []]);
  });
}

const started = (attempt, run) => ({ ts: SLOT3, event: "start", run_id: run, name: "qcd-kpi", targets: [{ id: "D-OIS", slot: SLOT3, attempt }] });
function attemptCases() {
  for (const [label, rows, want] of [
    ["killed in attempt 1", [started(1, "r1")], [`${SLOT3},2`]], ["killed in attempts 1 and 2", [started(1, "r1"), started(2, "r2")], []],
    ["two start rows of the same attempt", [started(1, "r1"), started(1, "r2")], [`${SLOT3},2`]],
  ]) {
    test(`${label}: D-OIS targets are ${JSON.stringify(want)}`, LIMIT, async () => {
      const w = world({ rows });
      await runCronJobs(w);
      assert.deepStrictEqual(dOis(w), want);
    });
  }
  test("D-OIS without a value is retried once, in the same launch, after the other jobs", LIMIT, async () => {
    const w = world({ noValue: ["D-OIS"] });
    await runCronJobs(w);
    assert.deepStrictEqual(dOis(w), [`${SLOT3},1`, `${SLOT3},2`]);
    assert.deepStrictEqual([names(w).length, names(w)[3]], [4, "qcd-kpi"]);
  });
  test("another KPI without a value is not retried", LIMIT, async () => {
    const w = world({ noValue: ["C-WPS"] });
    await runCronJobs(w);
    assert.strictEqual(w.jobs.flatMap((j) => j.targets).filter((t) => t.id === "C-WPS").length, 1);
  });
}

function timesCases() {
  test("its times differ from the marker: they decide the slot, and the marker is corrected", LIMIT, async () => {
    const w = world({ timers: [F.timer("cron-jobs", { times: ["2:30"] })] });
    await runCronJobs(w);
    assert.deepStrictEqual([dOis(w), F.readJson(F.MARKER).times], [["2026-12-10T02:30:00.000Z,1"], ["2:30"]]);
  });
  test("the list cannot be read: the times of the marker decide the slot", LIMIT, async () => {
    const w = world({ scheduler: { listFails: true }, marker: { times: ["2:00"] } });
    await runCronJobs(w);
    assert.deepStrictEqual(dOis(w), ["2026-12-10T02:00:00.000Z,1"]);
  });
}

function carriedSlotCases() {
  test("15:00 arrives while D-OIS of 3:00 still has no value: 3:00 keeps its retry, after every first try", LIMIT, async () => {
    const w = world({ noValue: ["D-OIS"], onJob: (n, t, x) => { if (x.jobs.length === 2) x.clock = Date.parse(SLOT15) + 10 * S; } });
    assert.strictEqual(await runCronJobs(w), 0);
    assert.deepStrictEqual(dOis(w), [`${SLOT3},1`, `${SLOT15},1`, `${SLOT3},2`, `${SLOT15},2`]);
  });
}

// Without its rows a job's attempts cannot be counted, so the plan would name it again and again.
function unloggedCases() {
  test("no end row can be written: each job runs once, D-OIS without a value is not retried, exit 1", LIMIT, async () => {
    const w = world({ noValue: ["D-OIS"] });
    w.deps.log = { ...w.log, appendEnd: () => ({ ok: false, error: "fixture" }) };
    assert.strictEqual(await runCronJobs(w), 1);
    assert.deepStrictEqual([dOis(w), [...names(w)].sort()], [[`${SLOT3},1`], ["audit-test-debt", "qcd-kpi", "qcd-kpi-backfill"]]);
  });
  test("the start row of one job cannot be written: it is tried once and not run, the others run, exit 1", LIMIT, async () => {
    const w = world();
    let refused = 0;
    w.deps.log = { ...w.log, appendStart: (row) => (row.name === "qcd-kpi-backfill" ? { ok: false, error: `fixture ${refused += 1}` } : w.log.appendStart(row)) };
    assert.strictEqual(await runCronJobs(w), 1);
    assert.deepStrictEqual([refused, [...names(w)].sort()], [1, ["audit-test-debt", "qcd-kpi"]]);
  });
}

module.exports = { launchCases, arrivingSlotCases, secondRunnerCases, attemptCases, timesCases, carriedSlotCases, unloggedCases };
