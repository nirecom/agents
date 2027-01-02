"use strict";
// Tests: hooks/lib/session-handover/signal.js, hooks/lib/session-handover/local-record.js, hooks/lib/session-handover/precheck.js, hooks/stop-session-handover/own-signal.js, hooks/post-compact.js, bin/workflow/lib/next-step/handover-hold.js, bin/session-handover
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: a handover is offered at a step boundary and never inside a step, once per signal, and only to a session that
// can be stopped and brought back.
// TL3 gap: a real compaction, and the `background_tasks` a real Stop carries.
// Closest-to-action mitigation: the real PostCompact hook, next-step and sentinel handler on real states.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");
const kinds = require("./feature-3334-handover-signal/kind-cases");
const own = require("./feature-3334-handover-signal/own-cases");

const { P } = F;
const signal = F.load("hooks/lib/session-handover/signal.js");
after(F.cleanup);

const of = (sid, o) => signal.signalOf(sid, Object.assign({ nowMs: F.T0 }, o)).signal;
const compact = (sid, extra) => {
  const r = F.node("hooks/post-compact.js", [], { input: Object.assign({ session_id: sid, cwd: F.REPO, hook_event_name: "PostCompact", trigger: "auto" }, extra) });
  assert.strictEqual(r.code, 0, r.err);
  return F.getControl(sid);
};
const armed = (step, sid, over) => { F.putControl(sid, Object.assign({ compactions: F.DUE, armed_step: step }, over)); return F.background(sid); };
const paused = (sid) => { const r = F.nextStep(sid); return r.action === "paused" && r.reason === "session-handover"; };
// The intent.md `## Issues` that /workflow-init writes before it settles workflow_init for an existing issue.
const intent = (sid) => {
  fs.mkdirSync(process.env.WORKFLOW_PLANS_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), "## Issues\n\n- #3334\n");
};

caseBegin("handover-signal-count", "hooks/post-compact.js");
test("every compaction of the session itself counts, with or without a workflow", () => {
  const pm = F.nextSid();
  P.seedPm(pm, P.pm({ id: "pm-count", name: "Count" }), {});
  for (const sid of [F.nextSid(), pm, F.workflowAt("docs")]) {
    assert.strictEqual(compact(sid).compactions, 1);
    assert.strictEqual(compact(sid).compactions, 2);
    assert.strictEqual(compact(sid, { agent_id: "a1" }).compactions, 2, "a subagent's compaction counted");
  }
});
test("the step in progress is noted when the threshold is reached, and not replaced by a later one", () => {
  const sid = F.workflowAt("docs");
  F.putControl(sid, { compactions: F.DUE - 2 });
  assert.strictEqual(compact(sid).armed_step, undefined);
  assert.strictEqual(compact(sid).armed_step, "docs");
  F.workflowAt("review_docs", { sid });
  assert.strictEqual(compact(sid).armed_step, "docs");
});
test("a broken or odd control file does not stop the compaction", () => {
  for (const value of [[], { compactions: "x" }, { compactions: -1 }]) {
    const sid = F.nextSid();
    F.putControl(sid, value);
    assert.strictEqual(compact(sid).compactions, 1, JSON.stringify(value));
  }
});
caseEnd();

caseBegin("handover-signal-boundary", "hooks/lib/session-handover/signal.js");
const CURRENT = ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests", "review_tests", "write_code", "run_tests", "review_security", "docs", "review_docs", "user_verification", "merge_to_main", "pre_final_report_gate", "final_report"];
CURRENT.forEach((step, i) => {
  test(`${step}: nothing while it is open, the signal once it is settled`, () => {
    // review_tests is skipped, so that its own signal stays out of this table.
    const o = { skipped: ["review_tests"] };
    const sid = F.background(F.workflowAt(step, o));
    F.putControl(sid, { compactions: F.DUE - 1 });
    assert.strictEqual(compact(sid).armed_step, step);
    const before = F.nextStep(sid);
    for (const n of [1, 2]) {
      assert.strictEqual(of(sid), null, `look ${n}`);
      assert.ok(!paused(sid), `next-step ${n}`);
    }
    assert.strictEqual(F.nextStep(sid).reason, before.reason);
    // One write completes pre_final_report_gate and final_report, so the first has no settled state of its own.
    const settled = step === "pre_final_report_gate" ? "none-left" : CURRENT[i + 1] || "none-left";
    F.workflowAt(settled, Object.assign(o, { sid }));
    assert.strictEqual(of(sid), "compactions");
    const held = F.nextStep(sid);
    // With clarify_intent open, next-step answers its own `## Issues` precondition before it reaches the hold.
    const want = step === "workflow_init" ? ["blocked", "closes_issues-empty"] : ["paused", "session-handover"];
    assert.deepStrictEqual([held.action, held.reason], want, held.out + held.err);
  });
});
test("workflow_init settled with an intent.md nobody confirmed: the signal holds, and next-step asks for the approval first", () => {
  const sid = armed("workflow_init", F.workflowAt("clarify_intent"));
  intent(sid);
  assert.strictEqual(of(sid), "compactions");
  const r = F.nextStep(sid);
  assert.deepStrictEqual([r.action, r.reason], ["invoke", "awaiting-plan-approval: clarify_intent"]);
});
test("a half-closed state is sent back to /session-close, not held", () => {
  const sid = armed("pre_final_report_gate", F.workflowAt("final_report"));
  const r = F.nextStep(sid);
  assert.deepStrictEqual([r.action, r.skill], ["invoke", "session-close"]);
});
test("a session with nothing left is offered at once", () => {
  const sid = F.background(F.workflowAt("none-left"));
  F.putControl(sid, { compactions: F.DUE - 1 });
  assert.strictEqual(compact(sid).armed_step, "none-left");
  assert.strictEqual(of(sid), "compactions");
});
caseEnd();

caseBegin("handover-signal-settle-routes", "bin/workflow/lib/next-step/handover-hold.js");
for (const [name, step, settle] of [
  ["next-step --advance", "research", (sid) => F.node("bin/workflow/next-step", ["--advance", "--session", sid, "--step", "research", "--complete"])],
  ["a sentinel", "research", (sid) => F.node("hooks/workflow-mark.js", [], { input: { session_id: sid, cwd: F.REPO, tool_name: "Bash", tool_use_id: "t1", tool_input: { command: 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"' }, tool_response: { exit_code: 0 } } })],
  ["evidence", "docs", () => { fs.mkdirSync(path.join(F.REPO, "docs"), { recursive: true }); fs.writeFileSync(path.join(F.REPO, "docs", "s.md"), "x\n"); F.git(F.REPO, "add", "docs"); }, () => F.git(F.REPO, "rm", "-q", "-f", "docs/s.md")],
  ["a merge, which opens user_verification again", "merge_to_main", (sid) => require(path.join(P.ROOT, "hooks/workflow-state/delivery-settle.js")).settleMergeToMain(sid, { kind: "post-merge" })],
]) {
  test(name, (t) => {
    if (name === "evidence") t.after(() => F.git(F.REPO, "reset", "-q"));
    const sid = armed(step, F.workflowAt(step));
    assert.strictEqual(of(sid), null);
    settle(sid);
    assert.strictEqual(of(sid), "compactions");
    assert.ok(paused(sid));
  });
}
test("after a reset the step that is open now is waited for", () => {
  const sid = armed("docs", F.workflowAt("write_tests"));
  assert.ok(!paused(sid));
  assert.strictEqual(F.getControl(sid).armed_step, "write_tests");
  F.workflowAt("review_tests", { sid });
  assert.ok(paused(sid));
});
test("write_code that opens review_tests again is a boundary of its own", () => {
  const sid = armed("write_code", F.workflowAt("run_tests"));
  F.node("bin/workflow/next-step", ["--session", sid, "--reset", "review_tests"]);
  assert.deepStrictEqual(["review_tests", "write_code"].map((s) => P.io().readState(sid).steps[s].status), ["pending", "complete"]);
  assert.strictEqual(of(sid), "compactions");
});
test("a step that could not be noted is noted by the next next-step, and waited for", () => {
  const sid = F.background(F.workflowAt("docs"));
  F.putControl(sid, { compactions: F.DUE });
  assert.ok(!paused(sid));
  assert.strictEqual(F.getControl(sid).armed_step, "docs");
});
caseEnd();

caseBegin("handover-signal-review-tests", "hooks/lib/session-handover/signal.js");
const reviewed = (status) => { const sid = F.background(F.workflowAt("review_tests")); F.mark(sid, "review_tests", status); return sid; };
const append = (sid, signalName, outcome) => P.io().appendEvents(sid, [{ kind: "session_handover", signal: signalName, outcome, ticket_id: P.uuid(4), provenance: "observed", origin: "session-handover" }]);
test("its own completion offers the handover, once in a chain", () => {
  const sid = reviewed();
  assert.strictEqual(of(sid), "review_tests");
  assert.ok(paused(sid));
  for (const outcome of ["established", "failed", "skipped"]) {
    const next = reviewed();
    append(next, "review_tests", outcome);
    assert.strictEqual(of(next), null, outcome);
  }
});
test("a skipped one, a copied one and a started write_code offer nothing", () => {
  assert.strictEqual(of(reviewed("skipped")), null, "skipped");
  const copied = reviewed();
  P.writeRaw(copied, Object.assign(P.raw(copied), { upstream_session_id: F.nextSid(), upstream_copy_seq: P.raw(copied).events.length }));
  assert.strictEqual(of(copied), null, "copied");
  const begun = reviewed();
  F.mark(begun, "write_code", "in_progress");
  assert.strictEqual(of(begun), null, "begun");
});
test("with both signals, review_tests goes first and both are known", () => {
  const r = signal.signalOf(armed("review_tests", reviewed()), { nowMs: F.T0 });
  assert.deepStrictEqual([r.signal, r.both, r.nextStep, r.sessionType], ["review_tests", true, "write_code", "workflow"]);
});
caseEnd();

caseBegin("handover-signal-kind-offered", "hooks/lib/session-handover/signal.js");
kinds.offered();
caseEnd();

caseBegin("handover-signal-kind-silent", "hooks/lib/session-handover/signal.js");
kinds.silent();
kinds.callers();
caseEnd();

caseBegin("handover-signal-limits", "hooks/lib/session-handover/signal.js");
test("the threshold is 10 by default, and a bad value is 10 with a warning that names it", () => {
  for (const [raw, value, warns] of [[undefined, 10, false], [null, 10, false], ["", 10, false], ["10", 10, false], ["6", 6, false], ["2", 2, false], ["0", 0, false], ["abc", 10, true], ["-1", 10, true], ["2.5", 10, true], ["6x", 10, true]]) {
    const r = signal.parseThreshold(raw);
    assert.deepStrictEqual([r.value, Boolean(r.warning)], [value, warns], String(raw));
    if (warns) assert.match(r.warning, /\b10 is used/, String(raw));
  }
});
test(".env.example shows the value that is used when nothing is set, which is 10", () => {
  const shown = [...fs.readFileSync(path.join(P.ROOT, ".env.example"), "utf8").matchAll(/^SESSION_HANDOVER_COMPACTIONS=(.*?)\r?$/gm)].map((m) => m[1]);
  assert.deepStrictEqual([shown, String(signal.parseThreshold("").value)], [["10"], "10"]);
});
for (const [name, line, warns] of [["no setting", "", false], ["an invalid setting", "SESSION_HANDOVER_COMPACTIONS=abc\n", true]]) {
  test(`with ${name}, 9 compactions offer nothing and 10 do`, (t) => {
    const main = process.env.AGENTS_MAIN_ROOT;
    t.after(() => { process.env.AGENTS_MAIN_ROOT = main; });
    process.env.AGENTS_MAIN_ROOT = F.under(`main-default-${warns}`);
    fs.writeFileSync(path.join(process.env.AGENTS_MAIN_ROOT, ".env"), line);
    const warning = signal.thresholdWarning();
    if (warns) assert.match(warning, /\b10 is used/); else assert.strictEqual(warning, null);
    for (const [compactions, want] of [[9, null], [10, "compactions"]]) {
      const pm = F.background(F.nextSid());
      P.seedPm(pm, P.pm({ id: `pm-default-${warns}-${compactions}`, name: "Default" }), {});
      F.putControl(pm, { compactions });
      assert.strictEqual(of(pm), want, `PM session, ${compactions}`);
      assert.strictEqual(of(armed("docs", F.workflowAt("review_docs"), { compactions })), want, `workflow session, ${compactions}`);
    }
  });
}
test("a threshold of 0 turns the compaction signal off, and that one alone", () => {
  const due = armed("docs", F.workflowAt("review_docs"), { compactions: 50 });
  assert.strictEqual(of(due, { threshold: 0 }), null);
  assert.strictEqual(of(reviewed(), { threshold: 0 }), "review_tests");
});
test("the threshold comes from the global .env", (t) => {
  const main = process.env.AGENTS_MAIN_ROOT;
  t.after(() => { process.env.AGENTS_MAIN_ROOT = main; });
  for (const [value, want] of [["0", false], ["2", true]]) {
    process.env.AGENTS_MAIN_ROOT = F.under(`main-${value}`);
    fs.writeFileSync(path.join(process.env.AGENTS_MAIN_ROOT, ".env"), `SESSION_HANDOVER_COMPACTIONS=${value}\n`);
    const r = F.nextStep(armed("docs", F.workflowAt("review_docs"), { compactions: 2 }));
    assert.ok(r.action, `${value}: no answer: ${r.err}`);
    assert.strictEqual(r.action === "paused" && r.reason === "session-handover", want, `${value}: ${r.action} ${r.reason}`);
  }
});
test("after a failure the next compaction offers it again", () => {
  const sid = F.background(F.workflowAt("docs"));
  F.putControl(sid, { compactions: F.DUE, hold_until: F.DUE + 1 });
  assert.ok(!paused(sid));
  assert.strictEqual(F.getControl(sid).armed_step, undefined);
  assert.strictEqual(compact(sid).armed_step, "docs");
  F.workflowAt("review_docs", { sid });
  assert.ok(paused(sid));
});
test("a PM session needs the count alone", () => {
  const sid = F.background(F.nextSid());
  const n = F.DUE;
  P.seedPm(sid, P.pm({ id: "pm-limit", name: "Limit" }), {});
  for (const [control, want] of [[{ compactions: n - 1 }, null], [{ compactions: n }, "compactions"], [{ compactions: n, hold_until: n + 1 }, null], [{ compactions: n + 1, hold_until: n + 1 }, "compactions"]]) {
    F.putControl(sid, control);
    assert.strictEqual(of(sid), want, JSON.stringify(control));
  }
});
test("an offer nobody takes is over after 15 minutes", () => {
  const sid = armed("docs", F.workflowAt("review_docs"));
  assert.strictEqual(of(sid), "compactions");
  assert.strictEqual(F.getControl(sid).offered_at, F.iso(F.T0));
  assert.strictEqual(of(sid, { nowMs: F.T0 + 14 * F.MIN }), "compactions");
  assert.strictEqual(of(sid, { nowMs: F.T0 + 16 * F.MIN }), null);
  const c = F.getControl(sid);
  assert.deepStrictEqual([c.hold_until, c.armed_step, c.offered_at], [F.DUE + 1, undefined, undefined]);
});
test("a session with no state, no control file or a broken one has no signal", () => {
  const broken = F.nextSid();
  F.putControl(broken, "x");
  for (const sid of [F.nextSid(), F.workflowAt("docs"), broken]) assert.strictEqual(of(F.background(sid)), null);
});
caseEnd();

caseBegin("handover-own-stop", "hooks/stop-session-handover/own-signal.js");
own.stop();
caseEnd();

caseBegin("handover-answers", "bin/session-handover");
own.commands();
caseEnd();
