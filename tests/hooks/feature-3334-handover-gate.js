"use strict";
// Tests: hooks/gate-session-handover.js, hooks/gate-session-handover/upstream.js, hooks/gate-session-handover/downstream.js, hooks/gate-session-handover/step-records.js, hooks/workflow-mark.js, hooks/workflow-mark/session-handover-skip-handler.js, hooks/lib/sentinel-patterns/ask-protected.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: while a handover is pending the upstream cannot begin its next step and the downstream cannot work at all;
// the user's sentinel lifts both.
// TL3 gap: the ask dialog of the sentinel, and a PreToolUse deny inside a live session.
// Closest-to-action mitigation: the gate runs on PreToolUse payloads, the sentinel through the real PostToolUse handler.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../lib/session-handover-fixture");

const { P } = F;
const gate = F.load("hooks/gate-session-handover.js");
after(F.cleanup);

const SKIP = "WORKFLOW_SESSION_HANDOVER_SKIPPED";
const skill = (name) => ["Skill", { skill: name }];
const bash = (command) => ["Bash", { command }];
const mark = (step) => bash(`echo "<<WORKFLOW_MARK_STEP_${step}_complete>>"`);
const nextStep = (args) => bash(`node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session x ${args}`);
const decide = async (sid, [tool_name, tool_input], at = F.T0) => {
  const r = await gate.decide({ session_id: sid, cwd: F.REPO, hook_event_name: "PreToolUse", tool_name, tool_input }, { now: () => at });
  return r ? r.deny : null;
};
const denied = async (sid, call, at) => { const why = await decide(sid, call, at); assert.ok(why && why.includes(SKIP), `${JSON.stringify(call)}: ${why}`); return why; };
const passes = async (sid, call, at) => assert.strictEqual(await decide(sid, call, at), null, JSON.stringify(call));
// offered(step, armed) -> a session whose next step is `step` and whose signal holds. It is at work: of an idle one the
// settler that the exit starts would wait for the end, in the temp dir, longer than this file runs.
function offered(step = "run_tests", armed = "write_code") {
  const sid = F.workflowAt(step, { skipped: ["review_tests"] });
  F.putControl(sid, { compactions: F.DUE, armed_step: armed, offered_at: F.iso(F.T0) });
  return F.background(sid, { status: "busy" });
}

caseBegin("handover-gate-upstream", "hooks/gate-session-handover/upstream.js");
test("the next step cannot begin by its skill or by a record of it", async () => {
  const sid = offered();
  for (const c of [skill("run-tests"), mark("run_tests"), nextStep("--advance --step run_tests --complete"), nextStep("--mark run_tests")]) await denied(sid, c);
});
test("everything else goes through", async () => {
  const sid = offered();
  for (const c of [skill("supervisor-report"), skill("write-code"), mark("write_code"), nextStep("--advance --step write_code --complete"), nextStep(""), bash("npm test"), bash(`echo "<<${SKIP}: later>>"`), bash(""), ["Bash", {}], ["Skill", {}], ["Edit", { file_path: "a.js" }]]) await passes(sid, c);
});
test("a step without a skill is held by its record alone", async () => {
  await denied(offered("branching_complete", "detail"), mark("branching_complete"));
  const last = offered("final_report", "pre_final_report_gate");
  await denied(last, nextStep("--advance --step final_report --complete"));
  await passes(last, skill("supervisor-report"));
});
test("every way of recording the step is seen, and only for that step", async () => {
  const sid = offered("clarify_intent", "workflow_init");
  const sentinel = (body) => bash(`echo "<<WORKFLOW_${body}>>"`);
  const driver = (cli, args) => bash(`node "$AGENTS_MAIN_ROOT/bin/workflow/${cli}" --session x ${args}`);
  for (const c of [skill("/clarify-intent"), sentinel("CLARIFY_INTENT_NOT_NEEDED: small fix"), sentinel("CONFIRM_INTENT: agreed"),
    driver("record-skip-judgment", "--advance --step clarify_intent"), driver("set-deliverable-type", "--advance --step clarify_intent"), driver("set-workflow-type", "--advance --step clarify_intent")]) await denied(sid, c);
  for (const c of [sentinel("CONFIRM_OUTLINE: agreed"), sentinel("RESEARCH_NOT_NEEDED: small fix"), driver("set-workflow-type", "--advance --step research"),
    driver("record-skip-judgment", "--step clarify_intent")]) await passes(sid, c);
});
test("no signal, a PM session, a finished session and a broken control file hold nothing", async () => {
  const pm = F.nextSid();
  P.seedPm(pm, P.pm({ id: "pm-gate", name: "Gate" }), {});
  F.putControl(pm, { compactions: F.DUE });
  const broken = F.workflowAt("run_tests", { skipped: ["review_tests"] });
  F.putControl(broken, "x");
  for (const sid of [F.workflowAt("run_tests", { skipped: ["review_tests"] }), pm, offered("none-left", "none-left"), broken, F.nextSid()]) await passes(F.background(sid), skill("run-tests"));
});
test("the hold ends 15 minutes after the offer, and with the deadline of an issued ticket", async () => {
  const sid = offered();
  await denied(sid, skill("run-tests"), F.T0 + 14 * F.MIN);
  await passes(sid, skill("run-tests"), F.T0 + 16 * F.MIN);
  const issued = offered();
  F.putTicket({ upstream: { sid: issued } });
  await denied(issued, skill("run-tests"), F.T0 + 299 * F.SEC);
  await passes(issued, skill("run-tests"), F.T0 + 301 * F.SEC);
});
caseEnd();

// taking(over) -> a downstream with a copied state and the ticket it was launched for.
function taking(over) {
  const sid = F.workflowAt("run_tests");
  P.writeRaw(sid, Object.assign(P.raw(sid), { upstream_session_id: F.nextSid(), upstream_copy_seq: P.raw(sid).events.length }));
  const { attachId } = F.launched(sid);
  const t = F.putTicket(Object.assign({ downstream: { sid, attach_id: attachId } }, over));
  F.putControl(sid, { as_downstream: t.ticket_id });
  return { sid, id: t.ticket_id };
}
const WORK = [skill("run-tests"), skill("supervisor-report"), mark("run_tests"), nextStep("--advance --step run_tests --complete"), nextStep("--mark run_tests"), bash(`echo "<<WORKFLOW_RESET_FROM_detail: again>>"`),
  ["Write", { file_path: "a.js" }], ["Edit", { file_path: "a.js" }], ["MultiEdit", { file_path: "a.js" }], ["NotebookEdit", { notebook_path: "a.ipynb" }]];

caseBegin("handover-gate-downstream", "hooks/gate-session-handover/downstream.js");
test("before the handover is established the downstream can only take it over", async () => {
  const { sid, id } = taking();
  for (const c of WORK) await denied(sid, c);
  for (const c of [skill("resume-session"), ["Read", { file_path: "a.js" }], bash(`node bin/resume-session-detect --from x --ticket ${id}`), bash("git status"), nextStep(""), bash(`echo "<<${SKIP}: x>>"`)]) await passes(sid, c);
});
test("a cancelled ticket keeps the limit and says something else; an established one lifts it", async () => {
  const open = taking();
  const off = taking({ status: "cancelled", reason: "deadline-passed" });
  assert.notStrictEqual(await denied(off.sid, WORK[0]), await decide(open.sid, WORK[0]));
  for (const c of WORK) await denied(off.sid, c);
  const on = taking({ status: "established" });
  for (const c of WORK) await passes(on.sid, c);
});
caseEnd();

// The sentinels that settle a step without naming it: [what stands after WORKFLOW_, its step, the step armed before it].
const OWN = [
  ["CLARIFY_INTENT_COMPLETE", "clarify_intent", "workflow_init"],
  ["CONFIRM_INTENT: agreed", "clarify_intent", "workflow_init"],
  ["CONFIRM_OUTLINE: agreed", "outline", "research"],
  ["CONFIRM_DETAIL: agreed", "detail", "outline"],
  ["BRANCHING_COMPLETE: worktree made", "branching_complete", "detail"],
  ["BRANCHING_DECIDED: worktree made", "branching_complete", "detail"],
  ["REVIEW_TESTS_COMPLETE: no finding", "review_tests", "write_tests"],
  ["REVIEW_TESTS_WARNINGS: two findings", "review_tests", "write_tests"],
  ["REVIEW_TESTS_WARNINGS_ACCEPTED: known", "review_tests", "write_tests"],
  ["RUN_TESTS_UNRUNNABLE_ACCEPTED: no runner", "run_tests", "write_code"],
  ["USER_VERIFIED: released", "user_verification", "push_branch"],
];

caseBegin("handover-gate-own-sentinels", "hooks/gate-session-handover/step-records.js");
for (const [body, step, armed] of OWN) {
  test(`${body.split(":")[0]} records ${step}: held while that step is next or nothing may be recorded, else free`, async () => {
    const call = bash(`echo "<<WORKFLOW_${body}>>"`);
    await denied(offered(step, armed), call);
    const [other, before] = step === "run_tests" ? ["docs", "review_security"] : ["run_tests", "write_code"];
    const elsewhere = offered(other, before);
    await denied(elsewhere, mark(other));
    await passes(elsewhere, call);
    await denied(taking().sid, call);
    await passes(taking({ status: "established" }).sid, call);
  });
}
caseEnd();

// skipped(sid, reason) -> the sentinel, as the approved Bash call reaches the handler.
const skipped = (sid, reason = "go on here") => F.node("hooks/workflow-mark.js", [], { input: { session_id: sid, cwd: F.REPO, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "t1", tool_input: { command: `echo "<<${SKIP}: ${reason}>>"` }, tool_response: { exit_code: 0 } } });

caseBegin("handover-gate-exit", "hooks/workflow-mark.js");
test("an offer is put off to the next compaction", () => {
  const sid = offered();
  skipped(sid);
  const c = F.getControl(sid);
  assert.deepStrictEqual([c.hold_until, c.armed_step, c.offered_at], [F.DUE + 1, undefined, undefined]);
  assert.strictEqual(F.nextStep(sid).reason, "run_tests");
});
test("a ticket is cancelled until the stop was asked for, and not after", () => {
  for (const [stop, want] of [[{}, "cancelled"], [{ requested_at: F.iso(F.T0) }, "issued"]]) {
    const sid = offered();
    const t = F.putTicket({ upstream: { sid }, stop }, { issuedAt: Date.now() });
    skipped(sid);
    assert.strictEqual(F.getTicket(t.ticket_id).status, want);
  }
});
test("a downstream becomes a plain session with an empty state, and its open ticket is cancelled", () => {
  for (const status of ["issued", "cancelled"]) {
    const { sid, id } = taking({ status });
    skipped(sid);
    assert.strictEqual(F.getTicket(id).status, "cancelled");
    assert.strictEqual(F.getControl(sid).as_downstream, undefined);
    const st = P.raw(sid);
    assert.ok(!st.upstream_session_id, "still a downstream");
    const steps = P.io().readState(sid).steps;
    assert.deepStrictEqual(Object.keys(steps).filter((s) => steps[s].status !== "pending"), [], "the copied progress stayed");
  }
});
test("an established downstream keeps its state", () => {
  const { sid, id } = taking({ status: "established" });
  const before = P.raw(sid).upstream_session_id;
  skipped(sid);
  assert.strictEqual(P.raw(sid).upstream_session_id, before);
  assert.strictEqual(F.getTicket(id).status, "established");
});
test("without a reason nothing is lifted", () => {
  const sid = offered();
  skipped(sid, " ");
  assert.strictEqual(F.getControl(sid).hold_until, undefined);
});
test("a downstream whose ticket is gone still becomes a plain session", () => {
  const { sid, id } = taking();
  fs.rmSync(F.ticketFile(id));
  skipped(sid);
  assert.strictEqual(F.getControl(sid).as_downstream, undefined);
  assert.ok(!P.raw(sid).upstream_session_id, "still a downstream");
});
// said(command, sessionId) -> what the handler answers: its return, then each message with its kind.
function said(command, sessionId) {
  const { handle } = require(path.join(P.ROOT, "hooks/workflow-mark/session-handover-skip-handler.js"));
  const messages = [];
  const handled = handle({ cmd: command, sessionId, pushMessage: (m) => messages.push(`applied ${m}`), pushUnapplied: (m) => messages.push(`unapplied ${m}`) });
  return [handled, ...messages];
}
test("what cannot be applied is said so", () => {
  const sentinel = `echo "<<${SKIP}: go on here>>"`;
  assert.deepStrictEqual(said("echo hello", "x"), [false]);
  for (const [command, sid, why] of [
    [`echo "<<${SKIP}>>"`, "x", /a reason is required/],
    [`echo "<<${SKIP}: none>>"`, "x", /placeholder/],
    [sentinel, null, /NOT recorded/],
    [sentinel, F.background(F.workflowAt("run_tests", { skipped: ["review_tests"] })), /no handover is due/],
  ]) {
    const [handled, message, ...more] = said(command, sid);
    assert.deepStrictEqual([handled, more], [true, []], command);
    assert.match(message, /^unapplied /);
    assert.match(message, why);
  }
});
caseEnd();

caseBegin("handover-gate-ask-protected", "hooks/lib/sentinel-patterns/ask-protected.js");
test("the exit is a sentinel the user has to approve", () => {
  const { askProtectedNamesIn } = require(path.join(P.ROOT, "hooks/lib/sentinel-patterns/ask-protected.js"));
  assert.deepStrictEqual(askProtectedNamesIn(`echo "<<${SKIP}: later>>"`), [SKIP.replace("WORKFLOW_", "")]);
});
caseEnd();

caseBegin("handover-gate-registered", "hooks/gate-session-handover.js");
test("settings.json runs the handover hooks where they are needed", () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(P.ROOT, "settings.json"), "utf8"));
  const of = (event, file) => (hooks[event] || []).flatMap((g) => (g.hooks || []).filter((h) => `${h.command} ${(h.args || []).join(" ")}`.includes(file)).map((h) => ({ matcher: g.matcher || "", timeout: h.timeout })));
  const tools = of("PreToolUse", "gate-session-handover.js").flatMap((h) => h.matcher.split("|"));
  for (const t of ["Skill", "Bash", "runInTerminal", "runCommands", "Write", "Edit", "MultiEdit", "NotebookEdit"]) assert.ok(tools.includes(t), `the gate does not see ${t}`);
  assert.strictEqual(of("UserPromptSubmit", "session-handover-prompt.js").length, 1);
  assert.deepStrictEqual(of("Stop", "stop-session-handover.js").map((h) => h.timeout), [360]);
});
caseEnd();
