"use strict";
// Case bodies of ../feature-3170-b-reset-gate.js (#3170 S5). The caller owns the case markers.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const G = require("./fixture");

const { X, F } = G;
let n = 0;
const id = (tag) => `toolu_g_${tag}_${++n}`;

// basic(format, step, tag) -> {sid, seq} — one B record to step in the latest run of format.
function basic(format, step, tag, over) {
  const sid = G.session(tag, format);
  const run = G.runOf(format, over);
  G.withRun(sid, run);
  return { sid, run, seq: G.bRecord(sid, run, "C1", step) };
}

// everyPair — every format x return step: a valid B record skips the structural ask (a pre-implementation
// target asks without it) and the handler applies the reset with upstream_b_seq.
function everyPair() {
  for (const [format, steps] of Object.entries(G.RETURNS)) {
    for (const step of steps) {
      const label = `${format} -> ${step}`;
      const preImpl = step !== "write_tests";
      if (preImpl) G.expectStructural(G.session("ctl", format), step, id("ctl"), `${label} (no record)`);
      const { sid, seq } = basic(format, step, "pair");
      const t = id("pair");
      G.expectSkip(sid, step, t, label);
      G.expectApplied(sid, step, t, seq, label);
    }
  }
}

// userDecisionExample — C1 (-> outline) and C2 (-> clarify_intent) in one run: only the earliest return
// step skips; once consumed, any later reset of that run asks.
function userDecisionExample() {
  const sid = G.session("ude", "detail-plan");
  const run = G.runOf("detail-plan");
  G.withRun(sid, run);
  G.bRecord(sid, run, "C1", "outline");
  const c2 = G.bRecord(sid, run, "C2", "clarify_intent");
  G.expectStructural(sid, "outline", id("ude"), "RESET_FROM_outline (not the earliest)");
  const t = id("ude");
  G.expectSkip(sid, "clarify_intent", t, "RESET_FROM_clarify_intent (the earliest)");
  G.expectApplied(sid, "clarify_intent", t, c2, "applied with C2");
  F.append(sid, F.completeRange("clarify_intent", "detail"));
  G.expectStructural(sid, "outline", id("ude"), "after consumption: outline");
  G.expectStructural(sid, "clarify_intent", id("ude"), "after consumption: clarify_intent");
}

// latestOfTargetIsReturned — two records of one run to the same step: the latest one is consumed.
function latestOfTargetIsReturned() {
  const sid = G.session("latest", "detail-plan");
  const run = G.runOf("detail-plan");
  G.withRun(sid, run);
  G.bRecord(sid, run, "C1", "outline");
  const later = G.bRecord(sid, run, "C2", "outline");
  const t = id("latest");
  G.expectSkip(sid, "outline", t, "two records to outline");
  G.expectApplied(sid, "outline", t, later, "the latest record is the one consumed");
}

// oneBreakKeepsAsk — breaking exactly one condition keeps the structural ask; the control skips.
function oneBreakKeepsAsk() {
  const ctl = basic("detail-plan", "outline", "brk-ctl");
  G.row(ctl.sid, "outline-plan", 0, 5);
  G.expectSkip(ctl.sid, "outline", id("brk"), "control (a newer row of another format does not matter)");
  const ROWS = [
    ["(1) a newer round of the same format", (s) => G.row(s, "detail-plan", 0, 3)],
    ["(1) a newer reentry of the same format", (s) => G.row(s, "detail-plan", 1, 1)],
    ["(1) the record's cycle is older than the current cycle", (s) => G.cycle(s, "detail-plan", 2)],
    ["(3) the target differs from the return step", null, "clarify_intent"],
    ["(4) a reset event already consumed the record", (s, seq) => G.consume(s, seq, "outline", "detail")],
  ];
  for (const [label, breakIt, target] of ROWS) {
    const { sid, seq } = basic("detail-plan", "outline", "brk");
    if (breakIt) breakIt(sid, seq);
    G.expectStructural(sid, target || "outline", id("brk"), label);
  }
  const grp = G.session("brk-grp", "detail-plan");
  const run = G.runOf("detail-plan");
  G.withRun(grp, run);
  const c1 = G.bRecord(grp, run, "C1", "outline");
  G.bRecord(grp, run, "C2", "clarify_intent");
  G.consume(grp, c1, "outline", "detail");
  G.expectStructural(grp, "clarify_intent", id("brk"), "(4) one consumed record of the run consumes the whole run");
}

// runsAreSeparate — an older run's record fails (1); the latest run's record still skips.
function runsAreSeparate() {
  const sid = G.session("runs", "detail-plan");
  const old = G.runOf("detail-plan", { round: 1 });
  const cur = G.runOf("detail-plan", { round: 2 });
  G.withRun(sid, old);
  G.bRecord(sid, old, "C1", "clarify_intent");
  G.withRun(sid, cur);
  const seq = G.bRecord(sid, cur, "C1", "outline");
  G.expectStructural(sid, "clarify_intent", id("runs"), "the older run's record");
  const t = id("runs");
  G.expectSkip(sid, "outline", t, "the latest run's own earliest return step");
  G.expectApplied(sid, "outline", t, seq, "applied with the latest run's record");
}

// limitStillAsks — at the reentry limit a valid B record still yields the reentry_ask.
function limitStillAsks() {
  const sid = G.session("limit", "detail-plan", ["outline", "outline"]);
  const run = G.runOf("detail-plan");
  G.withRun(sid, run);
  const seq = G.bRecord(sid, run, "C1", "outline");
  const t = id("limit");
  const g = G.gate(sid, "outline", t);
  assert.strictEqual(g.decision, "ask", JSON.stringify(g));
  assert.match(g.reason, /reentry-limit/, g.reason);
  assert.doesNotMatch(g.reason, G.STRUCTURAL, "the structural ask was skipped; the limit ask remains");
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, JSON.stringify(asks));
  assert.strictEqual(asks[0].tool_use_id, t);
  G.expectApplied(sid, "outline", t, seq, "the approved limit ask applies and consumes the record");
}

// limitWithoutRecord — #3038 S2: a CONFIRM_* flag on, no B record, and the reset takes a step to the
// limit: decideReset answers "limit" (not "ask"), carrying the structural why; the gate records the
// reentry_ask, so the user-approved call applies.
function limitWithoutRecord() {
  const sid = G.session("limit-norec", "detail-plan", ["outline", "outline"]);
  const r = withConfirm(() => F.need("hooks/gate-reset-from-sentinel/decide.js", "decideReset")(
    { state: F.read(sid), sid, target: "outline", repoDir: G.E.REPO }));
  assert.strictEqual(r.decision, "limit", JSON.stringify(r));
  assert.match(r.why, G.STRUCTURAL, `the structural why is carried: ${r.why}`);
  assert.match(r.why, /reentry-limit/, r.why);
  const t = id("limit-norec");
  const g = G.gate(sid, "outline", t);
  assert.strictEqual(g.decision, "ask", JSON.stringify(g));
  assert.match(g.reason, /reentry-limit/, g.reason);
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, `the limit decision records its reentry_ask: ${JSON.stringify(asks)}`);
  assert.strictEqual(asks[0].tool_use_id, t);
  G.expectApplied(sid, "outline", t, undefined, "the approved limit ask applies without a record");
}
const withConfirm = (fn) => require("../../lib/confirm-env-fixture").withConfirmEnv(G.CFG_ON, fn);

// handlerFailsClosed — the record turns invalid between the gate and the handler: nothing is applied.
function handlerFailsClosed() {
  const ROWS = [
    ["a newer round lands", (s) => G.row(s, "detail-plan", 0, 3)],
    ["the cycle moves on", (s) => G.cycle(s, "detail-plan", 2)],
    ["another reset consumes the record", (s, seq) => G.consume(s, seq, "outline", "detail")],
  ];
  for (const [label, breakIt] of ROWS) {
    const { sid, seq } = basic("detail-plan", "outline", "fc");
    const t = id("fc");
    G.expectSkip(sid, "outline", t, `${label}: the gate allowed`);
    breakIt(sid, seq);
    const before = X.events(sid).length;
    const r = G.handler(sid, "outline", t);
    assert.ok(r.unapplied.length > 0, `${label}: the handler refuses: ${JSON.stringify(r)}`);
    assert.strictEqual(X.events(sid).length, before, `${label}: nothing is written`);
  }
}

// plannerObjectionApproved — PM (i): a planner-objection record of an APPROVED round skips the ask.
function plannerObjectionApproved() {
  const sid = G.session("pmi", "detail-plan");
  const run = G.runOf("detail-plan");
  G.withRun(sid, run, "APPROVED");
  const seq = G.bRecord(sid, run, "O1", "outline", "planner-objection");
  const t = id("pmi");
  G.expectSkip(sid, "outline", t, "planner-objection in an APPROVED round");
  G.expectApplied(sid, "outline", t, seq, "planner-objection consumed");
}

// decisionsTsvIsNotARecord — PM (ii): decisions.tsv rows (A and B) without an event still ask.
function decisionsTsvIsNotARecord() {
  const sid = G.session("pmii", "detail-plan");
  G.withRun(sid, G.runOf("detail-plan"));
  const tsv = path.join(G.ctlDir(sid, "detail-plan"), "detail-plan-upstream-decisions.tsv");
  fs.writeFileSync(tsv, "1\tC1\tdeadbeef\tA\tauto A\tledger=present\n1\tC2\tcafebabe\tB\tthe user chose B\tledger=present\n");
  G.expectStructural(sid, "outline", id("pmii"), "decisions.tsv B row");
  G.expectStructural(sid, "clarify_intent", id("pmii"), "decisions.tsv rows");
}

// regressionNoRecord — no B record: flags off allow and apply plainly; a flag on asks, and the
// user-approved call still applies (the B path does not take the approved structural ask away).
function regressionNoRecord() {
  const off = G.session("reg-off", "detail-plan");
  const t1 = id("reg");
  const g = G.gate(off, "outline", t1, G.E.CFG_OFF);
  assert.strictEqual(g.decision, "allow", JSON.stringify(g));
  const r = G.handler(off, "outline", t1, G.E.CFG_OFF);
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  assert.strictEqual(G.lastReset(off).upstream_b_seq, undefined, "no record, no upstream_b_seq");
  const on = G.session("reg-on", "detail-plan");
  const t2 = id("reg");
  G.expectStructural(on, "outline", t2, "flag on, no record");
  G.expectApplied(on, "outline", t2, undefined, "the user-approved structural ask applies");
}

// realRecorderToReset — the B record comes from the real PreToolUse / PostToolUse(AskUserQuestion)
// hooks (record-upstream-b-answer.js), not from bRecord: the gate skips the structural ask for E, the
// handler stamps that record's seq, and a second reset to E asks again (the record is consumed).
function realRecorderToReset() {
  const saved = process.env.AGENTS_STATE_DIR;
  const D = require("../feature-3170-b-record/driver");
  process.env.AGENTS_STATE_DIR = path.join(D.SCRATCH, "agents-state");
  try {
    const sid = G.session("real", "detail-plan");
    G.withRun(sid, G.runOf("detail-plan"));
    const r = D.ask(sid, "toolu_g_real_ask", D.source([["C1", "outline"]]), D.questions(["C1"]),
      { [D.qText("C1")]: "B: return upstream" });
    assert.strictEqual(r.post.status, 0, `recorder exit 0: ${r.post.stderr}`);
    const recs = D.records(sid);
    assert.strictEqual(recs.length, 1, `one real upstream_b_choice: ${JSON.stringify(recs)}`);
    assert.strictEqual(recs[0].tool_use_id, "toolu_g_real_ask", "written by the recorder, not the fixture");
    const t = id("real");
    G.expectSkip(sid, "outline", t, "(a) reset to E skips the structural ask");
    G.expectApplied(sid, "outline", t, recs[0].seq, "(b) upstream_b_seq is the recorded seq");
    F.append(sid, F.completeRange("outline", "detail"));
    G.expectStructural(sid, "outline", id("real"), "(c) a second reset to E asks again");
  } finally {
    if (saved === undefined) delete process.env.AGENTS_STATE_DIR;
    else process.env.AGENTS_STATE_DIR = saved;
    D.cleanup();
  }
}

// inheritExpiresRecord — #3249: a session-inherit clear of the review's step still moves the review
// cycle by one (reviewCycleOf keeps its value), so an upstream B record expires and the reset asks.
function inheritExpiresRecord() {
  const ctl = basic("detail-plan", "outline", "inh-ctl");
  const before = G.derivedCycle(ctl.sid, "detail-plan");
  G.expectSkip(ctl.sid, "outline", id("inh"), "control: the record is valid before the inherit");
  const { sid } = basic("detail-plan", "outline", "inh");
  F.append(sid, [{ kind: "step_annotations_cleared", step: "detail", provenance: "declared", origin: "session-inherit" }]);
  const cyc = F.need("hooks/workflow-state/reentry/reenters.js", "reviewCycleOf")(X.events(sid), "detail");
  assert.strictEqual(cyc, before + 1, `the inherit clear moves the cycle by one: ${cyc}`);
  G.expectStructural(sid, "outline", id("inh"), "after the inherit clear the upstream record has expired");
}

module.exports = {
  inheritExpiresRecord, everyPair, userDecisionExample, latestOfTargetIsReturned, oneBreakKeepsAsk, runsAreSeparate, limitStillAsks, limitWithoutRecord,
  handlerFailsClosed, plannerObjectionApproved, decisionsTsvIsNotARecord, regressionNoRecord, realRecorderToReset,
};
