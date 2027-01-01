"use strict";
// Cases of tests/bin/feature-3383-reconcile.js: from any set of timers to the one wanted timer, also after a stop.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const F = require("./fixture");
const { LIMIT, NEW_ONLY, reconcile, start, recordKept, markedName } = require("./support");

const { timer, launchd, marker, STALE } = F;

function differenceCases() {
  for (const [label, over] of [
    ["times", STALE], ["node", { command: { ...F.COMMAND, node: "/other/node" } }], ["root", { command: { ...F.COMMAND, root: "/other/agents" } }],
    ["bash", { command: { ...F.COMMAND, bash: "/other/bash" } }], ["unreadable definition", { times: null, command: null }],
  ]) {
    test(`cron-jobs loaded with another ${label}: register is called and the marker follows`, LIMIT, async () => {
      start([timer("cron-jobs", over)], marker("cron-jobs", STALE));
      assert.strictEqual((await reconcile({ from: "session" })).code, 0);
      assert.strictEqual(F.calls("register").length, 1, label);
      assert.deepStrictEqual([F.nameState(), F.timers()[0].times, F.readJson(F.MARKER).times], [NEW_ONLY, F.TIMES, F.TIMES]);
    });
  }
}

function stageCases() {
  for (const [label, stop, midway] of [
    ["registration", { op: "register", when: "after" }, { marker: undefined, names: ["cron-jobs:loaded", "nightly-jobs:loaded"] }],
    ["the marker", { op: "release", when: "before" }, { marker: "cron-jobs", names: ["cron-jobs:loaded", "nightly-jobs:loaded"] }],
    ["the release", { op: "release", when: "after" }, { marker: "cron-jobs", names: NEW_ONLY }],
  ]) {
    test(`migration stopped after ${label}: a timer stays and the rerun converges`, LIMIT, async () => {
      start([timer("nightly-jobs")]);
      F.writeJson(F.OLD_MARKER, { ts: "2026-12-01T00:00:00.000Z", scheduler: "task-scheduler", node: "/fx/node" });
      const stopped = F.runChild({ from: "runner", timer: "nightly-jobs", scheduler: { stop }, holdsRunner: true });
      assert.strictEqual(stopped.status, 41, stopped.stderr);
      assert.deepStrictEqual([markedName(), F.nameState()], [midway.marker, midway.names]);
      const again = await reconcile({ from: "session" });
      assert.strictEqual(again.code, 0);
      assert.deepStrictEqual([F.nameState(), markedName(), fs.existsSync(F.OLD_MARKER)], [NEW_ONLY, "cron-jobs", false]);
      recordKept(label);
    });
  }
}

// systemd and crontab use the same name, so only scheduler and name together tell which timer stays.
const on = (scheduler, over) => timer("cron-jobs", { scheduler, ...over });
const keeps = () => F.calls("release").map((c) => c.args.keep);
function twoSchedulerCases() {
  const TO_SYSTEMD = { registersTo: "systemd" };
  test("crontab holds an unwanted cron-jobs and register goes to systemd: only systemd:cron-jobs stays", LIMIT, async () => {
    start([on("crontab", STALE)], marker("cron-jobs", { scheduler: "crontab", ...STALE }));
    assert.strictEqual((await reconcile({ from: "session" }, { scheduler: TO_SYSTEMD })).code, 0);
    assert.deepStrictEqual([F.calls("register").length, keeps(), F.ids()], [1, ["systemd:cron-jobs"], ["systemd:cron-jobs"]]);
    const m = F.readJson(F.MARKER);
    assert.deepStrictEqual([F.timers()[0].times, m.scheduler, m.name, m.times], [F.TIMES, "systemd", "cron-jobs", F.TIMES]);
    recordKept("crontab to systemd");
  });
  test("the same, stopped before the release: the rerun removes the crontab timer without another register", LIMIT, async () => {
    start([on("crontab", STALE)], marker("cron-jobs", { scheduler: "crontab", ...STALE }));
    const stopped = F.runChild({ from: "session", scheduler: { ...TO_SYSTEMD, stop: { op: "release", when: "before" } } });
    assert.strictEqual(stopped.status, 41, stopped.stderr);
    assert.deepStrictEqual(F.ids(), ["crontab:cron-jobs", "systemd:cron-jobs"]);
    assert.strictEqual((await reconcile({ from: "session" }, { scheduler: TO_SYSTEMD })).code, 0);
    assert.deepStrictEqual([F.calls("register").length, F.ids(), F.readJson(F.MARKER).scheduler], [1, ["systemd:cron-jobs"], "systemd"]);
  });
  for (const [first, second] of [["systemd", "crontab"], ["crontab", "systemd"]]) {
    test(`a wanted cron-jobs in both, ${first} listed first: it stays alone and nothing is registered`, LIMIT, async () => {
      start([on(first), on(second)], marker("cron-jobs", { scheduler: second }));
      assert.strictEqual((await reconcile({ from: "session" })).code, 0);
      assert.deepStrictEqual([F.calls("register"), keeps(), F.ids(), F.readJson(F.MARKER).scheduler], [[], [`${first}:cron-jobs`], [`${first}:cron-jobs`], first]);
      recordKept(`${first} first`);
    });
  }
}

function sideCases() {
  for (const [label, a, b, keep, registers] of [
    [".a matches, .b does not", {}, STALE, "cron-jobs.a", 0],
    [".b matches, .a does not", STALE, {}, "cron-jobs.b", 0],
    [".a disabled, .b matches", { state: "disabled" }, {}, "cron-jobs.b", 0],
    [".a matches, .b disabled", {}, { state: "disabled" }, "cron-jobs.a", 0],
    [".a loaded with old times, .b disabled", STALE, { state: "disabled" }, "cron-jobs.b", 1],
    [".a disabled, .b loaded with old times", { state: "disabled" }, STALE, "cron-jobs.a", 1],
  ]) {
    test(`${label}: ${keep} stays alone`, LIMIT, async () => {
      start([launchd("cron-jobs.a", a), launchd("cron-jobs.b", b)], marker("cron-jobs.a", { scheduler: "launchd" }));
      assert.strictEqual((await reconcile({ from: "session" })).code, 0, "a loaded new name is not the disabled case");
      assert.deepStrictEqual([F.nameState(), markedName(), F.calls("register").length], [[`${keep}:loaded`], keep, registers]);
      recordKept(label);
    });
  }
  for (const [label, only, want] of [["only .a with old times", "cron-jobs.a", "cron-jobs.b"], ["only .b with old times", "cron-jobs.b", "cron-jobs.a"]]) {
    test(`${label}: the other side is registered before it is released`, LIMIT, async () => {
      start([launchd(only, STALE)], marker(only, { scheduler: "launchd", ...STALE }));
      assert.strictEqual((await reconcile({ from: "session" })).code, 0);
      assert.deepStrictEqual(F.calls().map((c) => [c.op, c.args.name || c.args.keep]), [["register", want], ["release", `launchd:${want}`]]);
      assert.deepStrictEqual([F.nameState(), markedName()], [[`${want}:loaded`], want]);
    });
  }
}

const BOTH = [
  { label: "timer .a", timer: "cron-jobs.a", marked: "cron-jobs.b", keep: "cron-jobs.a" },
  { label: "timer .b", timer: "cron-jobs.b", marked: "cron-jobs.a", keep: "cron-jobs.b" },
  { label: "an old timer, marker on .b", timer: "nightly-jobs", marked: "cron-jobs.b", keep: "cron-jobs.b" },
  { label: "no timer, marker on .b", timer: undefined, marked: "cron-jobs.b", keep: "cron-jobs.b" },
  { label: "no timer and no marker", timer: undefined, marked: null, keep: "cron-jobs.a" },
];
const FAIL = { registerFails: true };
const STAGES = [
  ["before the registration", { stop: { op: "register", when: "before" } }], ["after the registration", { stop: { op: "register", when: "after" } }],
  ["before the release", { stop: { op: "release", when: "before" } }], ["after the release", { stop: { op: "release", when: "after" } }],
  ["on a failed registration", FAIL],
];
const seedBoth = (c) => start([launchd("cron-jobs.a", STALE), launchd("cron-jobs.b", { times: ["2:00"] })], c.marked && marker(c.marked, { scheduler: "launchd" }));
function bothSidesCases() {
  for (const c of BOTH) {
    const other = c.keep === "cron-jobs.a" ? "cron-jobs.b" : "cron-jobs.a";
    test(`${c.label}: ${c.keep} runs until ${other} is registered`, LIMIT, async () => {
      seedBoth(c);
      assert.strictEqual((await reconcile({ from: "session", timer: c.timer })).code, 0);
      assert.deepStrictEqual(F.calls("register").map((x) => x.args.name), [other]);
      assert.deepStrictEqual([F.nameState(), markedName()], [[`${other}:loaded`], other]);
    });
    test(`${c.label}: at every stop the marker names a loaded timer`, LIMIT, async () => {
      for (const [stage, opts] of STAGES) {
        seedBoth(c);
        const r = F.runChild({ from: "session", timer: c.timer, scheduler: opts });
        if (opts === FAIL) assert.deepStrictEqual([r.status, r.result && r.result.code], [0, 1], `${stage}: ${r.stderr}`);
        else assert.strictEqual(r.status, 41, `${stage}: ${r.stderr}`);
        const marked = F.timers().find((t) => t.name === markedName());
        assert.ok(marked && marked.state === "loaded", `${stage}: marker ${markedName()}, timers ${F.nameState()}`);
        if (opts === FAIL) assert.deepStrictEqual([marked.name, F.readJson(F.MARKER).times], [c.keep, marked.times], `${stage}: the marker is not on the kept side`);
        assert.strictEqual((await reconcile({ from: "session" })).code, 0, `${stage}: rerun`);
        assert.deepStrictEqual([F.timers().length, F.timers()[0].times, markedName()], [1, F.TIMES, F.timers()[0].name], `${stage}: rerun`);
      }
    });
  }
}

module.exports = {differenceCases, stageCases, twoSchedulerCases, sideCases, bothSidesCases };
