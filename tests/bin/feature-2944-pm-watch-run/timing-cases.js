"use strict";
// Fragment of tests/bin/feature-2944-pm-watch-run.js: exit codes, the wait before a judgment, and a failed read.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// stalled(W) -> {pm, sid}: a PM session and one workflow session of its issue, idle for `idle` minutes at now.
function stalled(W, now, idle = 90) {
  const pm = W.pmSession();
  const sid = W.worker({ pmId: pm.id, name: "worker" });
  W.say(sid, now - idle * W.MIN);
  return { pm, sid };
}

function exitCodes(W) {
  test("a usage error exits 2 and registers nothing", async () => {
    for (const argv of [[], ["bogus"], ["run", "--x"]]) {
      const pm = W.pmSession();
      const r = await W.watch(pm.sid, { argv });
      assert.strictEqual(r.code, 2, JSON.stringify(argv));
      assert.strictEqual(W.hasRecord(pm.id), false);
    }
  });
  test("no session, a session that is not a PM session, or a record that cannot be written exits 1", async () => {
    assert.strictEqual((await W.watch(undefined)).code, 1);
    assert.strictEqual((await W.watch(W.worker())).code, 1);
    const pm = W.pmSession();
    fs.writeFileSync(path.dirname(W.recordFile(pm.id)), "a file where the record dir goes");
    assert.strictEqual((await W.watch(pm.sid)).code, 1);
  });
  test("an alert exits 0", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    const r = await W.watch(pm.sid, { now });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.lines[0], "WATCH=alert");
  });
}

function waits(W) {
  const { MIN } = W;
  test("a restart before the judgment time waits only the rest, in slices of at most 60 s", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.seedRecord(pm.id, { next_at: now + 7 * MIN + 500 });
    const r = await W.watch(pm.sid, { now });
    assert.strictEqual(r.lines[0], "WATCH=alert");
    assert.ok(r.slept >= 7 * MIN + 500 && r.slept < 8 * MIN, `slept ${r.slept} ms`);
    assert.ok(r.sleeps.every((ms) => ms > 0 && ms <= MIN), JSON.stringify(r.sleeps));
  });
  test("a passed or an absent judgment time judges at once", async () => {
    for (const next of [-1, -600 * MIN, null]) {
      W.fresh();
      const now = Date.now();
      const { pm } = stalled(W, now);
      if (next !== null) W.seedRecord(pm.id, { next_at: now + next });
      const r = await W.watch(pm.sid, { now });
      assert.strictEqual(r.lines[0], "WATCH=alert", String(next));
      assert.deepStrictEqual(r.sleeps, []);
    }
  });
  test("a PC sleep that jumps the clock past the judgment time ends the wait", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.seedRecord(pm.id, { next_at: now + 14 * MIN });
    const r = await W.watch(pm.sid, { now, onSleep: (x, i) => { if (i === 1) x.now += 300 * MIN; } });
    assert.strictEqual(r.lines[0], "WATCH=alert");
    assert.strictEqual(r.sleeps.length, 1);
  });
  test("a judgment with nothing to report sets the next one 15 minutes later and prints nothing until it alerts", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now, 50);
    let next = null;
    const r = await W.watch(pm.sid, { now, onSleep: (x, i) => { if (i === 1) { next = W.record(pm.id).next_at; assert.strictEqual(x.out, ""); } } });
    assert.strictEqual(next, now + 15 * MIN);
    assert.strictEqual(r.slept, 15 * MIN);
    assert.match(W.only(r, "STALLED")[0], / idle_min=65( |$)/);
  });
}

function readFailure(W) {
  test("sessions that cannot be read during one judgment do not end the watch; the next judgment alerts", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    const away = `${W.SESSIONS}-away`;
    const back = () => { if (fs.existsSync(away)) { fs.rmSync(W.SESSIONS); fs.renameSync(away, W.SESSIONS); } };
    // Registration needs the sessions entry, so the entries go away only once the wait has started.
    W.seedRecord(pm.id, { next_at: now + W.MIN });
    try {
      const r = await W.watch(pm.sid, { now, onSleep: (x, i) => {
        if (i === 1) { fs.renameSync(W.SESSIONS, away); fs.writeFileSync(W.SESSIONS, "not a directory"); }
        if (i === 2) { assert.strictEqual(x.out, ""); back(); }
      } });
      assert.strictEqual(r.code, 0, r.err);
      assert.strictEqual(r.lines[0], "WATCH=alert");
      assert.ok(r.sleeps.length > 2, "the failed judgment was waited over");
    } finally { back(); }
  });
  test("an issue state that cannot be read does not end the watch; the wait is reported once it can be read", async () => {
    const pm = W.pmSession();
    W.worker({ pmId: pm.id, name: "waiter", waits: [5001] });
    const now = Date.now();
    const r = await W.watch(pm.sid, { now, onSleep: (x, i) => { if (i === 3) W.forge.set(5001, "CLOSED"); } });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(W.only(r, "WAIT_CLOSED").length, 1);
    assert.strictEqual(r.slept, W.INTERVAL_MS);
  });
}

module.exports = { exitCodes, waits, readFailure, stalled };
