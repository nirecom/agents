"use strict";
// Cases of tests/bin/feature-3228-cron-jobs.js: the job list that ships with the checkout.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("../feature-3228-qcd-kpi/fixture");
const { TIMER, endRows } = require("./runner");
const { TMP, LOG, ORDER, R, order } = require("./job-world");

const jobList = (root) => {
  const raw = JSON.parse(fs.readFileSync(path.join(root, "bin", "lib", "cron-jobs", "jobs.json"), "utf8"));
  return Array.isArray(raw) ? raw : raw.jobs;
};
// PM (PML2): audit-test-debt runs run-all --all under a 6h watchdog, so both qcd-kpi jobs run first and never
// wait for it (Q2 reads audit's last-run instead).
const REAL_ORDER = ["qcd-kpi", "qcd-kpi-backfill", "audit-test-debt"];

// copyCheckout(name) -> a copy of bin/ + hooks/ under TMP whose every listed bin is a fixture, so no real job ever runs.
// A fixture appends its job's name to ORDER; it tells the jobs of one bin apart by argv without the runner's
// `--target` pairs, and answers each `--target <id>=<slot>,<attempt>` with a measured ledger row.
function copyCheckout(name) {
  const copy = path.join(TMP, name);
  const filter = (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s);
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(F.ROOT, d), path.join(copy, d), { recursive: true, filter });
  const byBin = new Map();
  for (const { name: jobName, command: [bin, ...args] } of jobList(copy)) {
    assert.ok(!path.isAbsolute(bin), `${jobName}: an absolute bin cannot be swapped in the copy`);
    byBin.set(bin, Object.assign(byBin.get(bin) || {}, { [JSON.stringify(args)]: jobName }));
  }
  for (const [bin, names] of byBin) {
    fs.writeFileSync(path.join(copy, bin), `const fs = require("fs");\nconst args = [];\nconst targets = [];\nconst argv = process.argv.slice(2);\n`
      + `for (let i = 0; i < argv.length; i++) if (argv[i] === "--target") targets.push(argv[++i]); else args.push(argv[i]);\n`
      + `const key = JSON.stringify(args);\n`
      + `fs.appendFileSync(${JSON.stringify(ORDER)}, (${JSON.stringify(names)}[key] || "unlisted " + key) + "\\n");\n`
      + `for (const t of targets) {\n  const [, id, slot, attempt] = /^(.+?)=(.+),(\\d+)$/.exec(t);\n`
      + `  fs.appendFileSync(${JSON.stringify(F.ledgerPathIn(path.dirname(LOG)))}, JSON.stringify(Object.assign(${JSON.stringify(F.ledgerRow())}, `
      + `{ kpi_id: id, measured_at: slot, schedule_slot: slot, attempt: Number(attempt) })) + "\\n");\n}\n`);
  }
  return copy;
}

function shippedListCases() {
  test("3228 S6, 3383: jobs.json lists qcd-kpi measure, qcd-kpi backfill and audit-test-debt, each with its cadence and the key that stops it", () => {
    const jobs = jobList(F.ROOT);
    assert.deepStrictEqual(jobs.map((j) => j.name), REAL_ORDER);
    assert.deepStrictEqual(jobs[0].command, ["bin/qcd-kpi", "measure"]);
    assert.deepStrictEqual(jobs[1].command, ["bin/qcd-kpi", "backfill"]);
    assert.strictEqual(jobs[2].command[0], "bin/audit-test-debt");
    assert.deepStrictEqual(jobs.map((j) => j.key), ["RUN_QCD_KPI", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT"]);
    assert.deepStrictEqual(jobs.slice(1).map((j) => j.cadence), ["daily", "daily"]);
  });
  test("3228 S6: every job's bin exists in the repo", () => {
    for (const j of jobList(F.ROOT)) assert.ok(fs.existsSync(path.resolve(F.ROOT, j.command[0])), `${j.name}: ${j.command[0]}`);
  });
  test("3228 S6: with no job list given the runner reads its own jobs.json and runs measure, backfill, audit-test-debt", () => {
    const r = R.run(["run", ...TIMER], { root: copyCheckout("checkout") });
    assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
    // The runner may start measure once for the D-OIS group and once for the rest, so names are compared by first start.
    assert.deepStrictEqual([...new Set(order())], REAL_ORDER);
    assert.deepStrictEqual([...new Set(endRows(LOG).map((x) => x.name))], REAL_ORDER, "the qcd-kpi log rows come first");
  });
}

function brokenKpiSetCases() {
  test("3383: a shipped KPI set that cannot be read stops only the KPI job, says why and exits 1", () => {
    const root = copyCheckout("broken-set");
    fs.writeFileSync(path.join(root, "bin", "lib", "qcd-kpi", "sets", "v6.json"), "{");
    const r = R.run(["run", ...TIMER], { root });
    assert.deepStrictEqual([r.status, order()], [1, ["qcd-kpi-backfill", "audit-test-debt"]], String(r.stderr).slice(0, 300));
    assert.match(String(r.stderr), /qcd-kpi is not started: the KPI set is invalid/);
  });
}

module.exports = { shippedListCases, brokenKpiSetCases };
