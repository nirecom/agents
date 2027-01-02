"use strict";
// Cases of ../feature-3334-handover-signal.js: what the upstream's own Stop does with its signal, and the two commands
// that answer it. Registered through the entry only.

const { test, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/session-handover-fixture");

const { P } = F;
const hook = F.load("hooks/stop-session-handover.js");
const WATCH = { type: "shell", status: "running", command: 'node "$AGENTS_MAIN_ROOT/bin/pm-watch" run' };

// due(o) -> a launched session whose compaction signal holds; stop(input) runs its Stop hook.
function due(o = {}) {
  const sid = F.nextSid();
  if (o.pm) P.seedPm(sid, P.pm({ id: `pm-${sid.slice(0, 8)}`, name: "Ops" }), {});
  else F.workflowAt("run_tests", { sid });
  F.putControl(sid, Object.assign({ compactions: F.DUE, offered_at: F.iso(F.T0) }, o.pm ? {} : { armed_step: "write_code" }, o.ready === false ? {} : { ready_at: F.iso(F.T0) }));
  const s = F.launched(sid);
  let clock = F.T0 + F.SEC;
  const relays = [];
  const deps = {
    now: () => clock,
    sleep: async (ms) => { clock += ms; assert.ok(clock < F.T0 + 400 * F.SEC, "waited past its own limit"); },
    relay: (r) => { relays.push(r); if (r.kind === "run" && !o.idleRun) F.putTicket(Object.assign(F.getTicket(r.ticketId), o.ending || { status: "cancelled", reason: "spawn-failed" })); },
  };
  const stop = (input = { background_tasks: [] }) => hook.run(Object.assign({ session_id: sid, cwd: F.REPO, hook_event_name: "Stop" }, input), deps);
  return Object.assign(s, { stop, relays, control: () => F.getControl(sid) });
}
const given = (s) => assert.deepStrictEqual([F.ticketIds(), s.control().hold_until, s.control().armed_step], [[], F.DUE + 1, undefined], "not put off to the next compaction");
const text = (out) => `${(out && out.reason) || ""}${(out && out.systemMessage) || ""}`;

function stop() {
  beforeEach(() => F.clearTickets());
  test("one ticket is issued for the session, and a failure comes back as the reason to go on", async () => {
    const s = due();
    const out = await s.stop();
    const [id, ...more] = F.ticketIds();
    assert.deepStrictEqual(more, []);
    const t = F.getTicket(id);
    assert.deepStrictEqual([t.session_type, t.signal, t.upstream.sid, t.upstream.attach_id, t.upstream.launch_id, t.upstream.next_step],
      ["workflow", "compactions", s.sid, s.attachId, s.launchId, "run_tests"]);
    assert.deepStrictEqual(s.relays[0], { kind: "run", ticketId: id });
    assert.strictEqual(out.decision, "block");
    assert.ok(out.reason);
  });
  test("a PM session hands over without any step", async () => {
    const s = due({ pm: true });
    await s.stop();
    assert.strictEqual(F.getTicket(F.ticketIds()[0]).session_type, "pm");
  });
  test("a `run` that never settles its ticket is cancelled by the waiting Stop at its own limit", async () => {
    const s = due({ idleRun: true });
    const out = await s.stop();
    const [id] = F.ticketIds();
    assert.deepStrictEqual(s.relays[0], { kind: "run", ticketId: id });
    const t = F.getTicket(id);
    assert.strictEqual(t.status, "cancelled");
    assert.ok(t.reason, "no reason in the ticket");
    assert.strictEqual(out.decision, "block");
    assert.ok(out.reason);
  });
  test("an established handover lets the turn end", async () => {
    const out = await due({ ending: { status: "established" } }).stop();
    assert.ok(!out || !out.decision);
  });
  test("without `ready` the Stop asks once, then lets the handover go", async () => {
    const s = due({ ready: false });
    const ask = await s.stop();
    assert.strictEqual(ask.decision, "block");
    assert.match(ask.reason, /session-handover"? ready/);
    const then = await s.stop({ background_tasks: [], stop_hook_active: true });
    assert.ok(!then || !then.decision);
    given(s);
  });
  test("a turn that answers the user is not used", async () => {
    const s = due();
    const file = path.join(F.under("transcripts"), `${s.sid}.jsonl`);
    fs.writeFileSync(file, [{ type: "user", message: { role: "user", content: "why?" } }, { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "because" }] } }].map((l) => JSON.stringify(l)).join("\n"));
    const input = { background_tasks: [], transcript_path: file, session_id: s.sid };
    assert.ok(require(path.join(P.ROOT, "hooks/lib/user-dialog-turn.js")).isUserDialogTurn(input), "the fixture is no dialog turn");
    assert.ok(!text(await s.stop(input)));
    assert.deepStrictEqual(F.ticketIds(), []);
    assert.strictEqual(s.control().hold_until, undefined);
  });
  test("running work waits for the next Stop; the watch alone does not count as work", async () => {
    for (const [name, tasks, goes] of [
      ["a subagent", [{ type: "subagent", status: "running" }], false],
      ["the watch and a shell", [WATCH, { type: "shell", status: "running", command: "npm test" }], false],
      ["another form of the watch", [Object.assign({}, WATCH, { command: `${WATCH.command} ` })], false],
      ["the command on something that is no shell", [Object.assign({}, WATCH, { type: "subagent" })], false],
      ["an item with no command", [{ type: "shell" }], false],
      ["the watch", [WATCH], true],
    ]) {
      F.clearTickets();
      const s = due({ pm: true });
      await s.stop({ background_tasks: tasks });
      assert.strictEqual(F.ticketIds().length, goes ? 1 : 0, name);
      if (goes) continue;
      assert.strictEqual(s.control().hold_until, undefined, `${name}: gave the handover up`);
      await s.stop();
      assert.strictEqual(F.ticketIds().length, 1, `${name}: not tried again`);
    }
  });
  for (const [name, spoil] of [
    ["opened by hand", (s) => F.putSession(s.sid, { kind: "interactive" })],
    ["no launch record", (s) => fs.rmSync(F.spawnFile(s.launchId, ".id"))],
    ["no job record", (s) => fs.rmSync(path.join(F.CFG, "jobs", s.attachId), { recursive: true })],
    ["an unreadable session list", () => fs.writeFileSync(F.sessionFile("broken"), "{")],
  ]) {
    test(`a session no handover is for ends its turn without a word: ${name}`, async (t) => {
      t.after(() => fs.rmSync(F.sessionFile("broken"), { force: true }));
      for (const o of [{}, { ready: false }, { pm: true }, { pm: true, ready: false }]) {
        const s = due(o);
        spoil(s);
        const before = s.control();
        assert.ok(!text(await s.stop()), JSON.stringify(o));
        assert.deepStrictEqual([F.ticketIds(), s.relays, s.control()], [[], [], before], JSON.stringify(o));
      }
    });
  }
  test("a launched upstream that could not be stopped or restarted later is not handed over, and is told so", async () => {
    for (const [name, spoil, input] of [
      ["no settings file", (s) => fs.rmSync(F.spawnFile(s.launchId, ".settings.json"))],
      ["a settings file of a wrong form", (s) => fs.writeFileSync(F.spawnFile(s.launchId, ".settings.json"), "[")],
      ["a Stop that names no background tasks", () => {}, {}],
    ]) {
      const s = due();
      spoil(s);
      assert.ok(text(await s.stop(input)), `${name}: silent`);
      given(s);
    }
  });
  test("the next Stop of an upstream that went on by itself shows the failure and closes the ticket", async () => {
    const s = due();
    F.putControl(s.sid, { compactions: F.DUE, hold_until: F.DUE + 1 });
    const t = F.putTicket({ status: "cancelled", reason: "deadline-passed", hook_pid: F.deadPid(), upstream: { sid: s.sid, attach_id: s.attachId, launch_id: s.launchId } });
    const out = await s.stop();
    assert.ok(out.systemMessage);
    assert.ok(!out.decision);
    assert.ok(!F.isOpen(t.ticket_id));
  });
  test("a given-up review_tests signal is written to the chain; a compaction one is not", async () => {
    const kinds = (sid) => P.raw(sid).events.filter((e) => e.kind === "session_handover").map((e) => [e.signal, e.outcome]);
    const s = due({ ready: false });
    F.workflowAt("review_tests", { sid: s.sid });
    F.mark(s.sid, "review_tests");
    F.putControl(s.sid, { compactions: 0 });
    await s.stop();
    await s.stop();
    assert.deepStrictEqual(kinds(s.sid), [["review_tests", "skipped"]]);
    const c = due({ ready: false });
    await c.stop();
    await c.stop();
    assert.deepStrictEqual(kinds(c.sid), []);
  });
}

function commands() {
  test("`ready` is recorded only while a signal holds, and issues nothing", () => {
    F.clearTickets();
    const s = due({ ready: false });
    assert.strictEqual(F.cli("ready", "--session", s.sid).code, 0);
    assert.ok(s.control().ready_at);
    const idle = F.background(F.workflowAt("run_tests"));
    assert.notStrictEqual(F.cli("ready", "--session", idle).code, 0);
    assert.strictEqual(F.getControl(idle).ready_at, undefined);
    assert.deepStrictEqual(F.ticketIds(), []);
  });
  test("`none` is taken only from a workflow session that has finished", () => {
    for (const s of [due({ ready: false }), due({ ready: false, pm: true })]) {
      assert.notStrictEqual(F.cli("none", "--session", s.sid).code, 0);
      assert.strictEqual(s.control().hold_until, undefined);
    }
    const done = F.background(F.workflowAt("none-left"));
    F.putControl(done, { compactions: F.DUE, armed_step: "none-left" });
    assert.strictEqual(F.nextStep(done).reason, "session-handover");
    const r = F.cli("none", "--session", done);
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(F.getControl(done).hold_until, F.DUE + 1);
    assert.strictEqual(F.nextStep(done).action, "done");
  });
  test("a bad command line changes nothing and exits non-zero", () => {
    for (const a of [[], ["ready"], ["ready", "--session", "../x"], ["settle", "--ticket", "../x"], ["run", "--ticket", P.uuid(3)], ["unknown"]]) {
      const r = F.cli(...a);
      assert.notStrictEqual(r.code, 0, a.join(" "));
      assert.doesNotMatch(r.err, /Cannot find module|^\s+at /m, a.join(" "));
    }
  });
}

module.exports = { stop, commands };
