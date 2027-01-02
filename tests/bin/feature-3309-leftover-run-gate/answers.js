"use strict";
// #3309 cases of ../feature-3309-leftover-run-gate.js: what follows an answer of the gate (the picked PM, the
// acceptance, the PM's verdict), the sessions the leftover judgement leaves alone, and the two readers.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const assert = require("node:assert");
const W = require("./world");
const R = require("./rows");

const { D, F, PR, P, PLACES } = W;
const { each } = R;

// assertSettledRoute: the request procedure gets the PM, not the question again.
function assertSettledRoute(sid, run, pm) {
  const d = W.pmDestination(sid, run);
  assert.deepStrictEqual([d.code, d.dest, d.pm], [0, "pm", pm.session_id], d.out);
}

function registerPick() {
  each("the same PM picked from two candidates keeps the run", (place) => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(place);
    const run = W.leave(sid, { dest: A });
    const count = PR.tr2(sid);
    R.assertRequest(W.gate(sid, `pm:${A.id}`), run, A, place);
    assert.strictEqual(PR.tr2(sid), count, "nothing counted");
    assert.deepStrictEqual(W.slotOf(sid), { run, phase: "pending" });
    assertSettledRoute(sid, run, A);
  });
  each("another PM picked from two candidates gets a new run", (place) => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(place);
    const g = R.replaced(sid, W.leave(sid, { dest: A }), `pm:${B.id}`);
    R.assertRequest(g, PR.runOf(g), B, place);
    assertSettledRoute(sid, PR.runOf(g), B);
  });
  each("the same PM picked for this run only gets one pick=once run", (place) => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(place);
    const g = R.replaced(sid, W.leave(sid, { dest: A }), `pm-once:${A.id}`);
    assertSettledRoute(sid, PR.runOf(g), A);
    R.assertRequest(R.kept(sid, `pm-once:${A.id}`), PR.runOf(g), A, place);
  });
  each("a PM picked for a run without a destination gets a new run", (place) => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(place);
    const g = R.replaced(sid, W.leave(sid), `pm:${B.id}`);
    R.assertRequest(g, PR.runOf(g), B, place);
    assertSettledRoute(sid, PR.runOf(g), B);
  });
  each("row 6 is also met by --audit-route pm", (place) => {
    F.setOwners({});
    const sid = W.session(place);
    const g = R.replaced(sid, W.leave(sid, { dest: F.pm("pm-z") }), "pm");
    W.assertLeftover(g, PR.runOf(g), "audit-wait", "subagent", place);
    assert.match(g.hint, PR.LAUNCH_RE);
  });
  each("the same PM picked after a partial lookup failure gets one pick=once run", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A, 3902: "timeout" });
    const sid = W.session(place);
    const g = R.replaced(sid, W.leave(sid, { dest: A }), `pm:${A.id}`);
    const run = PR.runOf(g);
    R.assertRequest(g, run, A, place);
    assert.ok(P.W().isOnceRun(F.findings(sid), run), D.show(F.findings(sid)));
    assertSettledRoute(sid, run, A);
    const count = PR.tr2(sid);
    R.assertRequest(W.gate(sid, `pm:${A.id}`), run, A, place);
    assert.strictEqual(PR.tr2(sid), count, "a run already marked pick=once is kept");
  });
}

const WAITS = {
  "row 1": (sid, { A }) => W.leave(sid, { dest: A }),
  "row 3": (sid, { Z }) => { D.S.settle(sid, W.STAGE, "CONTINUE"); return W.leave(sid, { dest: Z }); },
  "row 4": (sid, { Z }) => { let run; for (let i = 0; i < W.PCA.AUDIT_RUN_CAP; i += 1) run = W.leave(sid, { dest: Z }); return run; },
};

function assertNoLeftover(g, place) {
  assert.ok(!/leftover/.test(g.reason) && PR.runOf(g) === "", g.out || g.err);
  assert.strictEqual(g.action, place === PLACES[1] ? "none" : "proceed", g.out || g.err);
  if (place === PLACES[1]) assert.ok(W.reruns(g.hint), `the none hint does not say to rerun the stopped command: ${g.hint}`);
}

function registerEnd() {
  for (const [row, prepare] of Object.entries(WAITS)) {
    each(`${row}: the acceptance command of the hint ends the wait`, (place) => {
      const pms = { A: F.pm("pm-a"), Z: F.pm("pm-z") };
      F.setOwners({ 3901: pms.A });
      const sid = W.session(place);
      const run = prepare(sid, pms);
      const msg = W.accept(sid, W.gate(sid).hint);
      assert.ok(W.retired(sid, run), msg);
      assert.strictEqual(W.slotOf(sid).phase, "done");
      assert.ok(W.reruns(msg), `the acceptance message does not say to rerun the stopped command: ${msg}`);
      assertNoLeftover(W.gate(sid), place);
    });
  }
  each("the PM's verdict ends the wait", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    D.S.finalize(sid, W.leave(sid, { dest: A }), "CONTINUE");
    assertNoLeftover(W.gate(sid), place);
  });
}

const UNTOUCHED = {
  "no run is left": () => F.setOwners({ 3901: F.pm("pm-a") }),
  "a run without a destination and no PM assigned": (sid) => { F.setOwners({}); W.leave(sid); },
  "a run the user gave to the subagent": (sid) => { F.setOwners({ 3901: F.pm("pm-a") }); W.leave(sid, { fallback: true }); },
  "a run judged by the PM": (sid) => { const A = F.pm("pm-a"); F.setOwners({ 3901: A }); D.S.finalize(sid, W.leave(sid, { dest: A }), "WARN"); },
  "a frozen run with a destination": (sid) => { const A = F.pm("pm-a"); F.setOwners({ 3901: A }); W.leave(sid, { dest: A }); W.setPhase(sid, "frozen"); },
  "an open run of another trigger": (sid) => { F.setOwners({ 3901: F.pm("pm-a") }); F.arm(sid, "step-complete:write_code"); },
  "WORKFLOW_OFF": (sid) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    W.leave(sid, { dest: A });
    fs.writeFileSync(path.join(W.mod("hooks/workflow-state").getSessionStateDir(sid), `${sid}.workflow-off`), "");
  },
};

function registerUntouched() {
  for (const [name, prepare] of Object.entries(UNTOUCHED)) {
    each(`unchanged: ${name}`, (place) => {
      const sid = W.session(place);
      prepare(sid);
      const before = D.audit(sid);
      for (const route of [undefined, "pm"]) {
        const g = W.gate(sid, route);
        assert.strictEqual(g.action, place === PLACES[1] ? "none" : "proceed", `${route}: ${g.out || g.err}`);
        assert.ok(!/leftover/.test(g.reason), g.reason);
        assert.deepStrictEqual(D.audit(sid), before, `${route}: the audit state changed`);
      }
    });
    test(`unchanged: ${name} [write_tests]`, () => {
      const sid = W.session("write_tests");
      prepare(sid);
      const g = W.gate(sid);
      assert.ok(g.action === "ask" && !/leftover/.test(g.reason), g.out || g.err);
    });
  }
}

// contactOf(sid, out) -> what the gate point of pm-pre-pr-contact does with the gate's stdout.
function contactOf(sid, out) {
  const { points } = W.mod("bin/lib/procedure-steps/pm-pre-pr-contact/destination.js");
  const seen = { saved: null, went: null, asked: null };
  points.gate.run({
    sid, input: out, load: () => ({ kind: "plan", gate: true }),
    save: (s) => { seen.saved = s; }, go: (point) => { seen.went = point; },
    ask: (...a) => { seen.asked = a[2].options; }, done: () => { seen.went = "done"; },
  });
  return seen;
}

function registerReaders() {
  test("pm-pre-pr-contact reads the step, the run and the PM of a request", () => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(PLACES[1]);
    const run = W.leave(sid, { dest: A });
    const seen = contactOf(sid, W.gate(sid).out);
    assert.strictEqual(seen.went, "peer", D.show(seen));
    assert.deepStrictEqual([seen.saved.step, seen.saved.run, seen.saved.pm], [W.STAGE, run, A.session_id]);
  });
  test("pm-pre-pr-contact reads the candidates of a question", () => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(PLACES[1]);
    W.leave(sid, { dest: F.pm("pm-z") });
    const seen = contactOf(sid, W.gate(sid).out);
    assert.ok(seen.asked, D.show(seen));
    assert.strictEqual(seen.saved.step, W.STAGE);
    assert.deepStrictEqual(seen.saved.routes, [`pm:${A.id}`, `pm:${B.id}`]);
  });
  const { stepGate } = W.mod("bin/lib/skill-driver/step-gate.js");
  const halted = (out) => {
    try { stepGate({ sid: "fixture", cli: () => ({ code: 0, out }) }, "write_tests"); } catch (e) { return e.action; }
    return "no halt";
  };
  test("stepGate returns a leftover run as audit-wait", () => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(PLACES[1]);
    W.leave(sid, { dest: A });
    assert.strictEqual(halted(W.gate(sid).out), "audit-wait");
  });
  test("stepGate relays audit-wait and audit-block of another step, and still stops on its other answers", () => {
    const answer = (action) => `GATE_ACTION=${action}\nGATE_HINT="fixture"\nREASON="outline: pre-confirm-audit:leftover, pm-route:pm"\n`;
    assert.deepStrictEqual(["audit-wait", "audit-block", "proceed", "ask"].map((a) => halted(answer(a))), ["audit-wait", "audit-block", "stop", "stop"]);
  });
}

module.exports = { registerPick, registerEnd, registerUntouched, registerReaders };
