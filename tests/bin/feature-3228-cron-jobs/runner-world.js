"use strict";
// Helpers of tests/bin/feature-3228-cron-jobs.js for the cases that call runCronJobs / main in this process, with a
// fake clock, scheduler and job spawn. Requiring the #3383 fixture re-points HOME and the state dirs of this process.
process.env.FX_LAUNCH_ONLY = "from-launch";
const assert = require("node:assert");
const path = require("node:path");
const F = require("../feature-3383-reconcile/fixture");
const Q = require("../feature-3228-qcd-kpi/fixture");

// Taken before FX_DOTENV_ONLY exists, as load-env does when a job runner starts.
require(path.join(F.ROOT, "hooks", "lib", "load-env"));
const LIMIT = { timeout: 60000 };
const [S, MIN] = [1000, 60000];
const T0 = Date.parse("2026-12-10T03:00:05.000Z");
const [SLOT3, SLOT15] = ["2026-12-10T03:00:00.000Z", "2026-12-10T15:00:00.000Z"];
const LEDGER = Q.ledgerPathIn(F.LOGS);
const JOBS = [
  { name: "qcd-kpi", command: ["bin/qcd-kpi", "measure"], cadence: "every-slot", key: "RUN_QCD_KPI" },
  { name: "qcd-kpi-backfill", command: ["bin/qcd-kpi", "backfill"], cadence: "daily", key: "RUN_QCD_KPI" },
  { name: "audit-test-debt", command: ["bin/audit-test-debt"], cadence: "daily", key: "RUN_AUDIT_TEST_DEBT" },
];
const KPIS = [{ id: "D-OIS", cadence: "every-slot" }, { id: "C-WPS", cadence: "daily" }];

const nameOf = (command) => {
  const s = JSON.stringify(command);
  return s.includes("audit-test-debt") ? "audit-test-debt" : s.includes("backfill") ? "qcd-kpi-backfill" : "qcd-kpi";
};
const targetsOf = (command) => [...JSON.stringify(command).matchAll(/([A-Z]-[A-Z]+)=([0-9TZ:.-]+),(\d+)/g)].map((m) => ({ id: m[1], slot: m[2], attempt: Number(m[3]) }));

// world(o) -> everything one runCronJobs call saw. o.onJob(name, targets, w) may return a spawn result or move w.clock;
// o.noValue lists the KPI ids that yield no value.
function world(o = {}) {
  F.reset();
  F.seedTimers(...(o.timers || [F.timer("cron-jobs")]));
  F.writeJson(F.MARKER, F.marker("cron-jobs", o.marker));
  F.writeJson(F.at("jobs.json"), o.jobs || JOBS);
  const w = { clock: T0, events: [], jobs: [], sleeps: [], decided: [], reconciled: [], rows: (o.rows || []).slice(), requests: 0 };
  const add = (event) => (row) => { w.events.push(`${event}:${row.name || row.action}`); w.rows.push({ ts: new Date(w.clock).toISOString(), ...row, event }); return { ok: true, error: null }; };
  w.log = { appendStart: add("start"), appendEnd: add("end"), appendDecision: add("decision"), readRows: () => w.rows.slice(), migrateLegacyLog: () => ({ ok: true }) };
  w.deps = {
    scheduler: F.fakeScheduler(o.scheduler), decideHost: F.decide(o.action || "run", w.decided),
    processRequests: () => { w.requests += 1; return F.noRequests(); },
    reconcile: async (args) => { w.reconciled.push(args); w.events.push("reconcile"); return { code: 0, action: o.action || "run", lines: [] }; },
    now: () => new Date(w.clock), sleep: async (ms) => { w.sleeps.push(ms); w.clock += ms; },
    spawnJob: async ({ command, env }) => {
      const [name, targets] = [nameOf(command), targetsOf(command)];
      assert.ok(w.jobs.length < 20, "the runner does not stop starting jobs");
      w.jobs.push({ name, targets, env });
      w.events.push(`job:${name}`);
      w.clock += MIN;
      const over = o.onJob && o.onJob(name, targets, w);
      if (!over) {
        const value = (id) => ((o.noValue || []).includes(id) ? { value: null, status: "unmeasured", reason: "fixture" } : {});
        const rows = targets.map((t) => Q.ledgerRow({ kpi_id: t.id, schedule_slot: t.slot, attempt: t.attempt, measured_at: new Date(w.clock).toISOString(), ...value(t.id) }));
        Q.writeLines(LEDGER, Q.readLines(LEDGER).concat(rows));
      }
      return { status: 0, stdout: "", stderr: "", error: undefined, ...over };
    },
    jobsPath: F.at("jobs.json"), kpis: KPIS, keyGate: () => ({ on: true, off: false, reason: "key: fixture" }),
    changeWaitMs: 200, finishTimeoutMs: 5000, repoDir: F.REPO, log: w.log, ...o.deps,
  };
  return w;
}
const runCronJobs = (w, args) => F.load("bin/lib/cron-jobs/run.js").runCronJobs({ timer: "cron-jobs", bash: "/fx/bash", repoDir: F.REPO, ...args }, w.deps);
const names = (w) => w.jobs.map((j) => j.name);
const dOis = (w) => w.jobs.flatMap((j) => j.targets.filter((t) => t.id === "D-OIS").map((t) => `${t.slot},${t.attempt}`));
const hold = (name) => {
  const got = F.load("hooks/lib/cron-jobs/lock.js").tryAcquire(F.load("hooks/lib/cron-jobs/files.js").lockPath(name));
  assert.ok(got.ok, `fixture: ${name}.lock not taken`);
  return got;
};

module.exports = { F, LIMIT, S, SLOT3, SLOT15, JOBS, world, runCronJobs, names, dOis, hold };
