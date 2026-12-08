#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/next-step/reentry-hold.js
// Tags: TL1, next-step, reentry-limit, step-reentry, accept-answer, fail-open, pure-function, table-driven, scope:issue-specific, pwsh-not-required
// #3143 S8 / #3249: heldVerdict(state, step) answers {reason: "reentry-limit", hint} for a step held at
// the reentry limit and null otherwise, fail-open on a missing or unreadable state. The hint names
// bin/accept-approval-dialog and an answer=<seq> sentinel the reentry-approval handler parses; it
// carries no quote, since next-step wraps it in quotes. The CLI wiring is tests/hooks/feature-3143-reentry-hold.js's.

const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const mod = (rel) => require(path.join(ROOT, rel));
const H = mod("bin/workflow/lib/next-step/reentry-hold.js");

const STEP = "run_tests";
let seq = 0;
const ev = (o) => Object.assign({ seq: ++seq, at: new Date(Date.UTC(2026, 0, 1) + seq * 60000).toISOString(),
  provenance: "declared", origin: "fixture-3249" }, o);
const re = (step, extra) => ev(Object.assign({ kind: "step_reentry", step, cause: "reset", trigger_id: `reset:${seq + 1}` }, extra || {}));
const held = (step) => [re(step), re(step), re(step)];
const state = (events) => ({ steps: {}, events });

caseBegin("held-step-answers-verdict", "bin/workflow/lib/next-step/reentry-hold.js");
test("a step at the limit answers {reason: reentry-limit, hint: approvalHint(step)}", () => {
  const v = H.heldVerdict(state(held(STEP)), STEP);
  assert.deepStrictEqual(v, { reason: "reentry-limit", hint: H.approvalHint(STEP) });
  assert.strictEqual(H.REASON, "reentry-limit");
});
caseEnd();

caseBegin("not-held-answers-null", "bin/workflow/lib/next-step/reentry-hold.js");
test("below the limit, another step's hold, a reset-gate or reentry_approval release: null", () => {
  const ROWS = [
    ["two reentries", [re(STEP), re(STEP)]],
    ["another step held", held("outline")],
    ["latest reentry approved by the reset gate", [re(STEP), re(STEP), re(STEP, { approved_by: "reset-gate", ask_seq: 1 })]],
    ["a reentry_approval after the latest reentry", [...held(STEP), ev({ kind: "reentry_approval", step: STEP, answer_seq: 1 })]],
  ];
  for (const [label, events] of ROWS) assert.strictEqual(H.heldVerdict(state(events), STEP), null, label);
  const stale = [ev({ kind: "reentry_approval", step: STEP, answer_seq: 1 }), ...held(STEP)];
  assert.notStrictEqual(H.heldVerdict(state(stale), STEP), null, "control: an approval before the latest reentry releases nothing");
});
caseEnd();

caseBegin("missing-or-malformed-input-fails-open", "bin/workflow/lib/next-step/reentry-hold.js");
test("no step, no state, no events array, junk entries, or a throwing read: null (fail-open)", () => {
  const events = held(STEP);
  const ROWS = [
    ["step null", state(events), null],
    ["step empty", state(events), ""],
    ["state null", null, STEP],
    ["state undefined", undefined, STEP],
    ["events missing", { steps: {} }, STEP],
    ["events an object", { steps: {}, events: { 0: events[0] } }, STEP],
    ["events a string", { steps: {}, events: "step_reentry" }, STEP],
    ["events with junk entries only", state([null, 0, "x", {}]), STEP],
  ];
  for (const [label, s, step] of ROWS) assert.strictEqual(H.heldVerdict(s, step), null, label);
  const boom = { get kind() { throw new Error("unreadable event"); } };
  assert.strictEqual(H.heldVerdict(state([...events, boom]), STEP), null, "a read that throws answers null, never throws");
});
caseEnd();

caseBegin("hint-round-trips-to-handler", "bin/workflow/lib/next-step/reentry-hold.js");
test("the hint names the dialog CLI and an answer=<seq> sentinel the handler's pattern and parser accept; no quotes", () => {
  const hint = H.approvalHint(STEP);
  assert.doesNotMatch(hint, /["'`]/, "no quote characters: next-step wraps the hint in quotes");
  assert.ok(hint.includes(`bin/accept-approval-dialog --session <sid> --step ${STEP} --accept reentry-approval`), hint);
  assert.match(hint, /AskUserQuestion/);
  assert.match(hint, /--latest/);
  const { ACCEPTS } = mod("hooks/lib/accept-answer-source.js");
  assert.ok(ACCEPTS.includes("reentry-approval"), "the accept kind the hint names is one the dialog knows");
  const m = /<<WORKFLOW_REENTRY_APPROVED_[a-z_]+: answer=<seq>>>/.exec(hint);
  assert.ok(m, `the hint carries the sentinel: ${hint}`);
  const cmd = `echo "${m[0].replace("<seq>", "42")}"`;
  const { REENTRY_APPROVED_RE_DQ } = mod("hooks/lib/sentinel-patterns.js");
  const parsed = REENTRY_APPROVED_RE_DQ.exec(cmd);
  assert.ok(parsed, `the handler pattern matches ${cmd}`);
  assert.strictEqual(parsed[1], STEP, "the step round-trips");
  assert.strictEqual(mod("hooks/workflow-state/reentry").parseAnswerRef(parsed[2]), 42, "the answer seq round-trips");
});
caseEnd();
