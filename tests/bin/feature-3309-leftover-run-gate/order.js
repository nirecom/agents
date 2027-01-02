"use strict";
// #3309 cases of ../feature-3309-leftover-run-gate.js: the order of the exit rows, each row met with and without
// --audit-route, and the places and stages a leftover run is found at beyond the two of rows.js.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const assert = require("node:assert");
const W = require("./world");
const R = require("./rows");

const { D, F, PR } = W;
const { each, kept } = R;
const CAP = W.PCA.AUDIT_RUN_CAP;

const settledBy = (verdict, accepted) => (sid) => {
  const judged = D.S.settle(sid, W.STAGE, verdict);
  if (accepted) assert.ok(D.accept(sid, judged).ok, "fixture: the verdict was not accepted");
  return judged;
};
// before: the run that judged the plan (the fixture's settle is not counted toward the cap). runs: how many
// counted runs follow it, the last one being the leftover run.
const HISTORY = {
  judged: { before: settledBy("CONTINUE"), runs: 1 },
  warned: { before: settledBy("WARN"), runs: 1 },
  blocked: { before: settledBy("BLOCK"), runs: 1 },
  accepted: { before: settledBy("WARN", true), runs: 1 },
  capped: { before: () => null, runs: CAP },
  "judged and capped": { before: settledBy("CONTINUE"), runs: CAP },
};
const both = ({ A, B }) => ({ 3901: A, 3902: B });
const onlyA = ({ A }) => ({ 3901: A });
const partly = ({ A }) => ({ 3901: A, 3902: "timeout" });
const nobody = () => ({});

// dest: the leftover run's PM (null: none recorded). route: the --audit-route value, {X} standing for the id of X.
// want: settled | capped | ask, or "wait X" (the run is kept) / "new X" (a new run goes to X).
const ORDER = [
  // A picked PM meets the judged plan and the cap like a looked-up one.
  { dest: "Z", owners: both, history: "judged", route: "pm:{A}", want: "settled" },
  { dest: "A", owners: both, history: "capped", route: "pm:{B}", want: "capped" },
  { dest: "Z", owners: both, history: "capped", route: "pm:{A}", want: "capped" },
  { dest: "Z", owners: both, history: "judged and capped", route: "pm:{A}", want: "settled" },
  { dest: "Z", owners: both, history: "judged", route: "pm-once:{A}", want: "settled" },
  { dest: "A", owners: both, history: "capped", route: "pm-once:{A}", want: "capped" },
  { dest: "A", owners: partly, history: "capped", route: "pm:{A}", want: "capped" },
  { dest: "Z", owners: partly, history: "judged", route: "pm:{A}", want: "settled" },
  { dest: "Z", owners: onlyA, history: "judged", route: "pm", want: "settled" },
  { dest: "Z", owners: onlyA, history: "capped", route: "pm", want: "capped" },
  // The judged plan and the cap also come before the subagent.
  { dest: "Z", owners: nobody, history: "judged", want: "settled" },
  { dest: "Z", owners: nobody, history: "judged", route: "pm", want: "settled" },
  { dest: "Z", owners: nobody, history: "capped", want: "capped" },
  { dest: "Z", owners: nobody, history: "capped", route: "pm", want: "capped" },
  // Every way a plan counts as judged, and the judged plan before the cap.
  { dest: "Z", owners: onlyA, history: "warned", want: "settled" },
  { dest: "Z", owners: onlyA, history: "blocked", want: "settled" },
  { dest: "Z", owners: onlyA, history: "accepted", want: "settled" },
  { dest: "Z", owners: onlyA, history: "judged and capped", want: "settled" },
  // A run without a destination is capped, but a judged plan does not stop it.
  { dest: null, owners: onlyA, history: "capped", want: "capped" },
  { dest: null, owners: onlyA, history: "judged", want: "new A" },
  { dest: null, owners: both, history: "judged", route: "pm:{A}", want: "new A" },
  // The wait and the question come before both.
  { dest: "A", owners: onlyA, history: "capped", want: "wait A" },
  { dest: "A", owners: onlyA, history: "capped", route: "pm", want: "wait A" },
  { dest: "A", owners: both, history: "judged", route: "pm:{A}", want: "wait A" },
  { dest: "A", owners: both, history: "capped", route: "pm:{A}", want: "wait A" },
  { dest: "A", owners: both, history: "judged", route: "pm:{B}", want: "new B" },
  { dest: "Z", owners: both, history: "judged", want: "ask" },
  { dest: "Z", owners: both, history: "capped", want: "ask" },
  { dest: "A", owners: partly, history: "capped", route: "pm", want: "ask" },
  { dest: "Z", owners: both, history: "judged", route: "pm:{Z}", want: "ask" },
  { dest: "Z", owners: onlyA, history: "capped", route: "pm:{Z}", want: "ask" },
];

const ownersText = (c) => Object.values(c.owners({ A: "A", B: "B" })).join("+") || "none";

function registerOrder() {
  for (const c of ORDER) {
    each(`${c.history}, run for ${c.dest || "no PM"}, owners ${ownersText(c)}, ${c.route || "no route"} -> ${c.want}`, (place) => {
      const pms = { A: F.pm("pm-a"), B: F.pm("pm-b"), Z: F.pm("pm-z") };
      F.setOwners(c.owners(pms));
      const sid = W.session(place);
      const h = HISTORY[c.history];
      const judged = h.before(sid);
      let run = null;
      for (let i = 0; i < h.runs; i += 1) run = W.leave(sid, { dest: c.dest ? pms[c.dest] : undefined });
      if (/capped/.test(c.history)) assert.strictEqual(PR.tr2(sid), CAP, "fixture: the stage is at the cap");
      const route = c.route && c.route.replace(/\{(\w)\}/, (_m, k) => pms[k].id);
      const [kind, who] = c.want.split(" ");
      if (kind === "new") {
        const g = R.replaced(sid, run, route);
        R.assertRequest(g, PR.runOf(g), pms[who], place);
        return;
      }
      const g = kept(sid, route);
      if (kind === "wait") R.assertRequest(g, run, pms[who], place);
      else if (kind === "ask") R.assertQuestion(g, run, place);
      else R.assertBlocked(g, run, kind, place);
      if (kind === "settled") assert.ok(g.hint.includes(judged), `the judged run is not named: ${g.hint}`);
    });
  }
}

// waiting(place, opts) -> {sid, run, A}: a leftover run whose PM A is still assigned.
function waiting(place, opts) {
  const A = F.pm("pm-a");
  F.setOwners({ 3901: A });
  const sid = W.session(place);
  return { sid, run: W.leave(sid, { dest: A, ...opts }), A };
}

const GATED_STEPS = ["branching_complete", "write_tests", "write_code", "docs"];
const PLAIN_STEPS = ["review_tests", "run_tests", "push_branch"];

function registerPlaces() {
  for (const step of GATED_STEPS.concat(PLAIN_STEPS)) {
    test(`a leftover run is shown by the gate of ${step}`, () => {
      assert.strictEqual(W.gated(step), GATED_STEPS.includes(step), "fixture: the step's gate");
      const { sid, run, A } = waiting(step);
      R.assertRequest(kept(sid), run, A, step);
    });
  }
  for (const step of ["write_tests", "docs"]) {
    test(`the driver gate of ${step} relays the wait, and proceeds to the user's answer once it ended`, () => {
      const { sid, run } = waiting(step);
      const { stepGate } = W.mod("bin/lib/skill-driver/step-gate.js");
      const answer = () => {
        try { return stepGate({ sid, cli: () => { const g = W.gate(sid); return { code: g.rc, out: g.out }; } }, step).action; } catch (e) { return e.action; }
      };
      assert.strictEqual(answer(), "audit-wait");
      D.S.finalize(sid, run, "CONTINUE");
      assert.strictEqual(answer(), "ask");
    });
  }
  test("the other rows answer at write_tests too", () => {
    const [A, Z] = [F.pm("pm-a"), F.pm("pm-z")];
    F.setOwners({ 3901: A });
    const sid = W.session("write_tests");
    const g = R.replaced(sid, W.leave(sid, { dest: Z }));
    R.assertRequest(g, PR.runOf(g), A, "write_tests");
    const next = W.leave(sid, { dest: Z });
    R.assertBlocked(kept(sid), next, "capped", "write_tests");
  });
}

function registerStages() {
  for (const [stage, places] of Object.entries({ clarify_intent: ["clarify_intent", "user_verification"], detail: ["detail", "user_verification"] })) {
    for (const place of places) {
      test(`a leftover ${stage} run keeps its own stage in the answer [${place}]`, () => {
        const { sid, run, A } = waiting(place, { step: stage });
        R.assertRequest(kept(sid), run, A, place, stage);
      });
    }
  }
  each("a run its PM already started on is waited for", (place) => {
    const { sid, run, A } = waiting(place);
    W.setPhase(sid, "in_progress");
    R.assertRequest(kept(sid), run, A, place);
  });
  each("a run that inherited a code trigger is waited for", (place) => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session(place);
    F.arm(sid, "step-complete:write_code");
    const run = W.leave(sid, { dest: A });
    assert.deepStrictEqual([...D.runEntry(sid, run).tr_ids].sort(), ["TR2", "TR4"], "fixture: the trigger was inherited");
    R.assertRequest(kept(sid), run, A, place);
  });
}

// The answers that come before a leftover run.
function registerBefore() {
  test("a plan stage that waits for its approval keeps its own audit", () => {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session("detail", { unapproved: true });
    W.leave(sid, { dest: A });
    const g = W.gate(sid);
    assert.strictEqual(g.action, "audit-wait", g.out || g.err);
    assert.ok(g.reason.startsWith("detail: ") && !/leftover/.test(g.reason), g.reason);
    assert.ok(D.runEntry(sid, PR.runOf(g)).tr_ids.includes("TR3"), g.out);
  });
  test("a step at the reentry limit answers first", () => {
    const { sid } = waiting("write_tests");
    const { recordStepReentry } = W.mod("hooks/workflow-state/reentry");
    for (let i = 0; i < 3; i += 1) recordStepReentry(sid, "write_tests", { cause: "audit-block", triggerId: `audit:fixture-${i}`, origin: "next-step-gate" });
    const g = kept(sid);
    assert.strictEqual(g.action, "audit-block", g.out || g.err);
    assert.ok(/reentry-limit/.test(g.reason) && !/leftover/.test(g.reason), g.reason);
  });
  // rescoped() -> an approved detail plan with one more phase than its outline, and a leftover detail run.
  function rescoped() {
    const A = F.pm("pm-a");
    F.setOwners({ 3901: A });
    const sid = W.session("detail");
    fs.appendFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-detail.md`), "\n## Phase 2\n\nadded later\n");
    W.X.F.writeState(sid, { workflow_init: "complete", clarify_intent: "complete", research: "complete", outline: "complete", detail: "pending" },
      ["clarify_intent", "outline", "detail"].map((step) => ({ step })));
    return { sid, A, run: W.leave(sid, { step: "detail", dest: A }) };
  }
  test("a scope change is presented first", () => {
    const { sid } = rescoped();
    const g = kept(sid);
    assert.strictEqual(g.action, "present-and-stop", g.out || g.err);
  });
  test("once the user approved the scope change, the leftover run is shown", () => {
    const { sid, run, A } = rescoped();
    R.assertRequest(W.gate(sid, null, ["--scope-change-approved"]), run, A, "detail", "detail");
    assert.deepStrictEqual(W.slotOf(sid), { run, phase: "pending" });
  });
}

module.exports = { registerOrder, registerPlaces, registerStages, registerBefore };
