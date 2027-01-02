"use strict";
// #3309 cases of ../feature-3309-leftover-run-gate.js: the rows of the exit table, each at both places.
// Every row checks the audit state too: the rows differ in whether the run is kept or replaced.
const { test } = require("node:test");
const assert = require("node:assert");
const W = require("./world");

const { D, F, PR, PLACES } = W;
const each = (name, fn) => { for (const place of PLACES) test(`${name} [${place}]`, () => fn(place)); };

// kept(sid, route) -> the gate answer, after checking that it left the whole audit state alone.
function kept(sid, route) {
  const before = D.audit(sid);
  const g = W.gate(sid, route);
  assert.deepStrictEqual(D.audit(sid), before, "the audit state changed");
  return g;
}

function assertQuestion(g, run, place) {
  W.assertLeftover(g, run, "audit-wait", "ask", place);
  assert.ok(!/no audit is armed/i.test(g.hint), g.hint);
  assert.strictEqual(W.acceptId(g.hint), run, "acceptance command");
  assert.ok(!PR.LAUNCH_RE.test(g.hint), g.hint);
  assert.ok(g.hint.includes("WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN"), g.hint);
}

// assertBlocked(g, run, tag, place): tag is settled | capped.
function assertBlocked(g, run, tag, place) {
  W.assertLeftover(g, run, "audit-block", "none", place);
  assert.ok(g.reason.includes(`leftover-${tag}`), g.reason);
  assert.strictEqual(W.acceptId(g.hint), run, "acceptance command");
  assert.ok(!/show the audit findings|Revise the plan and rerun/i.test(g.hint), g.hint);
}

function assertRequest(g, run, pm, place, stage) {
  W.assertLeftover(g, run, "audit-wait", "pm", place, stage);
  assert.match(g.hint, W.requestRe(run));
  assert.ok(g.hint.includes(pm.session_id), g.hint);
  assert.strictEqual(W.acceptId(g.hint), run, "acceptance command");
  assert.ok(!PR.LAUNCH_RE.test(g.hint), g.hint);
}

function registerWait() {
  each("row 1: the destination is still assigned, so the gate repeats the request", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    const run = W.leave(sid, { dest: A });
    assertRequest(kept(sid), run, A, place);
  });
  each("row 1: another run already judged the plan, and the assigned PM is still waited for", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    D.S.settle(sid, W.STAGE, "CONTINUE");
    const run = W.leave(sid, { dest: A });
    assertRequest(kept(sid), run, A, place);
  });
  each("row 1: a second candidate does not end the wait while the destination is one of them", (place) => {
    const [A, B] = [F.pm("pm-a"), F.pm("pm-b")];
    F.setOwners({ 3901: A, 3902: B });
    const sid = W.session(place);
    const run = W.leave(sid, { dest: A });
    assertRequest(kept(sid), run, A, place);
  });
}

const QUESTIONS = [
  { name: "the destination left and two candidates remain", dest: "Z", owners: ({ A, B }) => ({ 3901: A, 3902: B }), offers: ["A", "B"] },
  { name: "the lookup failed for a run with a destination", dest: "A", owners: () => ({ 3901: "timeout", 3902: "timeout" }), offers: [] },
  { name: "the lookup failed for a run without a destination", dest: null, owners: () => ({ 3901: "timeout", 3902: "timeout" }), offers: [] },
  { name: "a candidate was added and --audit-route pm asks", dest: "A", route: "pm", owners: ({ A, B }) => ({ 3901: A, 3902: B }), offers: ["A", "B"] },
  { name: "the lookup failed in part and --audit-route pm asks", dest: "A", route: "pm", owners: ({ A }) => ({ 3901: A, 3902: "timeout" }), offers: ["A"] },
];

function registerAsk() {
  for (const q of QUESTIONS) {
    each(`row 2: ${q.name}`, (place) => {
      const pms = { A: F.pm("pm-a"), B: F.pm("pm-b"), Z: F.pm("pm-z") };
      const sid = W.session(place);
      const run = W.leave(sid, { dest: q.dest ? pms[q.dest] : undefined });
      F.setOwners(q.owners(pms));
      const g = kept(sid, q.route);
      assertQuestion(g, run, place);
      for (const k of q.offers) assert.ok(g.hint.includes(`(rerun next-step --gate --audit-route pm:${pms[k].id})`), g.hint);
    });
  }
}

function registerBlock() {
  each("row 3: the PM left and another run already judged the plan", (place) => {
    const [A, Z] = [F.pm("pm-a"), F.pm("pm-z")];
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    const judged = D.S.settle(sid, W.STAGE, "CONTINUE");
    const run = W.leave(sid, { dest: Z });
    const g = kept(sid);
    assertBlocked(g, run, "settled", place);
    assert.ok(g.hint.includes(judged), `the judged run is not named: ${g.hint}`);
  });
  each("row 4: the PM changed and the stage is at the run cap", (place) => {
    const [A, Z] = [F.pm("pm-a"), F.pm("pm-z")];
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    let run = null;
    for (let i = 0; i < W.PCA.AUDIT_RUN_CAP; i += 1) run = W.leave(sid, { dest: Z });
    assert.strictEqual(PR.tr2(sid), W.PCA.AUDIT_RUN_CAP, "fixture: the stage is at the cap");
    const g = kept(sid);
    assertBlocked(g, run, "capped", place);
    assert.strictEqual(W.slotOf(sid).phase, "pending");
  });
  each("an unreadable supervisor state closes the gate", (place) => {
    F.setOwners({});
    const sid = W.session(place);
    W.leave(sid, { dest: F.pm("pm-a") });
    W.corruptSupervisorState(sid);
    assert.strictEqual(W.gate(sid).action, "audit-block");
  });
}

// replaced(sid, old) -> the gate answer, after checking that it retired the old run for one new counted run.
function replaced(sid, old, route) {
  const count = PR.tr2(sid);
  const g = W.gate(sid, route);
  const now = PR.runOf(g);
  assert.ok(now && now !== old, `no new run: ${g.out || g.err}`);
  assert.deepStrictEqual(W.slotOf(sid), { run: now, phase: "pending" });
  assert.strictEqual(D.runEntry(sid, old).outcome, "superseded", "the old run");
  assert.strictEqual(PR.tr2(sid), count + 1, "one counted run");
  return g;
}

function registerReplace() {
  each("row 5: another PM took over, so a new run goes to that PM", (place) => {
    const [A, Z] = [F.pm("pm-a"), F.pm("pm-z")];
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    const g = replaced(sid, W.leave(sid, { dest: Z }));
    assertRequest(g, PR.runOf(g), A, place);
    assert.strictEqual(W.destOf(sid, PR.runOf(g)), A.session_id);
  });
  each("row 5: a PM was assigned after a run without a destination", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    const g = replaced(sid, W.leave(sid));
    assertRequest(g, PR.runOf(g), A, place);
    assert.strictEqual(W.destOf(sid, PR.runOf(g)), A.session_id);
  });
  each("row 6: no PM is assigned any more, so a new run goes to the subagent", (place) => {
    F.setOwners({});
    const sid = W.session(place);
    const g = replaced(sid, W.leave(sid, { dest: F.pm("pm-z") }));
    W.assertLeftover(g, PR.runOf(g), "audit-wait", "subagent", place);
    assert.match(g.hint, PR.LAUNCH_RE);
    assert.strictEqual(W.destOf(sid, PR.runOf(g)), null);
  });
}

module.exports = { each, kept, replaced, assertRequest, assertQuestion, assertBlocked,registerWait, registerAsk, registerBlock, registerReplace };
