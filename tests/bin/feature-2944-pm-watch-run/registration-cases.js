"use strict";
// Fragment of tests/bin/feature-2944-pm-watch-run.js: who holds the PM's one registration, and what ends a watch.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const { stalled } = require("./timing-cases");

const ALREADY = ["WATCH=already-registered"];
const OTHER_CLI = 900077;
// parked(W, sid, o) -> {done, go, r}: a watch held inside its first sleep until go() — a second watch can act meanwhile.
function parked(W, sid, o) {
  let go;
  const gate = new Promise((res) => { go = res; });
  let seen;
  const asleep = new Promise((res) => { seen = res; });
  const done = W.watch(sid, Object.assign({}, o, { onSleep: async (r, i) => { if (i === 1) { seen(r); await gate; } if (o.then) o.then(r, i); } }));
  return { done, go, asleep: Promise.race([asleep, done.then((r) => { throw new Error(`ended before sleeping: ${r.out}`); })]) };
}

function single(W) {
  test("a valid registration is left as it is: one line, exit 0, no wait", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.seedRecord(pm.id, { registration: W.registration(pm.sid, { cli: { pid: OTHER_CLI } }), next_at: now + W.MIN });
    const before = fs.readFileSync(W.recordFile(pm.id), "utf8");
    const r = await W.watch(pm.sid, { now });
    assert.strictEqual(r.code, 0, r.err);
    assert.deepStrictEqual(r.lines, ALREADY);
    assert.deepStrictEqual(r.sleeps, []);
    assert.strictEqual(fs.readFileSync(W.recordFile(pm.id), "utf8"), before);
  });
  test("a process start time that cannot be read is no proof of a replaced process", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.seedRecord(pm.id, { registration: W.registration(pm.sid, { cli: { pid: OTHER_CLI } }), next_at: now + W.MIN });
    assert.deepStrictEqual((await W.watch(pm.sid, { now, unreadable: true })).lines, ALREADY);
  });
  test("two starts at the same time leave one registration, and only one of them watches", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now, 50);
    const rs = await Promise.all([901, 902].map((cliPid) => W.watch(pm.sid, { now, cliPid })));
    assert.deepStrictEqual(rs.map((r) => r.lines[0]).sort(), ["WATCH=alert", "WATCH=already-registered"]);
  });
  test("while it waits, the registration names the session, the Claude Code process and the CLI", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now, 50);
    let reg = null;
    await W.watch(pm.sid, { now, onSleep: (r, i) => { if (i === 1) reg = W.record(pm.id).registration; } });
    assert.strictEqual(reg.session, pm.sid);
    assert.deepStrictEqual(reg.claude, { pid: process.pid, start_ms: W.BOOT });
    assert.deepStrictEqual(reg.cli, { pid: W.CLI_PID, start_ms: W.BOOT });
  });
}

function replaced(W) {
  const NEW = W.BOOT + 60 * W.MIN;
  const cases = {
    "the CLI process is gone": { gone: [OTHER_CLI] },
    "the CLI pid now belongs to another process": { starts: { [OTHER_CLI]: NEW } },
    "the Claude Code pid differs from the session's entry": { reg: { claude: { pid: W.OTHER_PID } } },
    "the Claude Code pid now belongs to another process": { starts: { [process.pid]: NEW } },
  };
  for (const [name, o] of Object.entries(cases)) {
    test(`a registration is replaced when ${name}`, async () => {
      const now = Date.now();
      const { pm } = stalled(W, now, 50);
      W.seedRecord(pm.id, { registration: W.registration(pm.sid, Object.assign({ cli: { pid: OTHER_CLI } }, o.reg)), next_at: now + W.MIN });
      let reg = null;
      const r = await W.watch(pm.sid, { now, gone: o.gone, starts: o.starts, onSleep: (x, i) => { if (i === 1) reg = W.record(pm.id).registration; } });
      assert.strictEqual(r.lines[0], "WATCH=alert", r.out);
      assert.strictEqual(reg.cli.pid, W.CLI_PID);
      assert.strictEqual(reg.claude.pid, process.pid);
    });
  }
  test("the same Claude Code process with a new session id takes the registration; the old CLI ends and leaves it", async () => {
    const now = Date.now();
    const old = W.pmSession({ since: "2026-11-01T00:00:00.000Z" });
    const a = parked(W, old.sid, { now, cliPid: 901 });
    await a.asleep;
    W.drop(old.sid);
    const next = W.pmSession({ id: old.id, since: "2026-11-02T00:00:00.000Z" });
    const b = parked(W, next.sid, { now, cliPid: 902, then: (r, i) => { if (i === 3) W.editPm(next.sid, { archived_at: W.iso(W.BOOT) }); } });
    await b.asleep;
    const owner = () => { const { session, cli } = W.record(old.id).registration; return [session, cli.pid]; };
    assert.deepStrictEqual(owner(), [next.sid, 902]);
    a.go();
    const ra = await a.done;
    assert.ok(W.ended(ra), ra.out);
    assert.strictEqual(ra.code, 0);
    assert.deepStrictEqual(owner(), [next.sid, 902]);
    b.go();
    await b.done;
  });
}

function endedCauses(W) {
  // Each cause appears during the wait before a judgment that would alert: the watch must end without judging.
  const cases = {
    "its session is closed": (W1, pm) => W1.drop(pm.sid),
    "it is no longer the current generation": (W1, pm) => W1.pmSession({ id: pm.id, since: "2026-11-02T00:00:00.000Z" }),
    "the PM is archived": (W1, pm) => W1.editPm(pm.sid, { archived_at: W1.iso(W1.BOOT) }),
    "the Claude Code process has another pid": (W1, pm) => W1.entry(pm.sid, { pid: W1.OTHER_PID }),
    "the Claude Code pid belongs to a newer process": (W1, pm, o) => { o.starts[process.pid] = W1.BOOT + 60 * W1.MIN; },
  };
  for (const [name, change] of Object.entries(cases)) {
    test(`the watch ends when ${name}, and takes its registration with it`, async () => {
      const now = Date.now();
      const { pm } = stalled(W, now);
      W.seedRecord(pm.id, { next_at: now + 5 * W.MIN });
      const o = { now, starts: {} };
      o.onSleep = (r, i) => { if (i === 1) { assert.strictEqual(W.record(pm.id).registration.session, pm.sid); change(W, pm, o); } };
      const r = await W.watch(pm.sid, o);
      assert.ok(W.ended(r), r.out);
      assert.strictEqual(r.code, 0, r.err);
      assert.strictEqual(W.record(pm.id).registration, null);
    });
  }
  test("a run started on an archived PM ends with exit 0, without an alert or a registration left", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.editPm(pm.sid, { archived_at: W.iso(W.BOOT) });
    const r = await W.watch(pm.sid, { now });
    assert.ok(W.ended(r), r.out);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(!W.hasRecord(pm.id) || W.record(pm.id).registration === null);
  });
  test("the watch ends when another registration took its place, and leaves that one", async () => {
    const now = Date.now();
    const { pm } = stalled(W, now);
    W.seedRecord(pm.id, { next_at: now + 5 * W.MIN });
    const foreign = W.registration(pm.sid, { cli: { pid: OTHER_CLI } });
    const r = await W.watch(pm.sid, { now, onSleep: (x, i) => { if (i === 1) W.seedRecord(pm.id, { registration: foreign, next_at: now + 5 * W.MIN }); } });
    assert.ok(W.ended(r), r.out);
    assert.strictEqual(r.code, 0, r.err);
    assert.deepStrictEqual(W.record(pm.id).registration, foreign);
  });
}

module.exports = { single, replaced, endedCauses };
