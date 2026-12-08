#!/usr/bin/env node
"use strict";
// Tests: hooks/record-accept-answer.js, hooks/pre-tool-use-askuser-jev.js, hooks/lib/askuser-pending.js, hooks/workflow-state/accept-answer/record.js, hooks/workflow-state/state-io/events.js, settings.json
// Tags: TL2, accept-answer, reentry, askuserquestion, pretooluse, posttooluse, fail-open, table-driven, settings-pin, scope:issue-specific, pwsh-not-required
// #3249 S2-2..4: the PreToolUse hook leaves an accept-answer pending entry only for the accept dialog;
// the PostToolUse hook, joined by tool_use_id, writes one accept_answer for a human Approve of exactly
// one question equal to questionFor's text, and nothing for a Jev answer, pre-filled answers, Reject,
// a changed question, two questions, another dialog or an empty state. events.js accepts the two new
// kinds and refuses an accept_answer_used without its fields; settings.json registers the hook, and
// its sentinel ask rules still match the `answer=<seq>` form.
// TL3 gap: the real claude -p PreToolUse -> human answer -> PostToolUse sequence (main conversation probe).

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3249r-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
const savedAgentsState = process.env.AGENTS_STATE_DIR;
process.env.AGENTS_STATE_DIR = path.join(SCRATCH, "agents-state");
after(() => {
  if (savedAgentsState === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = savedAgentsState;
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  restore();
});

const F = require("./feature-2852-reset-allowance/fixture");
const PRE = path.join(F.ROOT, "hooks", "pre-tool-use-askuser-jev.js");
const POST = path.join(F.ROOT, "hooks", "record-accept-answer.js");
const DIALOG = "workflow.accept-approval";
// source(step, accept, o) — the payload written by hand so this test does not depend on encode().
const source = (step, accept, o) => `${DIALOG}~v1;s=${step};a=${accept};o=${o}`;
const SRC = source("review_tests", "review-tests-warnings", 0);
// questions(decoded) — the canonical AskUserQuestion questions built from questionFor.
function questions(decoded) {
  const q = F.need("hooks/lib/accept-answer-source.js", "questionFor")(decoded);
  return [{ question: q.question, header: "Accept", multiSelect: false, options: q.options }];
}
const DECODED = { step: "review_tests", accept: "review-tests-warnings", over_limit: false };
const approveOf = (qs) => qs[0].options.map((o) => o.label).find((l) => l.startsWith("Approve: "));
const rejectOf = (qs) => qs[0].options.map((o) => o.label).find((l) => l.startsWith("Reject: "));

let n = 0;
function session(tag) {
  const sid = `f3249r-${tag}-${++n}`;
  F.seed(sid, F.completeRange("workflow_init", "review_tests"));
  return sid;
}
function hook(file, payload) {
  const env = Object.assign({}, process.env, { JEV: "off", CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [file], { input: JSON.stringify(payload), env, cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
const pre = (sid, id, src, qs, extra) => hook(PRE, { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: sid,
  tool_use_id: id, cwd: SCRATCH, tool_input: Object.assign({ questions: qs, metadata: { source: src } }, extra || {}) });
const post = (sid, id, src, qs, answers) => hook(POST, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion",
  session_id: sid, tool_use_id: id, cwd: SCRATCH, tool_input: { questions: qs, metadata: { source: src } },
  tool_response: { questions: qs, answers } });
const ask = (sid, id, src, qs, answers, extra) => ({ pre: pre(sid, id, src, qs, extra), post: post(sid, id, src, qs, answers) });
const records = (sid) => F.raw(sid).events.filter((e) => e.kind === "accept_answer");
const ok = (r, label) => assert.strictEqual(r.status, 0, `${label}: exit 0 (${r.stderr})`);
// pendingFile(sid) — the accept-answer pending store, named by its kind (#3170 pendingStore).
const pendingFile = (sid) => {
  const kind = F.need("hooks/lib/askuser-pending.js").ACCEPT_ANSWER_PENDING_KIND;
  assert.ok(typeof kind === "string" && kind.length > 0, "askuser-pending exports ACCEPT_ANSWER_PENDING_KIND");
  return path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.${kind}`);
};
const mentions = (file, id) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(id);
function setPendingField(sid, id, key, value) {
  const file = pendingFile(sid);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  let hit = 0;
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (v.tool_use_id === id) { v[key] = value; hit += 1; }
      Object.values(v).forEach(walk);
    }
  };
  walk(doc);
  assert.strictEqual(hit, 1, `pending entry ${id} in ${file}`);
  fs.writeFileSync(file, JSON.stringify(doc));
}

caseBegin("approve-records-one-accept-answer", "hooks/record-accept-answer.js");
test("a human Approve writes one accept_answer with every field; o=1 records over_limit true", () => {
  const sid = session("one");
  const qs = questions(DECODED);
  const r = ask(sid, "toolu_acc_one", SRC, qs, { [qs[0].question]: approveOf(qs) });
  ok(r.pre, "pre");
  ok(r.post, "post");
  assert.strictEqual(r.post.stdout.trim(), "{}", "the hook prints an empty decision");
  const recs = records(sid);
  assert.strictEqual(recs.length, 1, JSON.stringify(recs));
  const e = recs[0];
  assert.strictEqual(e.dialog_id, DIALOG);
  assert.strictEqual(e.step, "review_tests");
  assert.strictEqual(e.accept, "review-tests-warnings");
  assert.strictEqual(e.over_limit, false);
  assert.strictEqual(e.question, qs[0].question);
  assert.strictEqual(e.tool_use_id, "toolu_acc_one");
  assert.strictEqual(e.provenance, "observed");
  assert.strictEqual(e.origin, "record-accept-answer");
  assert.ok(Number.isInteger(e.seq), "appended through the event stream (has a seq)");
  assert.ok(!mentions(pendingFile(sid), "toolu_acc_one"), "the pending entry is taken");
  const held = session("held");
  const over = { step: "run_tests", accept: "run-tests-unrunnable", over_limit: true };
  const hq = questions(over);
  ask(held, "toolu_acc_over", source("run_tests", "run-tests-unrunnable", 1), hq, { [hq[0].question]: approveOf(hq) });
  const hr = records(held);
  assert.strictEqual(hr.length, 1, JSON.stringify(hr));
  assert.strictEqual(hr[0].over_limit, true, "o=1 records an over-limit answer");
});
caseEnd();

caseBegin("not-recorded-cases", "hooks/record-accept-answer.js");
test("Jev, pre-filled answers, Reject, a changed question, two questions, another dialog, an empty state record nothing (table-driven)", () => {
  const qs = questions(DECODED);
  const approve = { [qs[0].question]: approveOf(qs) };
  const jev = session("jev");
  ok(pre(jev, "toolu_acc_jev", SRC, qs), "pre");
  setPendingField(jev, "toolu_acc_jev", "route", "answered");
  ok(post(jev, "toolu_acc_jev", SRC, qs, approve), "post");
  assert.deepStrictEqual(records(jev), [], "route answered (Jev)");
  const changed = [Object.assign({}, qs[0], { question: `${qs[0].question} (edited)` })];
  const two = [qs[0], Object.assign({}, qs[0], { question: "Another question?", header: "Other" })];
  const ROWS = [
    ["input had answers", SRC, qs, approve, { answers: approve }],
    ["Reject", SRC, qs, { [qs[0].question]: rejectOf(qs) }],
    ["free text", SRC, qs, { [qs[0].question]: "yes go ahead" }],
    ["question text differs from questionFor", SRC, changed, { [changed[0].question]: approveOf(qs) }],
    ["two questions", SRC, two, { [two[0].question]: approveOf(qs), [two[1].question]: approveOf(qs) }],
    ["another dialog id", `codex-review-loop.upstream-inconsistency~v1;s=review_tests;a=review-tests-warnings;o=0`, qs, approve],
    ["payload outside the grammar", `${DIALOG}~v1;s=review_tests;a=accept-gap;o=0`, qs, approve],
  ];
  for (const [label, src, q, answers, extra] of ROWS) {
    const sid = session(label.replace(/[^a-z]/gi, "-"));
    const r = ask(sid, `toolu_acc_${n}`, src, q, answers, extra);
    ok(r.pre, `${label} pre`);
    ok(r.post, `${label} post`);
    assert.deepStrictEqual(records(sid), [], label);
  }
  const empty = `f3249r-empty-${++n}`;
  const r = ask(empty, "toolu_acc_empty", SRC, qs, approve);
  ok(r.post, "empty post");
  assert.ok(!fs.existsSync(F.statePath(empty)), "an absent state is not created");
});
caseEnd();

caseBegin("pretooluse-pending-only-for-accept-dialog", "hooks/pre-tool-use-askuser-jev.js");
test("the PreToolUse hook leaves an accept-answer pending entry for the accept dialog only", () => {
  const qs = questions(DECODED);
  const own = session("pend-own");
  ok(pre(own, "toolu_pend_own", SRC, qs), "pre own");
  assert.ok(mentions(pendingFile(own), "toolu_pend_own"), "the accept dialog leaves a pending entry");
  const foreign = session("pend-foreign");
  ok(pre(foreign, "toolu_pend_foreign", "issue-create.confirm-gate", qs), "pre foreign");
  assert.ok(!mentions(pendingFile(foreign), "toolu_pend_foreign"), "another dialog leaves none");
  const none = session("pend-none");
  ok(pre(none, "toolu_pend_none", undefined, qs), "pre no source");
  assert.ok(!mentions(pendingFile(none), "toolu_pend_none"), "no metadata.source leaves none");
});
caseEnd();

caseBegin("events-schema-accept-kinds", "hooks/workflow-state/state-io/events.js");
test("events.js registers accept_answer / accept_answer_used and refuses a used event without its fields", () => {
  const ev = F.mod("hooks/workflow-state/state-io/events.js");
  assert.ok(ev.EVENT_KINDS.includes("accept_answer"), "accept_answer is a kind");
  assert.ok(ev.EVENT_KINDS.includes("accept_answer_used"), "accept_answer_used is a kind");
  const used = { kind: "accept_answer_used", answer_seq: 4, step: "review_tests", accept: "review-tests-warnings",
    over_limit: false, provenance: "declared", origin: "workflow-mark-review-tests" };
  assert.doesNotThrow(() => ev.validateEvent(used), "control: a whole used event passes");
  for (const field of ["answer_seq", "step", "accept", "over_limit"]) {
    const broken = Object.assign({}, used);
    delete broken[field];
    assert.throws(() => ev.validateEvent(broken), ev.InvalidEventError, `missing ${field} is refused`);
  }
  const answer = { kind: "accept_answer", dialog_id: DIALOG, step: "review_tests", accept: "review-tests-warnings", over_limit: false,
    question: "Approve?", tool_use_id: "toolu_x", provenance: "observed", origin: "record-accept-answer" };
  assert.doesNotThrow(() => ev.validateEvent(answer), "control: a whole accept_answer passes");
  const rec = F.need("hooks/workflow-state/accept-answer/record.js", "eventError");
  assert.strictEqual(rec(answer), null, "eventError: a whole accept_answer has no error");
  assert.ok(rec(Object.assign({}, used, { answer_seq: "4" })), "eventError: a non-integer answer_seq is an error");
});
caseEnd();

caseBegin("settings-registers-record-hook", "settings.json");
test("settings.json registers record-accept-answer.js on PostToolUse(AskUserQuestion)", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  const groups = (settings.hooks && settings.hooks.PostToolUse) || [];
  assert.ok(groups.some((g) => g.matcher === "AskUserQuestion" && (g.hooks || []).some((h) => String(h.command).includes("hooks/record-accept-answer.js"))),
    "PostToolUse(AskUserQuestion) runs hooks/record-accept-answer.js");
});
caseEnd();

caseBegin("sentinel-rules-match-answer-form", "settings.json");
test("the accept sentinel ask rules and sentinel regexes still match the answer=<seq> form", () => {
  const settings = JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
  // A permission rule Bash(<glob>) matches a command when the glob, `*` as any run, covers it whole.
  const globRe = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  const rules = [...(settings.permissions.ask || []), ...(settings.permissions.allow || [])]
    .map((r) => /^Bash\((.*)\)$/.exec(r)).filter(Boolean).map((m) => m[1]);
  const CMDS = [
    ["WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED", 'echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED: answer=12>>"'],
    ["WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED", 'echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: answer=12>>"'],
    ["WORKFLOW_REENTRY_APPROVED", 'echo "<<WORKFLOW_REENTRY_APPROVED_run_tests: answer=12>>"'],
  ];
  for (const [name, cmd] of CMDS) {
    const own = rules.filter((g) => g.includes(name));
    assert.ok(own.length > 0, `${name}: a rule exists`);
    assert.ok(own.some((g) => globRe(g).test(cmd)), `${name}: a rule matches ${cmd}`);
  }
  const sp = F.mod("hooks/lib/sentinel-patterns.js");
  const RE = [
    [sp.REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ, 'echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: answer=12>>"', "answer=12"],
    [sp.RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ, CMDS[1][1], "answer=12"],
    [sp.RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ, CMDS[0][1], "answer=12"],
  ];
  for (const [re, cmd, want] of RE) assert.strictEqual((re.exec(cmd) || [])[1], want, `sentinel regex keeps ${cmd}`);
  assert.deepStrictEqual((sp.REENTRY_APPROVED_RE_DQ.exec(CMDS[2][1]) || []).slice(1), ["run_tests", "answer=12"]);
});
caseEnd();

// answerFor(options) — answerEventFor on the canonical question carrying the given options, answered Approve.
function answerFor(options) {
  const canon = questions(DECODED)[0];
  const q = Object.assign({}, canon, { options });
  if (options === undefined) delete q.options;
  return F.need("hooks/workflow-state/accept-answer/record.js", "answerEventFor")({
    payload: SRC, questions: [q], answers: { [canon.question]: canon.options[0].label }, toolUseId: "toolu_opts" });
}

caseBegin("answer-event-requires-canonical-options", "hooks/workflow-state/accept-answer/record.js");
test("answerEventFor records only when the options equal questionFor's labels and descriptions (table-driven)", () => {
  const canon = questions(DECODED)[0].options;
  const ok = answerFor(canon.map((o) => Object.assign({}, o)));
  assert.ok(ok && ok.kind === "accept_answer", `control: the canonical options record: ${JSON.stringify(ok)}`);
  assert.strictEqual(ok.tool_use_id, "toolu_opts");
  const [approve, reject] = canon;
  const ROWS = [
    ["options missing", undefined],
    ["options not an array", "Approve"],
    ["options empty", []],
    ["Approve description altered", [Object.assign({}, approve, { description: "Anything goes." }), reject]],
    ["Approve description missing", [{ label: approve.label }, reject]],
    ["Reject description altered", [approve, Object.assign({}, reject, { description: "Settle anyway." })]],
    ["extra third option", [approve, reject, { label: "Other", description: "Something else." }]],
    ["options reordered", [reject, approve]],
    ["Reject label changed", [approve, Object.assign({}, reject, { label: "Approve: everything" })]],
    ["Approve only", [approve]],
  ];
  for (const [label, options] of ROWS) assert.strictEqual(answerFor(options), null, label);
});
caseEnd();
