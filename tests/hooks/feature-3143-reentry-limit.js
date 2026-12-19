#!/usr/bin/env node
"use strict";
// Tests: hooks/gate-reset-from-sentinel.js, hooks/workflow-mark/reset-handler.js, hooks/workflow-state/reentry
// Tags: TL2, step-reentry, reentry-limit, reset-from, pretooluse, fail-closed, scope:issue-specific, pwsh-not-required, empty-reset, issue-3038
// #3143 S4/S8: the RESET_FROM gate asks (and records a reentry_ask with the PreToolUse tool_use_id)
// only when this reset takes a reentering step (#3038: complete, or pending with a current-window review row) to 3 reentries; structural asks record nothing; the
// reset handler applies a limit-reaching reset only on the latest unconsumed ask whose tool_use_id
// equals its own, and otherwise writes nothing (reentry-limit: no ask recorded).
// TL3 gap: the real PreToolUse -> Allow/Deny -> PostToolUse sequence of claude -p (tool_use_id
// shared by both hooks) is simulated here by calling the gate and the handler with the same id.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3143-reentry/fixture");
const { F } = X;
const E = X.env("f3143l");
after(() => { E.cleanup(); restore(); });

const CUR = "review_security";
const NO_ASK = /reentry-limit: no ask recorded/;
const gate = (sid, step, id, opts) => X.runGate(E, sid, X.bash(X.resetCmd(step), id), opts);
const reset = (sid, step, id) => X.resetHandler(E, sid, step, id);
// expectUnapplied(sid, r) — the handler refused and the stream did not move.
function expectUnapplied(sid, before, r, label) {
  assert.ok(r.unapplied.some((m) => NO_ASK.test(m)), `${label}: ${JSON.stringify(r)}`);
  assert.strictEqual(X.events(sid).length, before, `${label}: nothing may be written`);
}
// recomplete(sid, from) — the session redoes [from, CUR) after a reset.
const recomplete = (sid, from) => F.append(sid, F.completeRange(from, CUR));

caseBegin("limit-threshold", "hooks/gate-reset-from-sentinel.js");
test("count reaching 2 -> allow with no reentry_ask; reaching 3 -> ask naming reentry-limit and the steps", () => {
  const two = X.session("t2", CUR, ["write_code"]);
  const a = gate(two, "write_code", "toolu_t2");
  assert.strictEqual(a.decision, "allow", JSON.stringify(a));
  assert.deepStrictEqual(X.asks(two), []);
  const three = X.session("t3", CUR, ["write_code", "write_code"]);
  const b = gate(three, "write_code", "toolu_t3");
  assert.strictEqual(b.decision, "ask", JSON.stringify(b));
  assert.match(b.reason, /reentry-limit/);
  assert.match(b.reason, /RESET_FROM_write_code needs your approval/);
  for (const s of ["write_code", "run_tests"]) assert.ok(b.reason.includes(s), `${s} named: ${b.reason}`);
  const asks = X.asks(three);
  assert.strictEqual(asks.length, 1, JSON.stringify(asks));
  assert.strictEqual(asks[0].target, "write_code");
  assert.strictEqual(asks[0].tool_use_id, "toolu_t3");
  assert.deepStrictEqual(asks[0].steps.slice().sort(), ["run_tests", "write_code"]);
});
caseEnd();

caseBegin("structural-asks-stay", "hooks/gate-reset-from-sentinel.js");
test("structural asks remain and record no reentry_ask", () => {
  const sid = X.session("struct", CUR, ["write_code", "write_code"]);
  // #3038 S2-1: a structural ask records no reentry_ask only while no step reaches the limit; the
  // CONFIRM row runs on a session with no prior reset (the limit-reaching row is the next test).
  const fresh = X.session("struct-fresh", CUR, []);
  const rows = [
    ["unknown step", () => gate(sid, "bogus_step", "toolu_s1")],
    ["target after current", () => gate(sid, "docs", "toolu_s2")],
    ["current step", () => gate(sid, CUR, "toolu_s3")],
    ["CONFIRM_OUTLINE on, under the limit", () => gate(fresh, "outline", "toolu_s4", { cfg: E.cfg({ CONFIRM_OUTLINE: "on" }) })],
    ["runInTerminal", () => X.runGate(E, sid, { tool_name: "runInTerminal", tool_input: { command: X.resetCmd("write_code") }, tool_use_id: "toolu_s5" })],
  ];
  for (const [label, run] of rows) {
    const got = run();
    assert.strictEqual(got.decision, "ask", `${label}: ${JSON.stringify(got)}`);
    assert.deepStrictEqual([X.asks(sid), X.asks(fresh)], [[], []], `${label}: a structural ask records no reentry_ask`);
  }
  const unreadable = "f3143l-unreadable";
  require("node:fs").writeFileSync(F.statePath(unreadable), "{ not json", "utf8");
  assert.strictEqual(gate(unreadable, "write_code", "toolu_s6").decision, "ask", "state unreadable");
});
test("a structural ask that also reaches the limit records the reentry_ask (#3038 S2-1/S2-2)", () => {
  const sid = X.session("struct-limit", CUR, ["write_code", "write_code"]);
  const got = gate(sid, "outline", "toolu_s7", { cfg: E.cfg({ CONFIRM_OUTLINE: "on" }) });
  assert.strictEqual(got.decision, "ask", JSON.stringify(got));
  assert.match(got.reason, /confirm-flag-not-off; reentry-limit: /, "both reasons, structural first");
  assert.ok(got.reason.includes("write_code"), `the limit step is named: ${got.reason}`);
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, JSON.stringify(asks));
  assert.deepStrictEqual([asks[0].target, asks[0].tool_use_id], ["outline", "toolu_s7"]);
  assert.ok(asks[0].steps.includes("write_code"), JSON.stringify(asks[0]));
});
caseEnd();

caseBegin("cascade-one-reset", "hooks/workflow-mark/reset-handler.js");
test("one reset to write_tests adds one reentry per downstream complete step; the third asks once", () => {
  const sid = X.session("cascade", CUR, []);
  const down = ["review_tests", "run_tests", "write_code", "write_tests"];
  const count = X.reentry("countReentries");
  for (let i = 1; i <= 2; i++) {
    assert.strictEqual(gate(sid, "write_tests", `toolu_c${i}`).decision, "allow", `reset ${i} stays under the limit`);
    const r = reset(sid, "write_tests", `toolu_c${i}`);
    assert.deepStrictEqual(r.unapplied, [], `reset ${i}: ${r.unapplied}`);
    for (const s of down) assert.strictEqual(count(X.events(sid), s), i, `${s} after reset ${i}`);
    recomplete(sid, "write_tests");
  }
  assert.deepStrictEqual(X.asks(sid), []);
  const third = gate(sid, "write_tests", "toolu_c3");
  assert.strictEqual(third.decision, "ask", JSON.stringify(third));
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, "one ask for the whole reset");
  assert.deepStrictEqual(asks[0].steps.slice().sort(), down);
});
caseEnd();

caseBegin("ask-record-applies-once", "hooks/workflow-mark/reset-handler.js");
test("the handler with the ask's tool_use_id applies with approved_by and ask_seq; the ask is not reusable", () => {
  const sid = X.session("askrec", CUR, ["write_code", "write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_a1").decision, "ask");
  const askSeq = X.lastSeq(sid, (e) => e.kind === "reentry_ask");
  const r = reset(sid, "write_code", "toolu_a1");
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  const resetSeq = X.lastSeq(sid, (e) => e.kind === "reset");
  const got = X.events(sid).filter((e) => e.kind === "step_reentry" && e.trigger_id === `reset:${resetSeq}`);
  assert.deepStrictEqual(got.map((e) => e.step).sort(), ["run_tests", "write_code"]);
  for (const e of got) assert.deepStrictEqual([e.approved_by, e.ask_seq], ["reset-gate", askSeq], JSON.stringify(e));
  assert.strictEqual(X.reentry("isReentryHeld")(X.events(sid), "write_code"), false, "approved_by releases the hold");
  recomplete(sid, "write_code");
  // #3267: the approved reentry is the anchor, so only after 2 more reentries does the next reset reach the limit again.
  F.append(sid, ["write_code", "run_tests"].flatMap((s) => [X.reentryEv(s, "reset", "reset:a1-x"), X.reentryEv(s, "reset", "reset:a1-y")]));
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_a1"), "a consumed ask");
});
test("#3267: the reset-gate-approved reentry is the anchor — the next reset is under the limit again and applies without an ask", () => {
  const sid = X.session("askrec-anchor", CUR, ["write_code", "write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_an1").decision, "ask");
  assert.deepStrictEqual(reset(sid, "write_code", "toolu_an1").unapplied, []);
  recomplete(sid, "write_code");
  const limitSteps = X.reentry("limitSteps");
  assert.deepStrictEqual(limitSteps(F.read(sid), X.events(sid), "write_code", sid), [], "1 since the anchor: no step at the limit");
  const g = gate(sid, "write_code", "toolu_an2");
  assert.strictEqual(g.decision, "allow", `under the limit again: ${JSON.stringify(g)}`);
  const asksBefore = X.asks(sid).length;
  assert.deepStrictEqual(reset(sid, "write_code", "toolu_an2").unapplied, [], "applies with no ask");
  assert.strictEqual(X.asks(sid).length, asksBefore, "no new reentry_ask");
  recomplete(sid, "write_code");
  F.append(sid, ["write_code", "run_tests"].map((s) => X.reentryEv(s, "reset", "reset:an-2")));
  const third = gate(sid, "write_code", "toolu_an3");
  assert.strictEqual(third.decision, "ask", `the third reentry after the anchor asks again: ${JSON.stringify(third)}`);
});
caseEnd();

caseBegin("deny-reuse", "hooks/workflow-mark/reset-handler.js");
test("(1)(2) a denied ask (T1) never unlocks another call; a newer ask (T2) supersedes it", () => {
  const sid = X.session("deny", CUR, ["write_code", "write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_d1").decision, "ask");
  let before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_d2"), "T2 handler on T1's ask");
  assert.strictEqual(gate(sid, "write_code", "toolu_d2").decision, "ask");
  before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_d1"), "T1 handler after T2's ask");
  const r = reset(sid, "write_code", "toolu_d2");
  assert.deepStrictEqual(r.unapplied, [], `T2 applies: ${r.unapplied}`);
  assert.strictEqual(X.statusOf(sid, "write_code"), "pending");
});
test("(3) a handler without ctx.toolUseId does not apply a limit-reaching reset", () => {
  const sid = X.session("deny-noid", CUR, ["write_code", "write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_d3").decision, "ask");
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", undefined), "no toolUseId");
});
test("(4) a gate input without tool_use_id is denied and records no reentry_ask", () => {
  const sid = X.session("deny-gate", CUR, ["write_code", "write_code"]);
  const got = gate(sid, "write_code", undefined);
  assert.strictEqual(got.decision, "deny", JSON.stringify(got));
  assert.deepStrictEqual(X.asks(sid), []);
});
caseEnd();

caseBegin("race", "hooks/workflow-mark/reset-handler.js");
test("(1) allowed with no ask, then another reset reaches the limit first -> not applied", () => {
  const sid = X.session("race1", CUR, ["write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_r1").decision, "allow");
  F.append(sid, X.history(CUR, ["write_code"]).slice(F.completeRange("workflow_init", CUR).length));
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_r1"), "count moved to 2 after the gate");
  assert.strictEqual(X.statusOf(sid, "write_code"), "complete");
});
test("(2) an ask whose steps do not cover the handler's L -> not applied", () => {
  const sid = X.session("race2", CUR, ["write_code", "write_code"]);
  F.append(sid, [{ kind: "reentry_ask", target: "write_code", steps: ["write_code"], tool_use_id: "toolu_r2", provenance: "declared", origin: "fixture-3143" }]);
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_r2"), "steps miss run_tests");
});
test("(3) a handler of another call (tool_use_id differs) -> not applied", () => {
  const sid = X.session("race3", CUR, ["write_code", "write_code"]);
  assert.strictEqual(gate(sid, "write_code", "toolu_r3").decision, "ask");
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_other"), "other call");
});
test("(4) an allowed structural ask (no reentry_ask) is no basis for a limit-reaching reset", () => {
  const sid = X.session("race4", CUR, ["write_code", "write_code"]);
  const got = X.runGate(E, sid, { tool_name: "runInTerminal", tool_input: { command: X.resetCmd("write_code") }, tool_use_id: "toolu_r4" });
  assert.strictEqual(got.decision, "ask");
  const before = X.events(sid).length;
  expectUnapplied(sid, before, reset(sid, "write_code", "toolu_r4"), "structural ask");
});
caseEnd();

// #3038 S3-1: a step reenters on a reset when it is raw complete OR pending with a review row in its
// current window (X.reviewRow writes one such row, stamped now, after the seed).
const reviewRow = X.reviewRow;
caseBegin("pending-row-reentry", "hooks/workflow-mark/reset-handler.js");
test("a pending step with a review row in the current window reenters; without the row it does not (#3038)", () => {
  for (const withRow of [true, false]) {
    const sid = X.session(`pendrow-${withRow}`, CUR, []);
    if (withRow) reviewRow(sid, "security-code", 0);
    const r = reset(sid, "write_code", `toolu_p${withRow ? 1 : 0}`);
    assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
    const resetSeq = X.lastSeq(sid, (e) => e.kind === "reset");
    const got = X.events(sid).filter((e) => e.kind === "step_reentry" && e.trigger_id === `reset:${resetSeq}`).map((e) => e.step);
    assert.strictEqual(got.includes(CUR), withRow, `row=${withRow}: ${CUR} reenters only with a current-window row: ${JSON.stringify(got)}`);
    for (const s of ["write_code", "run_tests"]) assert.ok(got.includes(s), `row=${withRow}: complete ${s} still reenters`);
  }
});
test("the limit counts a pending step with a current-window row: its third reentry asks (#3038)", () => {
  const sid = X.session("pendrow-limit", CUR, []);
  F.append(sid, [X.reentryEv(CUR, "reset", "reset:fixture-p1"), X.reentryEv(CUR, "reset", "reset:fixture-p2")]);
  reviewRow(sid, "security-code", 2);
  const got = gate(sid, "write_code", "toolu_pl");
  assert.strictEqual(got.decision, "ask", JSON.stringify(got));
  assert.ok(got.reason.includes(CUR), `${CUR} named: ${got.reason}`);
  const asks = X.asks(sid);
  assert.strictEqual(asks.length, 1, JSON.stringify(asks));
  assert.ok(asks[0].steps.includes(CUR), JSON.stringify(asks[0]));
});
caseEnd();

// #3170 C6: a reset whose range holds no step that reenters (none complete, no pending step with a
// current-window review row — #3038), and a reset that writes nothing, never leave a step_reentry
// behind (the count is what the C6 audit of empty resets reads).
caseBegin("empty-reset-no-reentry", "hooks/workflow-mark/reset-handler.js");
test("a reset over a range with no reentering step writes no step_reentry; the count does not grow", () => {
  const sid = X.session("empty", CUR, []);
  const range = F.STEPS.slice(F.idx("write_code"), F.idx(CUR));
  F.append(sid, range.map((s) => F.st(s, "skipped")));
  const count = X.reentry("countReentries");
  const before = range.map((s) => count(X.events(sid), s));
  const r = reset(sid, "write_code", "toolu_e1");
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  const resetSeq = X.lastSeq(sid, (e) => e.kind === "reset");
  assert.ok(resetSeq > 0, "the reset itself is recorded (precondition)");
  const got = X.events(sid).filter((e) => e.kind === "step_reentry" && e.trigger_id === `reset:${resetSeq}`);
  assert.deepStrictEqual(got, [], JSON.stringify(got));
  assert.deepStrictEqual(range.map((s) => count(X.events(sid), s)), before);
});
test("a reset straight after a reset (range already pending, no current-window row) adds no reentry", () => {
  const sid = X.session("empty2", CUR, []);
  assert.deepStrictEqual(reset(sid, "write_code", "toolu_e2").unapplied, []);
  const count = X.reentry("countReentries");
  const before = count(X.events(sid), "write_code");
  const n0 = X.reentries(sid).length;
  const r = reset(sid, "write_code", "toolu_e3");
  assert.strictEqual(X.reentries(sid).length, n0, `no new step_reentry: ${JSON.stringify(r)}`);
  assert.strictEqual(count(X.events(sid), "write_code"), before);
});
caseEnd();

caseBegin("failed-reset-no-event", "hooks/workflow-mark/reset-handler.js");
test("a reset refused for an unapproved prior gate writes no event at all", () => {
  const sid = "f3143l-unapproved";
  F.seed(sid, F.completeRange("workflow_init", CUR, { unapproved: ["detail"] }));
  const before = X.events(sid).length;
  // The prior-gate check runs only with the gate's CONFIRM flag on: run the handler under it.
  const { withConfirmEnv } = require("../lib/confirm-env-fixture");
  const h = F.need("hooks/workflow-mark/reset-handler.js", "handle");
  const r = { messages: [], unapplied: [], fatal: [] };
  withConfirmEnv(E.cfg({ CONFIRM_DETAIL: "on" }), () => h({
    cmd: X.resetCmd("write_code"), sessionId: sid, repoCwd: E.REPO, toolCwd: E.REPO, toolUseId: "toolu_f1",
    pushMessage: (m) => r.messages.push(String(m)), pushUnapplied: (m) => r.unapplied.push(String(m)),
    signalFatal: (m) => r.fatal.push(String(m)),
  }));
  assert.ok(r.unapplied.length + r.fatal.length > 0, `the refusal is reported: ${JSON.stringify(r)}`);
  assert.strictEqual(X.events(sid).length, before, "no reset and no step_reentry");
  assert.strictEqual(X.statusOf(sid, "write_code"), "complete");
});
test("a reset on an unreadable state leaves the file untouched", () => {
  const sid = "f3143l-broken";
  const fs = require("node:fs");
  fs.writeFileSync(F.statePath(sid), "{ not json", "utf8");
  reset(sid, "write_code", "toolu_f2");
  assert.strictEqual(fs.readFileSync(F.statePath(sid), "utf8"), "{ not json");
});
caseEnd();

// #3249 S1: neither a session-inherit clear nor a cycle boundary restarts the reentry count, so the
// third reset of a step still reaches the limit and a held step stays held.
caseBegin("count-survives-inherit-and-boundary", "hooks/workflow-state/reentry");
test("after a session-inherit clear or a cycle_boundary, the third reset still asks and the count is not reset", () => {
  const { INHERIT_ORIGIN } = F.mod("hooks/workflow-state/inheritance/apply.js");
  const count = X.reentry("countReentries");
  const ROWS = [
    ["session-inherit clear", [{ kind: "step_annotations_cleared", step: "write_code", provenance: "backfilled", origin: INHERIT_ORIGIN },
      { kind: "step_annotations_cleared", step: "run_tests", provenance: "backfilled", origin: INHERIT_ORIGIN }]],
    ["cycle_boundary", [F.cycleBoundary(1)]],
  ];
  for (const [label, opener] of ROWS) {
    const sid = X.session(`carry-${label.replace(/[^a-z]/gi, "")}`, CUR, ["write_code", "write_code"]);
    F.append(sid, opener);
    assert.strictEqual(count(X.events(sid), "write_code"), 2, `${label}: the count stays 2`);
    const got = gate(sid, "write_code", `toolu_carry_${label.length}`);
    assert.strictEqual(got.decision, "ask", `${label}: ${JSON.stringify(got)}`);
    assert.match(got.reason, /reentry-limit/, `${label}: the limit ask`);
    assert.strictEqual(X.asks(sid).length, 1, `${label}: one reentry_ask`);
  }
});
test("a held step stays held across a session-inherit clear and a cycle_boundary", () => {
  const { INHERIT_ORIGIN } = F.mod("hooks/workflow-state/inheritance/apply.js");
  const held = X.reentry("isReentryHeld");
  const sid = X.session("carry-held", CUR, ["write_code", "write_code", "write_code"]);
  assert.strictEqual(held(X.events(sid), "write_code"), true, "control: held at 3");
  F.append(sid, [{ kind: "step_annotations_cleared", step: "write_code", provenance: "backfilled", origin: INHERIT_ORIGIN }]);
  assert.strictEqual(held(X.events(sid), "write_code"), true, "held after a session-inherit clear");
  F.append(sid, [F.cycleBoundary(1)]);
  assert.strictEqual(held(X.events(sid), "write_code"), true, "held after a cycle_boundary");
});
test("RESET_FROM_cleanup re-completes merge_to_main (reset-sentinel) and the boundary that follows keeps the count", () => {
  const { recordStepVerdict } = F.mod("hooks/workflow-state/record-step-verdict.js");
  const count = X.reentry("countReentries");
  const held = X.reentry("isReentryHeld");
  const sid = X.session("cleanup", "cleanup", ["write_code", "write_code", "write_code"]);
  const r = reset(sid, "cleanup", "toolu_cleanup");
  assert.deepStrictEqual(r.unapplied, [], r.unapplied.join("\n"));
  const resetSeq = X.lastSeq(sid, (e) => e.kind === "reset");
  assert.ok(X.events(sid).some((e) => e.seq > resetSeq && e.kind === "step_status" && e.step === "merge_to_main"
    && e.status === "complete" && e.origin === "reset-sentinel"), "control: merge_to_main re-completed by the reset");
  const res = recordStepVerdict(sid, "workflow_init", "complete", { gate: "sentinel" });
  assert.ok(res.ok, JSON.stringify(res));
  assert.ok(X.events(sid).some((e) => e.seq > resetSeq && e.kind === "cycle_boundary"), "control: the cycle closed");
  assert.strictEqual(count(X.events(sid), "write_code"), 3, "the count survives the boundary");
  assert.strictEqual(held(X.events(sid), "write_code"), true, "and the hold");
});
caseEnd();
