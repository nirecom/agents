"use strict";
// Cases of tests/bin/feature-3228-cron-jobs.js: arguments and exit codes of cli.js.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { F, LIMIT, world } = require("./runner-world");
const { STATE, LOG, R, job, order } = require("./job-world");

const main = (argv, w) => F.load("bin/lib/cron-jobs/cli.js").main(argv, { ...w.deps, io: { out: () => {}, err: (l) => w.events.push(`err:${l}`) } });
function argumentCases() {
  for (const argv of [[], ["nope"], ["run"], ["run", "--timer"], ["run", "--timer", "other"], ["run", "--timer", "cron-jobs", "--bash"], ["run", "--timer", "cron-jobs", "--jobs", "x"],
    ["reconcile"], ["reconcile", "--from"], ["reconcile", "--from", "runner"], ["reconcile", "--from", "other"], ["reconcile", "--from", "pm", "extra"], ["resolve-bash", "extra"]]) {
    test(`cron-jobs ${argv.join(" ")}: exit 2 and nothing runs`, LIMIT, async () => {
      const w = world();
      assert.strictEqual(await main(argv, w), 2);
      assert.deepStrictEqual([w.jobs, w.reconciled, F.calls(), w.events.some((e) => e.startsWith("err:"))], [[], [], [], true]);
    });
  }
  for (const timer of ["cron-jobs", "cron-jobs.a", "cron-jobs.b", "nightly-jobs"]) {
    test(`run --timer ${timer} is accepted and reaches the runner`, LIMIT, async () => {
      const w = world({ timers: [F.timer(timer)] });
      assert.strictEqual(await main(["run", "--timer", timer, "--bash", "/fx/bash"], w), 0);
      assert.deepStrictEqual([w.jobs.length, w.jobs[0].env.AGENTS_BASH_PATH, w.reconciled[0].timer], [3, "/fx/bash", timer]);
    });
  }
  for (const from of ["installer", "pm", "session", "legacy-audit"]) {
    test(`reconcile --from ${from}: the code of reconcile is the exit code`, LIMIT, async () => {
      for (const code of [0, 1, 3]) {
        const w = world();
        w.deps.reconcile = async (args) => { w.reconciled.push(args); return { code, action: "run", lines: [] }; };
        assert.deepStrictEqual([await main(["reconcile", "--from", from], w), w.reconciled.map((a) => a.from)], [code, [from]]);
      }
    });
  }
}

// #3383 drops the flags `--mark-installed` / `--clear-install-marker` (#3228 reopen D4): `reconcile` alone writes and
// clears the marker (its write and clear are in tests/hooks/feature-3228-cron-jobs-files.js). An old installer that
// still passes a flag gets a usage error, no job and an untouched marker.
const MARKER = path.join(STATE, "logs", "cron-jobs-install.json");
const SEEDED = "{\"v\":1,\"scheduler\":\"launchd\"}\n";
const seedMarker = () => { fs.mkdirSync(path.dirname(MARKER), { recursive: true }); fs.writeFileSync(MARKER, SEEDED); };
const flags = (...args) => R.run(args, { jobs: [job("never", 0)] });
function retiredFlagCases() {
  test("3383: --mark-installed <scheduler> is a usage error and writes no marker", () => {
    assert.strictEqual(flags("--mark-installed", "task-scheduler").status, 2);
    assert.strictEqual(fs.existsSync(MARKER), false);
  });
  test("3228 D4: --mark-installed runs no job, writes no cron-jobs.jsonl row and touches no timer", () => {
    flags("--mark-installed", "crontab");
    assert.deepStrictEqual([order(), fs.existsSync(LOG), R.calls()], [[], false, []]);
  });
  test("3383: --mark-installed over an existing marker leaves its bytes as they were", () => {
    seedMarker();
    assert.strictEqual(flags("--mark-installed", "systemd").status, 2);
    assert.strictEqual(fs.readFileSync(MARKER, "utf8"), SEEDED);
  });
  test("3383: --clear-install-marker is a usage error, keeps the marker and runs no job", () => {
    seedMarker();
    assert.strictEqual(flags("--clear-install-marker").status, 2);
    assert.deepStrictEqual([fs.readFileSync(MARKER, "utf8"), order()], [SEEDED, []]);
  });
  test("3383: --clear-install-marker with no marker is a usage error too and creates none", () => {
    assert.strictEqual(flags("--clear-install-marker").status, 2);
    assert.strictEqual(fs.existsSync(MARKER), false);
  });
  test("3228 D4: --mark-installed without a scheduler fails and writes no marker", () => {
    assert.strictEqual(flags("--mark-installed").status, 2);
    assert.deepStrictEqual([fs.existsSync(MARKER), order()], [false, []]);
  });
}

module.exports = { argumentCases, retiredFlagCases };
