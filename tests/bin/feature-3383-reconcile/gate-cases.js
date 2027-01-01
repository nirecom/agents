"use strict";
// Cases of tests/bin/feature-3383-reconcile.js: who may change the timers, and when a change is refused or undone.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const F = require("./fixture");
const { LIMIT, NEW_ONLY, reconcile, start, recordKept, hold, text } = require("./support");

const { timer, launchd, marker, STALE } = F;

function ownRunnerCases() {
  test("the record moved to another PC: the runner releases its own timer last", LIMIT, async () => {
    start([timer("cron-jobs"), timer("nightly-jobs")], marker("cron-jobs"));
    const own = hold("runner");
    const r = await reconcile({ from: "runner", timer: "cron-jobs", runnerLock: own }, { action: "release" });
    own.release();
    assert.strictEqual(r.code, 0);
    assert.deepStrictEqual(F.calls().map((c) => [c.op, c.args.keep || null, c.args.timer]), [["release", null, "cron-jobs"]]);
    assert.deepStrictEqual([F.timers(), fs.existsSync(F.MARKER)], [[], false]);
    recordKept("moved");
  });
  test("CRON_JOBS_SCHEDULE changed: the runner registers the new times with its own timer name", LIMIT, async () => {
    start([timer("cron-jobs")], marker("cron-jobs"));
    F.writeJson(F.at("config", ".env"), "CRON_JOBS_SCHEDULE=4:00; 16:30\n");
    const own = hold("runner");
    const r = await reconcile({ from: "runner", timer: "cron-jobs", runnerLock: own });
    own.release();
    assert.strictEqual(r.code, 0);
    assert.strictEqual(F.calls("register")[0].args.timer, "cron-jobs");
    assert.deepStrictEqual([F.timers()[0].times, F.readJson(F.MARKER).times], [["4:00", "16:30"], ["4:00", "16:30"]]);
  });
}

function otherRunnerCases() {
  for (const [label, from, timers, code, registered] of [
    ["installer, a loaded timer", "installer", [timer("cron-jobs", STALE)], 0, 0],
    ["session, only an old timer", "session", [timer("nightly-jobs")], 0, 0],
    ["pm, no timer at all", "pm", [], 0, 1],
    ["session, only a definition file", "session", [timer("cron-jobs", { state: "file-only" })], 0, 1],
    ["installer, a disabled timer", "installer", [timer("cron-jobs", { state: "disabled" })], 3, 0],
    ["pm, a disabled timer", "pm", [timer("cron-jobs", { state: "disabled" })], 3, 0],
  ]) {
    test(`${label}: exit ${code}, the requests are processed, ${registered} registration`, LIMIT, () => {
      start(timers);
      const before = F.nameState();
      const other = hold("runner");
      const r = F.runChild({ from });
      other.release();
      assert.strictEqual(r.status, 0, r.stderr);
      assert.deepStrictEqual([r.result.code, r.result.requests, F.calls("register").length], [code, 1, registered]);
      if (!registered) {
        assert.deepStrictEqual([F.calls(), F.nameState()], [[], before]);
        assert.notStrictEqual(text(r.result), "", "nothing tells who applies the change");
      }
      recordKept(label);
    });
  }
  test("a PM command during the runner's finish waits for change.lock and then applies the change itself", LIMIT, async () => {
    start([timer("cron-jobs", STALE)], marker("cron-jobs", STALE));
    const runner = hold("runner");
    const change = hold("change");
    const pending = F.startChild({ from: "pm", changeWaitMs: 40000 });
    await new Promise((r) => setTimeout(r, 2500));
    const early = F.calls();
    runner.release();
    change.release();
    const r = await pending;
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([early, r.result.code, F.timers()[0].times], [[], 0, F.TIMES]);
  });
  test("change.lock not taken in time: exit 1 and nothing is processed or changed", LIMIT, () => {
    start([timer("nightly-jobs")]);
    const change = hold("change");
    const r = F.runChild({ from: "pm", changeWaitMs: 300 });
    change.release();
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.result.code, r.result.requests, F.calls(), F.nameState()], [1, 0, [], ["nightly-jobs:loaded"]]);
  });
}

function forbiddenCases() {
  for (const action of ["hold", "skip"]) {
    test(`${action}: exit 3 and no timer changes`, LIMIT, async () => {
      start([timer("nightly-jobs"), timer("cron-jobs", STALE)]);
      const r = await reconcile({ from: "installer" }, { action });
      assert.deepStrictEqual([r.code, F.calls(), fs.existsSync(F.MARKER)], [3, [], false]);
    });
  }
  test("an unreadable list: `run` registers nothing (exit 3), `release` still releases every name", LIMIT, async () => {
    start([timer("cron-jobs")]);
    const r = await reconcile({ from: "installer" }, { scheduler: { listFails: true } });
    assert.deepStrictEqual([r.code, F.calls()], [3, []]);
    await reconcile({ from: "installer" }, { action: "release", scheduler: { listFails: true } });
    assert.deepStrictEqual([F.calls("register"), F.calls("release").length, F.timers()], [[], 1, []]);
  });
  test("the list fails after register: exit 3, no marker, nothing released, the reason is logged, and the next run finishes", LIMIT, async () => {
    start([timer("nightly-jobs")]);
    const r = await reconcile({ from: "session" }, { scheduler: { listFailsAfterRegister: true } });
    assert.deepStrictEqual([r.code, F.calls().map((c) => c.op), fs.existsSync(F.MARKER)], [3, ["register"], false]);
    assert.deepStrictEqual(F.nameState(), ["cron-jobs:loaded", "nightly-jobs:loaded"]);
    assert.ok(F.jobLogRows().some((x) => x.event === "decision" && /cannot inspect/.test(x.reason)), `the reason of the list is not logged: ${JSON.stringify(F.jobLogRows())}`);
    assert.strictEqual((await reconcile({ from: "session" })).code, 0);
    assert.deepStrictEqual([F.calls("register").length, F.nameState(), F.readJson(F.MARKER).name], [1, NEW_ONLY, "cron-jobs"]);
    recordKept("list after register");
  });
  test("a release that leaves a timer: exit 1 and its name is shown", LIMIT, async () => {
    start([timer("cron-jobs"), timer("nightly-jobs")]);
    const r = await reconcile({ from: "session" }, { action: "release", scheduler: { releaseLeaves: ["nightly-jobs"] } });
    assert.strictEqual(r.code, 1);
    assert.match(text(r), /nightly-jobs/);
  });
}

function failedRegisterCases() {
  for (const [label, opts, left] of [
    ["fails without a mark", { registerFails: true }, ["nightly-jobs:loaded"]],
    ["times out without a mark", { registerTimesOut: true }, ["nightly-jobs:loaded"]],
    ["fails with a mark", { registerFails: true, markDuringRegister: true }, []],
    ["times out with a mark", { registerTimesOut: true, markDuringRegister: true }, []],
  ]) {
    test(`register ${label}: exit 1, timers left ${left.length}, no new marker`, LIMIT, async () => {
      start([timer("nightly-jobs")]);
      const own = hold("runner");
      const r = await reconcile({ from: "runner", timer: "nightly-jobs", runnerLock: own }, { scheduler: opts });
      own.release();
      assert.deepStrictEqual([r.code, F.nameState(), fs.existsSync(F.MARKER)], [1, left, false]);
      assert.deepStrictEqual(F.calls("release").map((c) => c.args.timer), left.length ? [] : ["nightly-jobs"]);
      recordKept(label);
    });
  }
}

const OWN_START = Date.parse("2026-12-10T03:00:00.000Z");
const mark = (iso) => ({ v: 1, at: iso });
const OLD = mark("2026-12-10T02:59:00.000Z");
const LATE = mark("2026-12-10T03:00:30.000Z");
function markCases() {
  for (const [label, from, value, lifted] of [
    ["installer, written before its start", "installer", OLD, true], ["installer, unreadable", "installer", "{broken", true],
    ["installer, written after its start", "installer", LATE, false], ["session, written before its start", "session", OLD, false],
  ]) {
    test(`${label}: ${lifted ? "lifted and registered" : "kept and released"}`, LIMIT, async () => {
      start([]);
      F.writeJson(F.UNINSTALLED, value);
      await reconcile({ from }, { ownStartMs: OWN_START });
      assert.deepStrictEqual([fs.existsSync(F.UNINSTALLED), F.timers().length], [!lifted, lifted ? 1 : 0]);
      if (!lifted) assert.deepStrictEqual([F.readJson(F.UNINSTALLED), F.calls("register")], [value, []]);
    });
  }
  for (const when of ["before", "after"]) {
    test(`a mark written just ${when} the rename that lifts the old one is not lost`, LIMIT, async (t) => {
      start([]);
      F.writeJson(F.UNINSTALLED, OLD);
      const real = fs.renameSync;
      let hit = false;
      t.mock.method(fs, "renameSync", (from, to) => {
        const lifting = !hit && String(from).endsWith("uninstalled.json");
        if (lifting) hit = true;
        if (lifting && when === "before") F.writeJson(F.UNINSTALLED, LATE);
        real(from, to);
        if (lifting && when === "after") F.writeJson(F.UNINSTALLED, LATE);
      });
      await reconcile({ from: "installer" }, { ownStartMs: OWN_START });
      assert.ok(hit, "the mark was not lifted by a rename");
      assert.deepStrictEqual([F.readJson(F.UNINSTALLED), F.timers()], [LATE, []]);
    });
  }
}

const OWN_TIMER = { runner: "cron-jobs", "legacy-audit": "audit-test-debt" };
function disabledCases() {
  for (const from of ["installer", "pm", "runner", "session", "legacy-audit"]) {
    const revives = from === "installer" || from === "pm";
    for (const legacy of [[], [timer("audit-test-debt")]]) {
      const seed = () => start([timer("cron-jobs", { state: "disabled" }), ...legacy]);
      const act = async (action) => {
        const own = from === "runner" ? hold("runner") : undefined;
        try { return await reconcile({ from, timer: OWN_TIMER[from], runnerLock: own }, { action }); } finally { if (own) own.release(); }
      };
      test(`${from}, ${legacy.length} old timer, run: ${revives ? "enabled again" : "left disabled, exit 3"}`, LIMIT, async () => {
        seed();
        const before = F.nameState();
        const r = await act("run");
        assert.deepStrictEqual([r.code, F.nameState()], revives ? [0, NEW_ONLY] : [3, before]);
        if (revives) assert.strictEqual([].concat(r.lines).filter((l) => /cron-jobs/.test(l)).length, 1, `lines: ${text(r)}`);
        else assert.deepStrictEqual(F.calls(), []);
        assert.ok(F.jobLogRows().some((x) => x.event === "decision" && x.reason), "no decision row in the job log");
        recordKept(from);
      });
      test(`${from}, ${legacy.length} old timer, not the primary host: the disabled timer goes too`, LIMIT, async () => {
        seed();
        assert.strictEqual((await act("release")).code, 0);
        assert.deepStrictEqual([F.timers(), F.calls("register")], [[], []]);
        recordKept(from);
      });
    }
  }
  test("both launchd sides disabled: session leaves them, installer enables one", LIMIT, async () => {
    const sides = [launchd("cron-jobs.a", { state: "disabled" }), launchd("cron-jobs.b", { state: "disabled" })];
    start(sides);
    assert.deepStrictEqual([(await reconcile({ from: "session" })).code, F.calls()], [3, []]);
    start(sides);
    assert.deepStrictEqual([(await reconcile({ from: "installer" })).code, F.nameState()], [0, ["cron-jobs.a:loaded"]]);
  });
}

module.exports = { ownRunnerCases, otherRunnerCases, forbiddenCases, failedRegisterCases, markCases, disabledCases };
