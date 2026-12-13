#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/next-step/reentry-hold.js
// Tags: TL1, next-step, reentry-limit, step-reentry, accept-sentinel, fail-open, pure-function, table-driven, scope:issue-specific, pwsh-not-required
// #3143 S8 / #3249: heldVerdict(state, step) answers {reason: "reentry-limit", hint} for a step held at
// the reentry limit and null otherwise, fail-open on a missing or unreadable state. #3262: the hint
// gives a sentinel in the accept reason form the reentry-approval handler parses; it carries no quote,
// since next-step wraps it in quotes. The CLI wiring is tests/hooks/feature-3143-reentry-hold.js's.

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

// #3262: the hint gives the accept reason form `step=<step> kind=reentry-approval over-limit <reason>`
// (the permissions.ask prompt on the standalone echo is the approval); the retired dialog CLI is gone.
caseBegin("hint-round-trips-to-handler", "bin/workflow/lib/next-step/reentry-hold.js");
test("the hint carries an accept-reason sentinel the handler's pattern and parseAcceptReason accept; no quotes, no dialog CLI", () => {
  const hint = H.approvalHint(STEP);
  assert.doesNotMatch(hint, /["'`]/, "no quote characters: next-step wraps the hint in quotes");
  assert.doesNotMatch(hint, /accept-approval-dialog|answer=<seq>|--latest/, `the retired dialog route is gone: ${hint}`);
  // The prefix up to the explanation placeholder; the test fills the explanation itself.
  const m = /<<WORKFLOW_REENTRY_APPROVED_[a-z_]+: step=[a-z_]+ kind=reentry-approval over-limit /.exec(hint);
  assert.ok(m, `the hint carries the sentinel with the accept reason form: ${hint}`);
  const cmd = `echo "${m[0]}the user approved one more pass>>"`;
  const { REENTRY_APPROVED_RE_DQ } = mod("hooks/lib/sentinel-patterns.js");
  const parsed = REENTRY_APPROVED_RE_DQ.exec(cmd);
  assert.ok(parsed, `the handler pattern matches ${cmd}`);
  assert.strictEqual(parsed[1], STEP, "the step round-trips");
  const r = mod("hooks/workflow-state/reentry/accept-gate.js").parseAcceptReason(parsed[2]);
  assert.ok(r, `parseAcceptReason reads ${parsed[2]}`);
  assert.deepStrictEqual([r.step, r.kind, r.overLimit], [STEP, "reentry-approval", true], "step, kind and over-limit round-trip");
});
caseEnd();
