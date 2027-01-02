"use strict";
// Cases of tests/bin/feature-3228-cron-jobs.js: decisions, locks, limits, failures and the env of a job (#3383).
const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");
const { F, LIMIT, SLOT3, JOBS, world, runCronJobs, names, hold } = require("./runner-world");

function decisionCases() {
  for (const action of ["release", "hold", "skip"]) {
    test(`${action}: no job, the reason is logged, the finish runs, exit 0`, LIMIT, async () => {
      const w = world({ action });
      const code = await runCronJobs(w);
      const row = w.rows.find((r) => r.event === "decision");
      assert.deepStrictEqual([code, w.jobs, w.reconciled.length], [0, [], 1]);
      assert.deepStrictEqual([row && row.action, row && row.reason], [action, `record: fixture ${action}`]);
    });
  }
  test("the uninstalled mark is there: no job, and the real reconcile releases the runner's own timer", LIMIT, async () => {
    const w = world();
    F.writeJson(F.UNINSTALLED, { v: 1, at: SLOT3 });
    w.deps.reconcile = (args) => F.load("bin/lib/cron-jobs/reconcile.js").reconcile(args, { scheduler: w.deps.scheduler, decideHost: w.deps.decideHost, processRequests: F.noRequests, changeWaitMs: 2000, ...F.COMMAND });
    assert.strictEqual(await runCronJobs(w), 0);
    assert.deepStrictEqual([w.jobs, F.timers(), F.calls("register"), F.calls("release").map((c) => c.args.timer)], [[], [], [], ["cron-jobs"]]);
    assert.ok(F.readJson(F.UNINSTALLED), "the runner lifted the mark");
  });
}

function limitCases() {
  test("change.lock is held: the decision writes nothing, requests wait, and the jobs still run", LIMIT, async () => {
    const w = world();
    const other = hold("change");
    await runCronJobs(w);
    other.release();
    assert.deepStrictEqual([w.decided[0].write, w.requests, names(w).length], [false, 0, 3]);
  });
  test("a finish past its limit: exit 1", LIMIT, async () => {
    const w = world({ deps: { finishTimeoutMs: 200, reconcile: () => new Promise(() => {}) } });
    assert.strictEqual(await runCronJobs(w), 1);
  });
  for (const [label, reconcile, want] of [["exit 3 (left disabled or held)", async () => ({ code: 3, action: "run", lines: [] }), 0], ["exit 1", async () => ({ code: 1, action: "run", lines: [] }), 1], ["an exception", async () => { throw new Error("fixture"); }, 1]]) {
    test(`the finish ends with ${label}: the runner exits ${want}`, LIMIT, async () => {
      assert.strictEqual(await runCronJobs(world({ deps: { reconcile } })), want);
    });
  }
}

function failureCases() {
  test("a spawn error in one job: the others and the finish still run, the end row keeps it, exit 1", LIMIT, async () => {
    const result = { status: null, error: Object.assign(new Error("fixture"), { code: "ENOENT" }) };
    const w = world({ onJob: (n) => (n === "qcd-kpi-backfill" ? result : null) });
    assert.strictEqual(await runCronJobs(w), 1);
    const end = w.rows.find((r) => r.event === "end" && r.name === "qcd-kpi-backfill");
    assert.deepStrictEqual([names(w).length, end && end.exit_code, w.reconciled.length], [3, null, 1]);
  });
  test("a key that is off stops only its own jobs", LIMIT, async () => {
    const w = world({ deps: { keyGate: (key) => ({ on: key !== "RUN_QCD_KPI", off: key === "RUN_QCD_KPI", reason: "key: fixture" }) } });
    assert.strictEqual(await runCronJobs(w), 0);
    assert.deepStrictEqual(names(w), ["audit-test-debt"]);
  });
  for (const [label, result] of [["killed by a signal", { status: null, signal: "SIGKILL", stderr: "fixture reason\n" }], ["whose start throws", new Error("fixture reason")]]) {
    test(`a job ${label}: the end row has no exit code and keeps the reason, the others run, exit 1`, LIMIT, async () => {
      const w = world({ onJob: (n) => { if (n !== "qcd-kpi-backfill") return null; if (result instanceof Error) throw result; return result; } });
      assert.strictEqual(await runCronJobs(w), 1);
      const end = w.rows.find((r) => r.event === "end" && r.name === "qcd-kpi-backfill");
      assert.deepStrictEqual([names(w).length, end && end.exit_code], [3, null]);
      assert.match(end.stderr_tail, /fixture reason/);
    });
  }
}

function jobListCases() {
  test("a job list written as {jobs: [...]} runs like a plain array", LIMIT, async () => {
    const w = world({ jobs: { jobs: JOBS } });
    assert.deepStrictEqual([await runCronJobs(w), [...names(w)].sort()], [0, JOBS.map((j) => j.name).sort()]);
  });
  for (const [label, body] of [["broken JSON", "{"], ["no array", "{}"], ["a job without a name", [{ command: ["bin/qcd-kpi"], cadence: "daily", key: "RUN_QCD_KPI" }]], ["an unknown cadence", [{ ...JOBS[1], cadence: "hourly" }]], ["a job listed twice", [JOBS[1], JOBS[2], JOBS[1]]]]) {
    test(`a job list with ${label}: exit 1 and no job`, LIMIT, async () => {
      const w = world({ jobs: body });
      assert.deepStrictEqual([await runCronJobs(w), w.jobs], [1, []]);
    });
  }
  test("a missing job list: exit 1 and no job", LIMIT, async () => {
    const w = world({ deps: { jobsPath: F.at("no-such-jobs.json") } });
    assert.deepStrictEqual([await runCronJobs(w), w.jobs], [1, []]);
  });
}

function jobEnvCases() {
  test("launch values pass, values known only from .env do not, and the runner adds its own three", LIMIT, async () => {
    const w = world();
    F.writeJson(F.at("config", ".env"), "FX_DOTENV_ONLY=from-dotenv\n");
    process.env.FX_DOTENV_ONLY = "from-dotenv";
    try { await runCronJobs(w); } finally { delete process.env.FX_DOTENV_ONLY; }
    assert.strictEqual(w.jobs.length, 3);
    for (const { name, env } of w.jobs) {
      const p = env[Object.keys(env).find((k) => k.toLowerCase() === "path")];
      assert.deepStrictEqual([env.FX_LAUNCH_ONLY, "FX_DOTENV_ONLY" in env, env.AGENTS_BASH_PATH], ["from-launch", false, "/fx/bash"], name);
      assert.strictEqual(p.split(path.delimiter)[0], path.dirname(process.execPath), name);
      assert.strictEqual(env.CRON_JOBS_RUN_ID, w.rows.find((r) => r.event === "start" && r.name === name).run_id, name);
      assert.deepStrictEqual(Object.keys(env).filter((k) => !(k in process.env)).sort(), ["AGENTS_BASH_PATH", "CRON_JOBS_RUN_ID"], name);
    }
  });
}

module.exports = { decisionCases, limitCases, failureCases, jobListCases, jobEnvCases };
