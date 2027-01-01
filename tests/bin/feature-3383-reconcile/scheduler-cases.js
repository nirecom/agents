"use strict";
// Cases of tests/bin/feature-3383-reconcile.js: scheduler.js, the adapter over the registration script, with a fake spawn.
const assert = require("node:assert");
const { test } = require("node:test");
const F = require("./fixture");
const { LIMIT } = require("./support");

const adapter = (reply, seen = []) => F.load("bin/lib/cron-jobs/scheduler.js").createScheduler({
  scriptPath: F.at("no-such-script"),
  spawn: (cmd, args, opts) => { seen.push({ args, line: [cmd, ...args].join(" "), opts }); return { status: 0, stdout: "", stderr: "", error: undefined, ...reply }; },
});
const failed = (code) => ({ status: null, error: Object.assign(new Error("fixture"), { code }) });
const entry = (name, state, times, command) => `TIMER=${name}\nSTATE=${state}\nTIMES=${times}\nCOMMAND=${command}\n`;
const RUN = "/fx/node /fx/agents/bin/cron-jobs run --timer cron-jobs --bash /fx/bash";

function listCases() {
  for (const [label, reply, want] of [
    ["no registration", {}, []],
    ["one loaded", { stdout: entry("launchd:cron-jobs.a", "loaded", "3:00;15:00", RUN) }, [["launchd", "cron-jobs.a", "loaded", F.TIMES, F.COMMAND]]],
    ["the same name in two schedulers", { stdout: entry("systemd:cron-jobs", "loaded", "3:00", RUN) + entry("crontab:cron-jobs", "loaded", "3:00", RUN) },
      [["systemd", "cron-jobs", "loaded", ["3:00"], F.COMMAND], ["crontab", "cron-jobs", "loaded", ["3:00"], F.COMMAND]]],
    ["CRLF output", { stdout: entry("systemd:cron-jobs", "loaded", "3:00", RUN).replace(/\n/g, "\r\n") }, [["systemd", "cron-jobs", "loaded", ["3:00"], F.COMMAND]]],
    ["quoted paths with spaces", { stdout: entry("task-scheduler:cron-jobs", "loaded", "3:00", '"C:/Program Files/node.exe" "C:/fx root/bin/cron-jobs" run --timer cron-jobs --bash "C:/Program Files/bash.exe"') },
      [["task-scheduler", "cron-jobs", "loaded", ["3:00"], { node: "C:/Program Files/node.exe", root: "C:/fx root", bash: "C:/Program Files/bash.exe" }]]],
    ["disabled and file-only with an unreadable definition", { stdout: entry("crontab:nightly-jobs", "disabled", "3:00", RUN) + entry("systemd:audit-test-debt", "file-only", "?", "?") },
      [["crontab", "nightly-jobs", "disabled", ["3:00"], F.COMMAND], ["systemd", "audit-test-debt", "file-only", null, null]]],
  ]) {
    test(`list: ${label}`, LIMIT, () => {
      const got = adapter(reply).list();
      assert.strictEqual(got.ok, true, label);
      assert.deepStrictEqual(got.timers.map((t) => [t.scheduler, t.name, t.state, t.times, t.command]), want, label);
    });
  }
  for (const [label, reply] of [
    ["exit 3", { status: 3 }], ["exit 3 after a partial output", { status: 3, stdout: entry("systemd:cron-jobs", "loaded", "3:00", RUN) }],
    ["a spawn error", failed("ENOENT")], ["a timeout", failed("ETIMEDOUT")],
    ["an unknown state", { stdout: entry("systemd:cron-jobs", "running", "3:00", RUN) }], ["a missing state line", { stdout: "TIMER=systemd:cron-jobs\nTIMES=3:00\n" }],
    ["output that is no list", { stdout: "unexpected\n" }],
  ]) {
    test(`list: ${label} is "cannot tell", not an empty list`, LIMIT, () => {
      const got = adapter(reply).list();
      assert.strictEqual(got.ok, false, label);
      assert.ok(got.reason, `${label}: no reason`);
    });
  }
}

const ASK = { name: "cron-jobs.b", times: F.TIMES, node: "/fx/node", bash: "/fx/bash", timer: "cron-jobs.a" };
function changeCases() {
  for (const [label, reply, ok, timedOut, exitCode] of [
    ["exit 0", { status: 0 }, true, false, 0], ["exit 1", { status: 1, stderr: "fixture" }, false, false, 1], ["a timeout", failed("ETIMEDOUT"), false, true, null],
  ]) {
    test(`register: ${label}`, LIMIT, () => {
      const seen = [];
      const got = adapter(reply, seen).register(ASK);
      assert.deepStrictEqual([got.ok, Boolean(got.timedOut), got.exitCode], [ok, timedOut, exitCode], label);
      for (const part of ["register", "cron-jobs.b", "3:00;15:00", "/fx/node", "/fx/bash", "cron-jobs.a"]) assert.ok(seen[0].line.includes(part), `${label}: ${part} not passed: ${seen[0].line}`);
      assert.ok(seen[0].opts && seen[0].opts.timeout > 0 && seen[0].opts.timeout <= 50000, `${label}: the script has no time limit within 50 s`);
    });
  }
  for (const [label, reply, ok, leftovers] of [
    ["nothing left", { status: 0 }, true, []],
    ["two left", { status: 1, stdout: "LEFTOVER=launchd:cron-jobs.a\nLEFTOVER=crontab:nightly-jobs\n" }, false, [{ scheduler: "launchd", name: "cron-jobs.a" }, { scheduler: "crontab", name: "nightly-jobs" }]],
    ["cannot inspect what is left", { status: 1 }, false, []], ["a timeout", failed("ETIMEDOUT"), false, []],
  ]) {
    test(`release: ${label}`, LIMIT, () => {
      const seen = [];
      const got = adapter(reply, seen).release({ keep: "systemd:cron-jobs", timer: "nightly-jobs" });
      assert.deepStrictEqual([got.ok, got.leftovers], [ok, leftovers], label);
      const { args } = seen[0];
      assert.ok(args.includes("release"), `${label}: ${seen[0].line}`);
      assert.deepStrictEqual([args[args.indexOf("--keep") + 1], args[args.indexOf("--timer") + 1]], ["systemd:cron-jobs", "nightly-jobs"], label);
    });
  }
  test("release without keep passes no --keep", LIMIT, () => {
    const seen = [];
    adapter({ status: 0 }, seen).release({ timer: "cron-jobs" });
    assert.deepStrictEqual([seen.length, seen[0].args.includes("--keep")], [1, false]);
  });
}

module.exports = { listCases, changeCases };
