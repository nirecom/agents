#!/usr/bin/env node
// tests/hooks/feature-3172-question-on-stop.js
// Tests: hooks/lib/jev-stop-consult.js, hooks/stop-premature-stop-guard.js, hooks/lib/jev/adapters/continuation.js
// Tags: TL2, hooks, jev, stop-guard, question-on-stop, continue-on-stop, continuation, background-wait, mock-server, scope:issue-specific, pwsh-not-required
// #3172: at Stop, Jev is asked whether the turn ended with a plain-text question to the user
// (plain-text-question) on the routes keysForRoute names, alone (question-on-stop) or with the
// continue-on-stop keys (continue-and-question-on-stop); a confident yes blocks once per turn with a
// reason that sends the question to AskUserQuestion. A background task still running drops the key.
// TL3 gap: the real Jev's semantic judgment of the question wording (the mock answers per key
// only) and Claude Code's own 10 s hook timeout. Mitigation: the request body's question text is
// asserted, and the hook's fail-open time budget is measured against a slow mock and a hung next-step.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { after, test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./feature-2461-jev/fixture");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3172q-"));
const mock = F.startMock(path.join(ROOT, "mock"));
after(() => {
  mock.stop();
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const J = JSON.stringify;
const GUARD = "hooks/stop-premature-stop-guard.js";
const CONSULT = "hooks/lib/jev-stop-consult.js";
const ADAPTER = "hooks/lib/jev/adapters/continuation.js";
const Q = "plain-text-question";
const C = ["announced-next-action", "work-remaining"];
const DELEGATED = ["research", "detail", "write_tests", "review_tests"];
const STEPS = require(F.lib("hooks/workflow-state/state-io/core.js")).VALID_STEPS;
const LATER = STEPS.slice(STEPS.indexOf("clarify_intent") + 1);
const WORK = [F.U("go"), F.A(F.TU("Bash", { command: "ls" })), F.R(), F.A(F.T("Should I also update the docs? MARKER-3172"))];
const DIALOG = [F.U("what does report.js do?"), F.A(F.T("It renders the summary table. Want me to add a column?"))];
// BG(opts): a turn that launched a background Agent (toolu_bg1) and ended with a question.
const BG_ID = "toolu_bg1";
const noteText = (id, task = "a3d0001") => ["<task-notification>", `<task-id>${task}</task-id>`, ...(id ? [`<tool-use-id>${id}</tool-use-id>`] : []), "<status>completed</status>", "</task-notification>"].join("\n");
const NOTE = {
  queue: (id, task) => ({ type: "queue-operation", operation: "enqueue", content: noteText(id, task) }),
  attachment: (id, task) => ({ type: "attachment", attachment: { type: "queued_command", prompt: noteText(id, task) } }),
  origin: (id, task) => ({ type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: noteText(id, task) } }),
};
function BG({ launchId = BG_ID, note = null } = {}) {
  const res = { type: "tool_result", content: "Async agent launched" };
  if (launchId) res.tool_use_id = launchId;
  return [F.U("start the agent"), F.A({ type: "tool_use", id: BG_ID, name: "Agent", input: { description: "bg", prompt: "x", run_in_background: true } }),
    { type: "user", message: { role: "user", content: [res] }, toolUseResult: { isAsync: true, status: "async_launched", agentId: "a3d0001", description: "bg" } },
    ...(note ? [note] : []), F.A(F.T("Started it. Shall I continue with the docs meanwhile?"))];
}

const SEED = {
  done: (sc, sid) => { F.seedStarted(sc, sid); F.markSteps(sc, sid, LATER.map((s) => [s, "skipped"])); },
  blocked: (sc, sid) => F.markSteps(sc, sid, [["workflow_init", "complete"]]),
  abort: (sc, sid) => { F.seedStarted(sc, sid); F.markSteps(sc, sid, [["branching_complete", "complete"]]); },
  invoke: (sc, sid) => F.seedStarted(sc, sid),
  closingGate: (sc, sid) => {
    F.seedStarted(sc, sid);
    F.markSteps(sc, sid, LATER.filter((s) => s !== "pre_final_report_gate" && s !== "final_report").map((s) => [s, "skipped"]));
  },
};
let n = 0;
function scene(seed, entries = WORK) {
  const sc = F.scene(ROOT, `s${++n}-${seed}`);
  const sid = F.newSid();
  SEED[seed](sc, sid);
  const tp = F.writeTranscript(sc, "t", entries);
  F.promptTurn(sc, sid, tp);
  return { sc, sid, tp };
}
// Every hook run pins JEV_AUTO_CONTINUE (on unless the case says otherwise).
function stop(s, extra = {}, input = {}) {
  const before = mock.count("systemone");
  const o = F.runHook(s.sc, mock, GUARD, Object.assign({ session_id: s.sid, hook_event_name: "Stop", stop_hook_active: false, transcript_path: s.tp, cwd: F.fwd(s.sc.cwd) }, input),
    Object.assign({ JEV_AUTO_CONTINUE: "on" }, extra));
  const block = o.json && o.json.decision === "block" ? o.json : null;
  return { o, block, q: mock.count("systemone") - before };
}
// asked() -> the keys (hyphen spelling) of the systemone requests since the mock's last mode reset.
const bodies = () => mock.requests().map((r) => JSON.parse(r.body_text));
const asked = () => [...new Set(bodies().flatMap((b) => Object.keys(b.questions || {})).map((k) => k.replace(/_/g, "-")))].sort();
const lastDirection = (s) => {
  const rs = F.records(s.sc).filter((r) => r.point === "continuation" && r.judged_in && r.judged_in.kind === "hook");
  return rs.length ? rs[rs.length - 1].final.direction : null;
};
const action = (s) => F.nextStep(s.sc, null, s.sid, [], { JEV: "off" }).kv("ACTION");
const P = (probs) => mock.conv(0.02, probs);
const ALL = { [Q]: 0.97, "work-remaining": 0.97, "announced-next-action": 0.97 };
const isQuestionReason = (b) => !!b && b.reason.includes("[jev question-on-stop]") && b.reason.includes("AskUserQuestion");
const isJevBlock = (b) => !!b && /\[jev /.test(b.reason);
const fake = (out) => F.fakeNextStepEnv(`stdout:${out}`);

// consultChild(s, route, opt) -> {out, seen, q}: consult() called directly in a child with the hook's env.
const CONSULT_JS = `
const ov = require(${J(F.lib("hooks/lib/jev/test-overrides.js"))}).captureTestOverrides(process.env);
const opt = JSON.parse(process.argv[5]);
if (typeof opt.uptime === "number") process.uptime = () => opt.uptime;
const seen = [];
const tr = require(${J(F.lib("hooks/lib/transcript-reader.js"))});
const orig = tr.readTurnTail;
tr.readTurnTail = function (o) {
  if (o && o.deadlineAt !== undefined) seen.push({ deadlineAt: o.deadlineAt, now: Date.now(), expect: Date.now() - Math.round(process.uptime() * 1000) + 9000 });
  return orig.apply(this, arguments);
};
const m = require(${J(F.lib(CONSULT))});
Promise.resolve().then(() => m.consult(JSON.parse(process.argv[3]), { sid: process.argv[2], transcriptPath: process.argv[4], overrides: ov }))
  .then((out) => console.log(JSON.stringify({ out: out || null, seen })), (e) => console.log(JSON.stringify({ err: String((e && e.message) || e), seen })));`;
function consultChild(s, route, opt = {}) {
  const before = mock.count("systemone");
  const o = F.nodeEval(s.sc, mock, CONSULT_JS, [s.sid, J(route), s.tp, J(opt)], { JEV_AUTO_CONTINUE: "on" });
  assert.strictEqual(o.status, 0, o.stderr.slice(0, 400));
  assert.ok(o.json && !o.json.err, `consult ran (${o.stdout.slice(0, 300)})`);
  return Object.assign(o.json, { q: mock.count("systemone") - before });
}
const BLOCKED_ROUTE = { sessionExemption: null, action: "blocked", outputExemption: null };
const DIALOG_ROUTE = { sessionExemption: null, action: "invoke", outputExemption: "user-dialog-turn" };

caseBegin("keys-for-route-table", "hooks/lib/jev-stop-consult.js");
// cat(keys) -> "QC" / "Q" / "C" / "" ; any other string in the result fails.
function cat(keys) {
  assert.ok(Array.isArray(keys), "an array");
  for (const k of keys) assert.ok(k === Q || C.includes(k), `known key ${k}`);
  return (keys.includes(Q) ? "Q" : "") + (keys.some((k) => C.includes(k)) ? "C" : "");
}
const OUT_ASK_Q = ["user-dialog-turn", "jev-wait-on-invoke"];
const OUT_NO_Q = ["awaiting-plan-approval", "human-web-merge-wait", "workflow-aborted-reason"];
// #2935 S8 pending-presentation, #3382 pending-verbatim-display, #3334 session-handover: another guard speaks for the turn, so no question either.
const SESSION_NO = ["workflow-off", "next-step-paused", "session-handover", "pre-workflow-init", "workflow-aborted", "pm-session", "pending-presentation", "pending-verbatim-display"];
const r = (act, outputExemption = null) => ({ sessionExemption: null, action: act, outputExemption });
const TABLE = [
  ...["workflow-off", "next-step-paused", "session-handover", "workflow-aborted", "pm-session", "pending-presentation", "pending-verbatim-display"].map((e) => [{ sessionExemption: e, inFlightStep: null }, ""]),
  [{ sessionExemption: "step-in-flight", inFlightStep: "write_code" }, "QC"],
  ...DELEGATED.map((st) => [{ sessionExemption: "step-in-flight", inFlightStep: st }, ""]),
  ...OUT_ASK_Q.map((e) => [r("invoke", e), "Q"]),
  ...OUT_NO_Q.map((e) => [r("invoke", e), ""]),
  [r("done"), "C"],
  ...[...OUT_ASK_Q, ...OUT_NO_Q].map((e) => [r("done", e), ""]),
  ...["blocked", "abort", null].flatMap((a) => [[r(a), "QC"], ...OUT_ASK_Q.map((e) => [r(a, e), "Q"]), ...OUT_NO_Q.map((e) => [r(a, e), ""])]),
];
test("keysForRoute: the Step 5 route table", () => {
  const { keysForRoute } = require(F.lib(CONSULT));
  for (const [route, want] of TABLE) assert.strictEqual(cat(keysForRoute(route)), want, J(route));
});
test("every C4_EXEMPTIONS id is placed on the asking or the not-asking side", () => {
  const { keysForRoute } = require(F.lib(CONSULT));
  const { C4_EXEMPTIONS } = require(F.lib(GUARD));
  const ids = (phase) => C4_EXEMPTIONS.filter((e) => e.phase === phase).map((e) => e.id).sort();
  assert.deepStrictEqual(ids("next-step-output"), [...OUT_ASK_Q, ...OUT_NO_Q].sort(), "a new next-step-output row needs a route decision here");
  assert.deepStrictEqual(ids("session"), [...SESSION_NO, "step-in-flight"].sort(), "a new session row needs a route decision here");
  for (const e of OUT_ASK_Q) assert.ok(keysForRoute(r("invoke", e)).includes(Q), e);
  for (const e of OUT_NO_Q) assert.ok(!keysForRoute(r("invoke", e)).includes(Q), e);
  for (const e of SESSION_NO.filter((x) => x !== "pre-workflow-init")) assert.deepStrictEqual(keysForRoute({ sessionExemption: e, inFlightStep: null }), [], e);
});
caseEnd();

caseBegin("excluded-sessions", "hooks/stop-premature-stop-guard.js");
const stateDir = (s) => F.nodeEval(s.sc, null, `console.log(JSON.stringify({ d: require(${J(F.lib("hooks/workflow-state"))}).getSessionStateDir(process.argv[2]) }))`, [s.sid], { JEV: "off" }).json.d;
const mustEval = (s, code) => { const o = F.nodeEval(s.sc, null, code, [s.sid], { JEV: "off" }); assert.strictEqual(o.status, 0, o.stderr.slice(0, 300)); };
const EXCLUDED = [
  ["workflow-off", (s) => fs.writeFileSync(path.join(stateDir(s), `${s.sid}.workflow-off`), "")],
  ["next-step-paused", (s) => mustEval(s, `process.exit(require(${J(F.lib("hooks/lib/next-step-pause-marker.js"))}).writePauseMarker(process.argv[2], { reason: "test pause" }) ? 0 : 1)`)],
  ["workflow-aborted", (s) => mustEval(s, `require(${J(F.lib("hooks/workflow-state/workflow-abort.js"))}).recordWorkflowAborted(process.argv[2], { reason: "test", origin: "abort-sentinel" })`)],
  ["pm-session", (s) => mustEval(s, `const P = require(${J(F.lib("tests/lib/pm-state-fixture.js"))}); const st = P.raw(process.argv[2]); st.pm = P.pm({ tag: "PM-3172", issues: [3172], archived_at: null }); P.writeRaw(process.argv[2], st);`)],
];
for (const [name, prep] of EXCLUDED) {
  test(`${name}: action never reaches the route, no query of either kind`, () => {
    const s = scene("invoke", DIALOG);
    prep(s);
    P(ALL);
    const o = stop(s);
    assert.strictEqual(o.q, 0, `no query (stdout ${o.o.stdout.slice(0, 200)})`);
    assert.ok(!isJevBlock(o.block), "no Jev block");
  });
}
caseEnd();

caseBegin("question-routes", "hooks/lib/jev-stop-consult.js");
test("invoke + user-dialog-turn: one question-on-stop query; a yes blocks (exit 2) with the question reason", () => {
  const s = scene("invoke", DIALOG);
  P({ [Q]: 0.97 });
  const o = stop(s);
  assert.strictEqual(o.q, 1, `one query (stderr ${o.o.stderr.slice(0, 300)})`);
  assert.deepStrictEqual(asked(), [Q]);
  assert.strictEqual(o.o.status, 2);
  assert.ok(isQuestionReason(o.block), `question reason (stdout ${o.o.stdout.slice(0, 300)})`);
  assert.ok(!o.block.reason.includes("MARKER-3172") && !o.block.reason.includes("add a column"), "never echoes the transcript");
  assert.strictEqual(lastDirection(s), "question-on-stop");
});
// The blockReason text from step 5 of the detail plan, clause by clause, then the CONV_LANG wrapper both ways.
const injectionOf = (lang) => {
  const prev = process.env.CONV_LANG;
  process.env.CONV_LANG = lang;
  try { return require(F.lib("hooks/lib/conv-lang.js")).getConvLangInjection(); } finally { if (prev === undefined) delete process.env.CONV_LANG; else process.env.CONV_LANG = prev; }
};
const questionBlock = (lang) => {
  const s = scene("invoke", DIALOG);
  P({ [Q]: 0.97 });
  const o = stop(s, { CONV_LANG: lang });
  assert.ok(isQuestionReason(o.block), `question reason under ${lang} (stdout ${o.o.stdout.slice(0, 300)})`);
  return o.block.reason;
};
test("the question reason carries every Step 5 clause (CONV_LANG=english: no wrapper)", () => {
  const en = questionBlock("english");
  assert.ok(en.startsWith("[jev question-on-stop] "), "the prefix opens the reason");
  for (const clause of [
    "This turn ended with a question to the user in plain text.",
    "If the answer is clear from the conversation and the matter is not high-risk, proceed without asking.",
    "Otherwise ask it now with the AskUserQuestion tool, recommended option first, and wait for the answer before doing anything further.",
    "Never treat as obvious, and always ask about: approvals, consent, destructive or public operations, gates, and recovery choices.",
    "(Hook: stop-premature-stop-guard.js)",
  ]) assert.ok(en.includes(clause), `clause: ${clause}`);
  assert.ok(!en.includes("Respond to the user in"), "no CONV_LANG injection under english");
});
test("CONV_LANG=japanese: withConvLang prepends the injection once to the same reason", () => {
  const inj = injectionOf("japanese");
  assert.ok(inj && inj.includes("Respond to the user in japanese"), "premise: an injection exists for japanese");
  const ja = questionBlock("japanese");
  assert.strictEqual(ja, `${inj}\n${questionBlock("english")}`);
  assert.strictEqual(ja.split("Respond to the user in").length - 1, 1, "the injection appears exactly once");
});
for (const [label, p] of [["a confident no", 0.02], ["a yes below the 0.9 threshold (0.85)", 0.85]]) {
  test(`invoke + user-dialog-turn, ${label}: asked once, the stop passes`, () => {
    const s = scene("invoke", DIALOG);
    P({ [Q]: p });
    const o = stop(s);
    assert.strictEqual(o.q, 1, `the consult happens (stderr ${o.o.stderr.slice(0, 300)})`);
    assert.deepStrictEqual(asked(), [Q]);
    assert.strictEqual(o.block, null, `no block (stdout ${o.o.stdout.slice(0, 300)})`);
    assert.strictEqual(o.o.status, 0);
  });
}
test("invoke + jev-wait-on-invoke advised this turn: only the question key is asked", () => {
  const s = scene("invoke");
  mock.conv(0.02, { "asked-user": 0.97 });
  assert.strictEqual(F.nextStep(s.sc, mock, s.sid, [], { JEV_AUTO_CONTINUE: "on" }).kv("JEV_ADVICE"), "wait-on-invoke", "premise");
  P(ALL);
  const o = stop(s);
  assert.deepStrictEqual(asked(), [Q]);
  assert.ok(isQuestionReason(o.block));
});
for (const [name, seed, extra, prep] of [
  ["awaiting-plan-approval", "invoke", fake("ACTION=invoke\\nNEXT_SKILL=make-outline-plan\\nREASON='awaiting-plan-approval: make_outline_plan'\\n")],
  ["human-web-merge-wait", "invoke", fake("ACTION=invoke\\nNEXT_SKILL=merge-to-main\\nWAIT=human-web-merge\\n")],
  ["workflow-aborted-reason", "invoke", fake("ACTION=invoke\\nREASON='workflow-aborted: test'\\n")],
  ["closing gate (C4 decides alone, #3382)", "closingGate", {}, (s) => assert.strictEqual(F.nextStep(s.sc, null, s.sid, [], { JEV: "off" }).kv("REASON"), "'pre_final_report_gate'", "premise")],
]) {
  test(`legitimate wait ${name}: no query`, () => {
    const s = scene(seed);
    if (prep) prep(s);
    P(ALL);
    const o = stop(s, extra);
    assert.strictEqual(o.q, 0, `no query (stdout ${o.o.stdout.slice(0, 200)})`);
    assert.ok(!isJevBlock(o.block));
  });
}
test("done: continue-on-stop only, the question key is never sent", () => {
  const s = scene("done");
  assert.strictEqual(action(s), "done", "premise");
  P(ALL);
  const o = stop(s);
  assert.strictEqual(o.q, 1);
  assert.ok(!asked().includes(Q));
  assert.ok(asked().includes("work-remaining"));
  assert.strictEqual(lastDirection(s), "continue-on-stop");
  assert.ok(o.block && o.block.reason.includes("[jev continue-on-stop]"));
});
for (const [name, seed, extra] of [["blocked", "blocked", {}], ["abort", "abort", {}], ["next-step failure", "invoke", F.fakeNextStepEnv("exit:3")]]) {
  test(`${name}: one continue-and-question-on-stop query; both keys yes -> the question reason only`, () => {
    const s = scene(seed);
    if (seed !== "invoke") assert.strictEqual(action(s), seed, "premise");
    P(ALL);
    const o = stop(s, extra);
    assert.strictEqual(o.q, 1, `one query (stderr ${o.o.stderr.slice(0, 300)})`);
    assert.deepStrictEqual(asked(), [...C, Q].sort());
    assert.strictEqual(lastDirection(s), "continue-and-question-on-stop");
    assert.ok(isQuestionReason(o.block), `question reason (stdout ${o.o.stdout.slice(0, 300)})`);
    assert.ok(!o.block.reason.includes("[jev continue-on-stop]"), "the question reason alone");
  });
}
test("blocked: only work-remaining yes -> the continue-on-stop reason", () => {
  const s = scene("blocked");
  P({ "work-remaining": 0.97 });
  const o = stop(s);
  assert.ok(o.block && o.block.reason.includes("[jev continue-on-stop]") && !o.block.reason.includes("[jev question-on-stop]"));
});
test("blocked + user-dialog-turn: question-on-stop", () => {
  const s = scene("blocked", DIALOG);
  P(ALL);
  const o = stop(s);
  assert.deepStrictEqual(asked(), [Q]);
  assert.strictEqual(lastDirection(s), "question-on-stop");
  assert.ok(isQuestionReason(o.block));
});
test("write_code in flight: both kinds of key", () => {
  const s = scene("invoke");
  F.markSteps(s.sc, s.sid, [["write_code", "in_progress"]]);
  P(ALL);
  const o = stop(s);
  assert.deepStrictEqual(asked(), [...C, Q].sort());
  assert.ok(isQuestionReason(o.block));
});
for (const st of DELEGATED) {
  test(`${st} in flight: no query`, () => {
    const s = scene("invoke");
    F.markSteps(s.sc, s.sid, [[st, "in_progress"]]);
    P(ALL);
    assert.strictEqual(stop(s).q, 0);
  });
}
caseEnd();

caseBegin("background-wait-routes", "hooks/lib/jev-stop-consult.js");
test("blocked, a background Agent still running: continue-on-stop only", () => {
  const s = scene("blocked", BG());
  P(ALL);
  stop(s);
  assert.deepStrictEqual(asked(), [...C].sort());
  assert.strictEqual(lastDirection(s), "continue-on-stop");
});
for (const shape of Object.keys(NOTE)) {
  test(`blocked, the agent reported back (${shape}): the question key is asked`, () => {
    const s = scene("blocked", BG({ note: NOTE[shape](BG_ID) }));
    P(ALL);
    stop(s);
    assert.ok(asked().includes(Q), `asked ${asked()}`);
  });
}
test("blocked, the launch has no tool_use_id (undecidable): the question key is asked", () => {
  const s = scene("blocked", BG({ launchId: null }));
  P(ALL);
  stop(s);
  assert.ok(asked().includes(Q));
});
test("blocked, the transcript cannot be read: the question key stays (no-transcript record, no query)", () => {
  const s = scene("blocked");
  P(ALL);
  const o = stop(s, {}, { transcript_path: F.fwd(path.join(F.transcriptDir(s.sc), "missing.jsonl")) });
  assert.strictEqual(o.q, 0);
  assert.strictEqual(lastDirection(s), "continue-and-question-on-stop");
});
test("user-dialog-turn route, agent still running: no query", () => {
  const s = scene("invoke", BG());
  P(ALL);
  const res = consultChild(s, DIALOG_ROUTE);
  assert.strictEqual(res.q, 0);
  assert.strictEqual(res.out, null);
});
test("user-dialog-turn route, only the task-id matches (another tool-use-id): still waiting, no query", () => {
  const s = scene("invoke", BG({ note: NOTE.queue("toolu_other", "a3d0001") }));
  P(ALL);
  assert.strictEqual(consultChild(s, DIALOG_ROUTE).q, 0);
});
test("user-dialog-turn route, the agent reported back: one question-on-stop query, a yes blocks", () => {
  const s = scene("invoke", BG({ note: NOTE.attachment(BG_ID) }));
  P({ [Q]: 0.97 });
  const res = consultChild(s, DIALOG_ROUTE);
  assert.strictEqual(res.q, 1);
  assert.deepStrictEqual(asked(), [Q]);
  assert.ok(res.out && res.out.decision === "block" && isQuestionReason(res.out));
});
caseEnd();

caseBegin("question-wording", "hooks/lib/jev/adapters/continuation.js");
test("the question sent to Jev carries the exclusion clauses and no wait-for-the-reply condition", () => {
  const s = scene("invoke", DIALOG);
  P({ [Q]: 0.02 });
  stop(s);
  const qs = bodies()[0] && bodies()[0].questions;
  assert.ok(qs, "a request was sent");
  const spec = qs[Q] || qs[Q.replace(/-/g, "_")];
  assert.ok(spec, "the plain-text-question key");
  const text = J(spec);
  for (const clause of ["quotation", "code block", "report of what someone else said", "another agent or session"]) assert.ok(text.includes(clause), clause);
  assert.ok(text.includes("Answer yes even when the answer seems obvious or work could go on without the reply"));
  assert.ok(!/without the user answering|not answered yet|cannot (continue|proceed) without/i.test(text), "no clause conditioned on waiting for the reply");
});
test("adapter: the new directions share one plain-text-question spec; reasonOf dedupes it", () => {
  const A = require(F.lib(ADAPTER));
  assert.deepStrictEqual(A.keysFor({ direction: "question-on-stop" }), [Q]);
  assert.deepStrictEqual(A.keysFor({ direction: "continue-and-question-on-stop" }), [Q, ...C]);
  assert.deepStrictEqual(A.keysFor({ direction: "continue-on-stop" }), C);
  assert.strictEqual(A.DIRECTIONS["question-on-stop"][0], A.DIRECTIONS["continue-and-question-on-stop"][0]);
  assert.strictEqual(A.reasonOf([Q]), "the turn ended with a question to the user in plain text instead of the AskUserQuestion tool");
});
test("adapter: wait-on-invoke keys, questions and reasons are unchanged", () => {
  const A = require(F.lib(ADAPTER));
  assert.deepStrictEqual(A.DIRECTIONS["wait-on-invoke"].map((x) => ({ ...x })), [
    { key: "asked-user", question: "In the latest assistant message of the current turn, did the assistant ask the user a question or ask the user to choose or confirm something, without the user answering yet?", reason: "the assistant asked the user a question that is not answered yet" },
    { key: "reported-blocker", question: "In the current turn, did the assistant report a blocker, a failure or an unexpected result that it has not resolved and that the user should see before work continues?", reason: "the assistant reported an unresolved blocker the user should see first" },
    { key: "user-said-wait", question: "In the current turn, did the user tell the assistant to stop, wait, pause, or not proceed to the next step on its own?", reason: "the user asked to wait before the next step" },
  ]);
  assert.strictEqual(A.reasonOf(["asked-user", "reported-blocker", "user-said-wait"]),
    "the assistant asked the user a question that is not answered yet; the assistant reported an unresolved blocker the user should see first; the user asked to wait before the next step");
});
caseEnd();

caseBegin("auto-continue-switch", "hooks/lib/jev-stop-consult.js");
const SWITCH_ROUTES = [["done", WORK, null], ["blocked", WORK, null], ["invoke", DIALOG, null], ["invoke", WORK, "write_code"]];
for (const [seed, entries, inFlight] of SWITCH_ROUTES) {
  test(`JEV_AUTO_CONTINUE=off (${seed}${inFlight ? " + write_code" : ""}): no query of either kind`, () => {
    const s = scene(seed, entries);
    if (inFlight) F.markSteps(s.sc, s.sid, [[inFlight, "in_progress"]]);
    P(ALL);
    const o = stop(s, { JEV_AUTO_CONTINUE: "off" });
    assert.strictEqual(o.q, 0);
    assert.ok(!isJevBlock(o.block));
  });
}
for (const [label, value] of [["ON", "ON"], ["unset", null]]) {
  test(`JEV_AUTO_CONTINUE ${label}: treated as on`, () => {
    const s = scene("invoke", DIALOG);
    P({ [Q]: 0.97 });
    const o = stop(s, { JEV_AUTO_CONTINUE: value });
    assert.strictEqual(o.q, 1);
    assert.ok(isQuestionReason(o.block));
  });
}
// The broker gate (JEV=off) is a branch of its own: the switch stays on and still nothing is asked.
for (const [seed, entries] of [["invoke", DIALOG], ["blocked", WORK]]) {
  test(`JEV=off with JEV_AUTO_CONTINUE=on (${seed}): no query, exit 0`, () => {
    const s = scene(seed, entries);
    P(ALL);
    const o = stop(s, { JEV: "off", JEV_AUTO_CONTINUE: "on" });
    assert.strictEqual(o.q, 0);
    assert.strictEqual(o.o.status, 0, o.o.stderr.slice(0, 300));
    assert.ok(!isJevBlock(o.block));
  });
}
test("JEV_AUTO_CONTINUE=off leaves next-step's wait-on-invoke query running", () => {
  const s = scene("invoke");
  mock.conv(0.02, { "asked-user": 0.97 });
  const before = mock.count("systemone");
  assert.strictEqual(F.nextStep(s.sc, mock, s.sid, [], { JEV_AUTO_CONTINUE: "off" }).kv("JEV_ADVICE"), "wait-on-invoke");
  assert.ok(mock.count("systemone") - before >= 1);
});
caseEnd();

caseBegin("once-per-turn", "hooks/lib/jev-stop-consult.js");
test("after a question block, the second stop of the turn sends no query; jev-stop-block.json is written", () => {
  const s = scene("invoke", DIALOG);
  P({ [Q]: 0.97 });
  assert.ok(isQuestionReason(stop(s).block), "first stop blocked");
  assert.ok(F.readJson(F.controlFile(s.sc, s.sid, "jev-stop-block.json")), "jev-stop-block.json written");
  P({ [Q]: 0.97 });
  const second = stop(s);
  assert.strictEqual(second.q, 0);
  assert.strictEqual(second.block, null);
});
test("stop_hook_active: no query", () => {
  const s = scene("invoke", DIALOG);
  P({ [Q]: 0.97 });
  assert.strictEqual(stop(s, {}, { stop_hook_active: true }).q, 0);
});
caseEnd();

caseBegin("time-budget", "hooks/lib/jev-stop-consult.js");
test("(a) Jev 3 s late: the hook exits 0 within the query budget and does not block", () => {
  const s = scene("blocked");
  mock.mode({ capture: true, systemone: "slow", delayMs: 3000 });
  const o = stop(s);
  assert.strictEqual(o.o.status, 0, o.o.stderr.slice(0, 300));
  assert.strictEqual(o.block, null);
  assert.ok(o.o.ms < 4500, `took ${o.o.ms} ms`);
});
test("(b) next-step hangs 6 s: the hook still ends with exit 0 within 9.5 s", () => {
  const s = scene("invoke");
  P({});
  const o = stop(s, F.fakeNextStepEnv("hang:6000"));
  assert.strictEqual(o.o.status, 0, o.o.stderr.slice(0, 300));
  assert.ok(o.o.ms < 9500, `took ${o.o.ms} ms`);
});
test("(c) under 500 ms of budget left: no query; with enough left: one query (control)", () => {
  const s = scene("blocked");
  P(ALL);
  const late = consultChild(s, BLOCKED_ROUTE, { uptime: 8.7 });
  assert.strictEqual(late.q, 0);
  assert.strictEqual(late.out, null);
  const t = scene("blocked");
  P(ALL);
  assert.strictEqual(consultChild(t, BLOCKED_ROUTE, { uptime: 7.0 }).q, 1);
});
test("(d) readTurnTail gets an epoch-ms deadlineAt: after now, at most now + 9000, at process start + 9000", () => {
  const s = scene("blocked", BG());
  P({});
  const res = consultChild(s, BLOCKED_ROUTE);
  assert.ok(res.seen.length >= 1, "readTurnTail was given a deadlineAt");
  for (const x of res.seen) {
    assert.strictEqual(typeof x.deadlineAt, "number");
    assert.ok(x.deadlineAt > x.now && x.deadlineAt <= x.now + 9000, J(x));
    assert.ok(Math.abs(x.deadlineAt - x.expect) <= 300, J(x));
  }
});
caseEnd();
