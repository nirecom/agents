#!/usr/bin/env node
"use strict";
// Tests: hooks/record-upstream-b-answer.js, hooks/lib/askuser-pending.js, hooks/pre-tool-use-askuser-jev.js, settings.json
// Tags: TL2, upstream-inconsistency, upstream-b, b-record, askuserquestion, pretooluse, posttooluse, fail-open, table-driven, scope:issue-specific, pwsh-not-required
// #3170 S4-1/3/4: the PreToolUse hook leaves an upstream-b-pending entry (its own file, apart from the
// finding-approval pending) for the payload-carrying upstream-inconsistency dialog; the PostToolUse hook,
// joined by tool_use_id, writes one upstream_b_choice event per question a human answered B, and nothing
// for Jev answers, pre-filled answers, other labels, id/count mismatches, grammar violations or errors.
// TL3 gap: the real claude -p PreToolUse -> answer -> PostToolUse sequence (S4-0 probe, main conversation).

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const savedAgentsState = process.env.AGENTS_STATE_DIR;
const D = require("./feature-3170-b-record/driver");
process.env.AGENTS_STATE_DIR = path.join(D.SCRATCH, "agents-state");
after(() => {
  if (savedAgentsState === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = savedAgentsState;
  D.cleanup();
  restore();
});

const ok = (r, label) => assert.strictEqual(r.status, 0, `${label}: exit 0 (${r.stderr})`);

caseBegin("b-answer-records-one-event", "hooks/record-upstream-b-answer.js");
test("a human B answer writes one upstream_b_choice with every field", () => {
  const sid = D.session("one");
  const src = D.source([["C1", "outline"]]);
  const r = D.ask(sid, "toolu_b_one", src, D.questions(["C1"]), { [D.qText("C1")]: "B: return upstream" });
  ok(r.pre, "pre");
  ok(r.post, "post");
  const recs = D.records(sid);
  assert.strictEqual(recs.length, 1, JSON.stringify(recs));
  const e = recs[0];
  assert.strictEqual(e.dialog_id, D.DIALOG);
  assert.strictEqual(e.format, "detail-plan");
  assert.deepStrictEqual(e.review_run, { cycle: 1, reentry: 0, round: 2 });
  assert.deepStrictEqual(e.concern, { kind: "reviewer", id: "C1" });
  assert.strictEqual(e.return_step, "outline");
  assert.strictEqual(e.tool_use_id, "toolu_b_one");
  assert.ok(typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)), `at is a timestamp: ${e.at}`);
  assert.ok(Number.isInteger(e.seq), "appended through the event stream (has a seq)");
});
caseEnd();

caseBegin("not-recorded-for-jev-or-prefilled", "hooks/record-upstream-b-answer.js");
test("route answered (Jev) and an input that already had answers record nothing", () => {
  const src = D.source([["C1", "outline"]]);
  const qs = D.questions(["C1"]);
  const ans = { [D.qText("C1")]: "B: return upstream" };
  const jev = D.session("jev");
  ok(D.pre(jev, "toolu_b_jev", src, qs), "pre");
  D.setPendingField(jev, "toolu_b_jev", "route", "answered");
  ok(D.post(jev, "toolu_b_jev", src, qs, ans), "post");
  assert.deepStrictEqual(D.records(jev), [], "route answered");
  const had = D.session("had");
  const r = D.ask(had, "toolu_b_had", src, qs, ans, { answers: ans });
  ok(r.post, "post");
  assert.deepStrictEqual(D.records(had), [], "input_had_answers");
});
caseEnd();

caseBegin("per-question-b-only", "hooks/record-upstream-b-answer.js");
test("two Bs give two records; A / C / D / free text give none; label rules (table-driven)", () => {
  const sid = D.session("two");
  const src = D.source([["C1", "outline"], ["C2", "clarify_intent"]]);
  D.ask(sid, "toolu_b_two", src, D.questions(["C1", "C2"]), { [D.qText("C1")]: "B: return upstream", [D.qText("C2")]: "B: return upstream" });
  const recs = D.records(sid);
  assert.strictEqual(recs.length, 2, JSON.stringify(recs));
  assert.deepStrictEqual(recs.map((e) => [e.concern.id, e.return_step]).sort(), [["C1", "outline"], ["C2", "clarify_intent"]]);
  const ROWS = [
    ["bare B", "B", true],
    ["B: prefix", "B: return upstream", true],
    ["B space prefix", "B return upstream", true],
    ["B in an array", ["B: return upstream"], true],
    ["Bx is not B", "Bx", false],
    ["B. is not B", "B. return", false],
    ["A", "A: revise here", false],
    ["C", "C: keep as is", false],
    ["D", "D: drop the concern", false],
    ["free text", "please look again at the outline", false],
    ["lower-case b", "b: return upstream", false],
  ];
  for (const [label, value, want] of ROWS) {
    const s = D.session("label");
    D.ask(s, `toolu_b_lbl_${label.replace(/\W/g, "_")}`, D.source([["C1", "outline"]]), D.questions(["C1"]), { [D.qText("C1")]: value });
    assert.strictEqual(D.records(s).length, want ? 1 : 0, `${label}: ${JSON.stringify(value)}`);
  }
  const mixed = D.session("mixed");
  D.ask(mixed, "toolu_b_mixed", src, D.questions(["C1", "C2"]), { [D.qText("C1")]: "A: revise here", [D.qText("C2")]: "B: return upstream" });
  assert.deepStrictEqual(D.records(mixed).map((e) => e.concern.id), ["C2"], "only the B question");
});
caseEnd();

caseBegin("mismatch-and-grammar-record-nothing", "hooks/record-upstream-b-answer.js");
test("id mismatch, question-count mismatch, grammar violation and no payload record nothing", () => {
  const B = "B: return upstream";
  const ROWS = [
    ["question id differs from q", D.source([["C1", "outline"]]), ["C9"], { [D.qText("C9")]: B }],
    ["fewer questions than q", D.source([["C1", "outline"], ["C2", "outline"]]), ["C1"], { [D.qText("C1")]: B }],
    ["more questions than q", D.source([["C1", "outline"]]), ["C1", "C2"], { [D.qText("C1")]: B, [D.qText("C2")]: B }],
    ["q order differs from the questions", D.source([["C2", "outline"], ["C1", "outline"]]), ["C1", "C2"], { [D.qText("C1")]: B, [D.qText("C2")]: B }],
    ["grammar violation (step)", D.source([["C1", "research"]]), ["C1"], { [D.qText("C1")]: B }],
    ["grammar violation (v2)", D.source([["C1", "outline"]]).replace("~v1;", "~v2;"), ["C1"], { [D.qText("C1")]: B }],
    ["no payload", D.DIALOG, ["C1"], { [D.qText("C1")]: B }],
  ];
  for (const [label, src, ids, answers] of ROWS) {
    const sid = D.session("mis");
    const r = D.ask(sid, `toolu_b_mis_${label.replace(/\W/g, "_")}`, src, D.questions(ids), answers);
    ok(r.post, label);
    assert.deepStrictEqual(D.records(sid), [], label);
  }
  const noPending = D.session("nopend");
  ok(D.post(noPending, "toolu_b_nopend", D.source([["C1", "outline"]]), D.questions(["C1"]), { [D.qText("C1")]: B }), "no pending");
  assert.deepStrictEqual(D.records(noPending), [], "no pending entry (no PreToolUse) records nothing");
});
caseEnd();

caseBegin("fail-open-leaves-no-record", "hooks/record-upstream-b-answer.js");
test("a hook error passes the tool (exit 0) and leaves no record", () => {
  const src = D.source([["C1", "outline"]]);
  const qs = D.questions(["C1"]);
  const ans = { [D.qText("C1")]: "B: return upstream" };
  const corrupt = D.session("corrupt");
  ok(D.pre(corrupt, "toolu_b_corrupt", src, qs), "pre");
  fs.writeFileSync(D.F.statePath(corrupt), "{ not json", "utf8");
  ok(D.post(corrupt, "toolu_b_corrupt", src, qs, ans), "post on a corrupt state");
  assert.strictEqual(fs.readFileSync(D.F.statePath(corrupt), "utf8"), "{ not json", "the corrupt state is left as is");
  const badPending = D.session("badpend");
  ok(D.pre(badPending, "toolu_b_badpend", src, qs), "pre");
  fs.writeFileSync(D.pendingFile(badPending), "{ not json", "utf8");
  ok(D.post(badPending, "toolu_b_badpend", src, qs, ans), "post on a corrupt pending file");
  assert.deepStrictEqual(D.records(badPending), []);
  const missing = "f3170b-missing-state";
  ok(D.pre(missing, "toolu_b_missing", src, qs), "pre");
  ok(D.post(missing, "toolu_b_missing", src, qs, ans), "post with no state file");
  assert.strictEqual(fs.existsSync(D.F.statePath(missing)), false, "no state file is created");
});
caseEnd();

caseBegin("pending-files-are-separate", "hooks/lib/askuser-pending.js");
test("the upstream-b pending and the finding-approval pending live in separate files and never take each other's entry", () => {
  const sid = D.session("sep");
  const src = D.source([["C1", "outline"]]);
  const qs = D.questions(["C1"]);
  const faQs = [{ question: "Which findings should be filed?", header: "Findings", multiSelect: true,
    options: [{ label: "A [k:11112222]", description: "a" }, { label: "B [k:33334444]", description: "b" }] }];
  ok(D.pre(sid, "toolu_sep_up", src, qs), "pre upstream");
  ok(D.pre(sid, "toolu_sep_fa", "issue-create.confirm-gate", faQs), "pre approval");
  assert.ok(D.mentions(D.pendingFile(sid), "toolu_sep_up"), "upstream pending written to <sid>.upstream-b-pending");
  assert.ok(!D.mentions(D.pendingFile(sid), "toolu_sep_fa"), "the approval dialog is not in the upstream pending");
  assert.ok(D.mentions(D.faFile(sid), "toolu_sep_fa"), "approval pending still written");
  assert.ok(!D.mentions(D.faFile(sid), "toolu_sep_up"), "the upstream dialog is not in the approval pending");
  ok(D.postFa(sid, "toolu_sep_up", src, qs, { [D.qText("C1")]: "B: return upstream" }), "approval post on the upstream id");
  ok(D.post(sid, "toolu_sep_fa", "issue-create.confirm-gate", faQs, { [faQs[0].question]: "B [k:33334444]" }), "upstream post on the approval id");
  assert.deepStrictEqual(D.records(sid), [], "the approval answer is no B record");
  assert.ok(D.mentions(D.faFile(sid), "toolu_sep_fa"), "the upstream post did not take the approval pending");
  ok(D.post(sid, "toolu_sep_up", src, qs, { [D.qText("C1")]: "B: return upstream" }), "upstream post");
  assert.strictEqual(D.records(sid).length, 1, "the upstream pending survived the approval post");
});
caseEnd();

caseBegin("posttooluse-hook-registered", "settings.json");
test("record-upstream-b-answer.js is wired to PostToolUse(AskUserQuestion) in the real settings.json", () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(D.F.ROOT, "settings.json"), "utf8")).hooks || {};
  const registered = (event, script) => (hooks[event] || []).some((g) => g.matcher === "AskUserQuestion"
    && (g.hooks || []).some((h) => typeof h.command === "string" && h.command.includes(`hooks/${script}`)));
  assert.ok(registered("PostToolUse", "record-upstream-b-answer.js"), "PostToolUse(AskUserQuestion) runs record-upstream-b-answer.js");
  assert.ok(registered("PreToolUse", "pre-tool-use-askuser-jev.js"), "PreToolUse(AskUserQuestion) still runs the pending writer");
});
caseEnd();
