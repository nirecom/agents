"use strict";
// A handover in one process: the real run / resume / settle over real ticket files, with every outside action (launch,
// stop, restart, session list, clock, WIP, PM) replaced. Not a test on its own; no case markers.
// An actor "dies" when a replaced action never answers: no later line of it runs, not even a catch or finally.

const assert = require("node:assert");
const F = require("../../lib/session-handover-fixture");

const run = F.load("bin/lib/session-handover/run.js");
const downstream = F.load("bin/lib/session-handover/downstream.js");
const settler = F.load("hooks/lib/session-handover/settle.js");
const NEVER = new Promise(() => {});
const ISSUE = 5;

const FAILED = {
  spawn: () => ({ ok: false, exitCode: 1, reason: "launch-failed", lines: [], name: null }),
  stop: () => ({ ok: false, reason: "stop-failed" }),
  adopt: () => ({ ok: false, error: "copy-failed" }),
  nextStep: () => "write_tests",
  retargetWip: () => ({ failed: [ISSUE] }),
  pmInherit: () => ({ ok: false, error: "not-incumbent" }),
};

// world({ type, hook, fault }) -> one issued ticket with U waiting on it. fault: { at, mode: "fail"|"before"|"after" }.
// hook: whether U's Stop hook process is still waiting.
function world(o = {}) {
  const type = o.type || "workflow";
  const U = F.nextSid();
  const D = F.nextSid();
  const w = {
    U, D, type, clock: F.T0, calls: [], sleepers: [], fault: o.fault || null, spoken: null, nextPid: 100, pids: new Set(),
    sessions: {}, wip: U, pm: U,
  };
  const live = (sid, status) => {
    const pid = (w.nextPid += 1);
    w.pids.add(pid);
    w.sessions[sid] = { alive: true, pid, status, attachId: sid === U ? "a0a0a0a0" : "d0d0d0d0", working: true };
  };
  live(U, o.hook === false ? "idle" : "busy");
  w.hookPid = o.hook === false ? 99 : (w.nextPid += 1);
  if (o.hook !== false) w.pids.add(w.hookPid);
  w.sessions[U].working = o.hook !== false;
  w.ticket = F.putTicket({
    session_type: type, hook_pid: w.hookPid, upstream: { sid: U, attach_id: "a0a0a0a0", next_step: type === "pm" ? null : "write_code" },
    restore: type === "pm" ? { wip: {}, pm: U } : { wip: { [ISSUE]: U }, pm: null },
  });
  w.id = w.ticket.ticket_id;
  const edit = (fn) => { const t = F.getTicket(w.id); fn(t); F.putTicket(t, { open: F.isOpen(w.id) }); };
  const end = (sid) => {
    const s = w.sessions[sid];
    w.pids.delete(s.pid);
    if (sid === U) w.pids.delete(w.hookPid);
    Object.assign(s, { alive: false, working: false });
  };
  const byAttach = (id) => Object.keys(w.sessions).find((s) => w.sessions[s].attachId === id);

  const effects = {
    spawn: () => {
      live(D, "busy");
      edit((t) => Object.assign(t.downstream, { sid: D })); // what the prompt hook of decision 19 leaves
      w.command = w.start(() => downstream.resume({ ticketId: w.id, fromSid: U, sid: D }, w.deps));
      return { ok: true, attachId: "d0d0d0d0", name: "n-down", searchKey: "k", warnings: [] };
    },
    stop: (attachId) => { const sid = byAttach(attachId); if (sid && w.sessions[sid].alive) end(sid); return { ok: true }; },
    resume: ({ sessionId, prompt }) => {
      assert.strictEqual(sessionId, U);
      assert.ok(!w.sessions[U].alive, "U restarted while its process was alive");
      live(U, "busy");
      w.spoken = prompt;
      edit((t) => { t.restart.done_at = F.iso(w.clock); });
      return { status: "started", attachId: "a0a0a0a0", output: "" };
    },
    sessions: () => Object.entries(w.sessions).filter(([, s]) => s.alive).map(([sessionId, s]) => ({ sessionId, pid: s.pid, status: s.status, kind: "bg" })),
    job: (attachId) => { const sid = byAttach(attachId); return sid ? { state: w.sessions[sid].alive ? "running" : "stopped", ids: [sid, sid] } : null; },
    isPidAlive: (pid) => w.pids.has(pid),
    adopt: () => ({ ok: true, granularity: "full", repo_verdict: "same", inheritance: {}, degraded_reason: null }),
    nextStep: () => F.getTicket(w.id).upstream.next_step,
    retargetWip: ({ to }) => { w.wip = to; return { failed: [] }; },
    pmInherit: ({ to }) => { w.pm = to; return { ok: true }; },
    pmUndo: ({ to }) => { w.pm = to; return { ok: true }; },
    pmTransfer: () => ({ ok: true }), abortUpstream: () => ({ ok: true }), reassignNotes: () => ({ ok: true }),
    watchLines: () => ["WATCH"], relay: () => ({ ok: true }),
  };
  w.deps = Object.fromEntries(Object.entries(effects).map(([name, effect]) => [name, (...args) => {
    w.calls.push([name, ...args]);
    const f = w.fault && w.fault.at === name ? w.fault : null;
    if (f) w.fault = null;
    if (f && f.mode === "before") return NEVER;
    if (f && f.mode === "fail") { if (FAILED[name]) return FAILED[name](); throw new Error(`${name} failed`); }
    const r = effect(...args);
    return f ? NEVER : r;
  }]));
  w.deps.now = () => w.clock;
  w.deps.sleep = (ms) => new Promise((resolve) => w.sleepers.push({ at: w.clock + ms, resolve }));

  // start(fn) -> { done, value, error } filled in when the actor ends; a dead actor never does.
  w.start = (fn) => {
    const a = { done: false };
    Promise.resolve().then(fn).then((value) => Object.assign(a, { done: true, value }), (error) => Object.assign(a, { done: true, error }));
    return a;
  };
  // drain() advances the clock until every actor has ended or died.
  w.drain = async () => {
    for (let i = 0; i < 3000; i++) {
      for (let j = 0; j < 4; j++) await new Promise((r) => setImmediate(r));
      if (w.sleepers.length === 0) return;
      w.sleepers.sort((a, b) => a.at - b.at);
      const { at, resolve } = w.sleepers.shift();
      w.clock = Math.max(w.clock, at);
      resolve();
    }
    assert.fail("the actors never came to rest");
  };
  w.act = async (fn) => { const a = w.start(fn); await w.drain(); if (a.error) throw a.error; return a.value; };
  w.handOver = () => w.act(() => run.run(w.id, w.deps));
  w.settle = (reason = "deadline-passed") => w.act(() => settler.settle(w.id, { reason }, w.deps));
  // survivors() -> some other session settles the ticket until nothing is left open, as the Stop hooks of decision 1 do.
  w.survivors = async () => {
    w.clock = Math.max(w.clock, F.T0 + 301 * F.SEC);
    for (let i = 0; i < 3 && F.isOpen(w.id); i++) { await w.settle(); w.clock += 61 * F.SEC; }
  };
  w.status = () => F.getTicket(w.id).status;
  w.names = () => w.calls.map((c) => c[0]);
  // workers() -> the sessions able to work: D only after the establishment (its gate holds it before).
  w.workers = () => [w.sessions[U].alive && U, w.sessions[D] && w.sessions[D].alive && w.status() === "established" && D].filter(Boolean);
  w.assertOne = (sid) => {
    assert.deepStrictEqual(w.workers(), [sid]);
    assert.ok(w.sessions[sid].working, "the remaining session sits idle");
    assert.strictEqual(w[type === "pm" ? "pm" : "wip"], sid, "the owner is not the session that works");
  };
  return w;
}

module.exports = { F, ISSUE, world, downstream, settler };
