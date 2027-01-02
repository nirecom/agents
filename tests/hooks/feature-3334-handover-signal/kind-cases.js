"use strict";
// Cases of ../feature-3334-handover-signal.js: which kind of session is offered a handover. Only a session a launch
// started may be stopped; one the user opened by hand never is. Registered through the entry only.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/session-handover-fixture");

const { P } = F;
const signal = F.load("hooks/lib/session-handover/signal.js");
const gate = F.load("hooks/gate-session-handover.js");

const SESSIONS = path.join(F.CFG, "sessions");
// A second entry of sid: a real session list names its files by process, not by session.
const byHand = (sid, name = `${sid}-hand`) => F.putJson(path.join(SESSIONS, `${name}.json`), { sessionId: sid, pid: process.pid, kind: "interactive", status: "idle" });

// Every session that is due: [name, signal, seed(sid, over)]. A PM session has no review_tests signal.
const SCENES = [
  ["review_tests, workflow session", "review_tests", (sid, over) => { F.workflowAt("review_tests", { sid }); F.mark(sid, "review_tests"); F.putControl(sid, Object.assign({}, over)); }],
  ["compactions, workflow session", "compactions", (sid, over) => { F.workflowAt("review_docs", { sid, skipped: ["review_tests"] }); F.putControl(sid, Object.assign({ compactions: F.DUE, armed_step: "docs" }, over)); }],
  ["compactions, PM session", "compactions", (sid, over) => { P.seedPm(sid, P.pm({ id: `pm-${sid.slice(0, 8)}`, name: "Kind" }), {}); F.putControl(sid, Object.assign({ compactions: F.DUE }, over)); }],
];
const due = (seed, over) => { const sid = F.nextSid(); seed(sid, over); return sid; };

const OFFERED = [
  ["launched, with its own entry", (sid) => F.launched(sid)],
  ["launched, and another session was opened by hand", (sid) => { F.launched(sid); byHand(F.nextSid()); }],
  ["launched, its entry names no kind", (sid) => { F.launched(sid); F.putSession(sid, { kind: undefined }); }],
  ["launched, not in the list", (sid) => { F.launched(sid); fs.rmSync(F.sessionFile(sid)); }],
];

const noJob = (sid) => { const s = F.launched(sid); fs.rmSync(path.join(F.CFG, "jobs", s.attachId), { recursive: true }); };
const SILENT = [
  ["launched once, now open by hand", (sid) => { F.launched(sid); F.putSession(sid, { kind: "interactive" }); }],
  ["launched, and open by hand beside it", (sid) => { F.launched(sid); byHand(sid); }],
  ["launched, and its hand-opened entry listed first", (sid) => { F.launched(sid); byHand(sid, `0-${sid}`); }],
  ["started by hand", (sid) => F.putSession(sid, { kind: "interactive" })],
  ["no launch record, its entry a background one", (sid) => F.putSession(sid)],
  ["no launch record, not in the list", () => fs.mkdirSync(SESSIONS, { recursive: true })],
  ["a launch id without its job record", noJob],
  ["a session list with a broken entry", (sid) => { F.launched(sid); fs.writeFileSync(path.join(SESSIONS, "broken.json"), "{"); }],
  ["no session list", (sid) => { F.launched(sid); F.dropSessions(); }],
];

const handovers = (sid) => P.raw(sid).events.filter((e) => e.kind === "session_handover");

function offered() {
  for (const [name, want, seed] of SCENES) for (const [kind, make] of OFFERED) {
    test(`${name}: offered when ${kind}`, () => {
      F.dropSessions();
      const sid = due(seed);
      make(sid);
      assert.strictEqual(signal.signalOf(sid, { nowMs: F.T0 }).signal, want);
      assert.strictEqual(F.getControl(sid).offered_at, F.iso(F.T0));
    });
  }
}

function silent() {
  const old = F.iso(F.T0 - 20 * F.MIN);
  for (const [name, , seed] of SCENES) for (const [kind, make] of SILENT) {
    test(`${name}: nothing offered, written or given up when ${kind}`, (t) => {
      t.after(F.dropSessions);
      // The second one was offered before the session kind was known, and that offer is over.
      for (const over of [{}, { offered_at: old }]) {
        F.dropSessions();
        const sid = due(seed, over);
        make(sid);
        const before = F.getControl(sid);
        const r = signal.signalOf(sid, { nowMs: F.T0 });
        assert.deepStrictEqual([r.signal, r.offeredAt], [null, null]);
        assert.ok(!signal.isHandingOver(sid, { nowMs: F.T0 }), "the other Stop hooks are silenced");
        assert.deepStrictEqual(F.getControl(sid), before);
        assert.deepStrictEqual(handovers(sid), []);
      }
    });
  }
}

// What a session opened by hand meets on its way: each of these asks the same signal.
function callers() {
  for (const [name, , seed] of SCENES.filter(([n]) => n.includes("workflow"))) {
    test(`${name}, opened by hand: next-step goes on, the gate holds nothing, ready is refused`, async () => {
      F.dropSessions();
      const sid = due(seed);
      F.launched(sid);
      byHand(sid);
      const before = F.getControl(sid);
      const r = F.nextStep(sid);
      assert.ok(r.action, r.err);
      assert.notStrictEqual(r.reason, "session-handover");
      const step = signal.currentStepOf(sid);
      const call = { session_id: sid, cwd: F.REPO, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: `echo "<<WORKFLOW_MARK_STEP_${step}_complete>>"` } };
      assert.ok(!await gate.decide(call, { now: () => F.T0 }), `the gate holds ${step}`);
      assert.notStrictEqual(F.cli("ready", "--session", sid).code, 0);
      assert.deepStrictEqual(F.getControl(sid), before);
    });
  }
}

module.exports = { offered, silent, callers };
