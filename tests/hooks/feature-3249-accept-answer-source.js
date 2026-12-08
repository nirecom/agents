#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/accept-answer-source.js
// Tags: TL2, accept-answer, reentry, dialog-source, payload-grammar, askuserquestion, table-driven, parser, scope:issue-specific, pwsh-not-required
// #3249 S2-1: the metadata.source payload of the accept dialog
// (workflow.accept-approval~v1;s=<step>;a=<accept>;o=<0|1>) round-trips through encode/decode for
// every accept kind and both o values; a value outside the grammar decodes to null (never in part).
// questionFor builds the one canonical question and its Approve:/Reject: labels; o=1 spells out the
// over-limit, once-per-step nature, and no text carries `>` (the reentry_approval reason rule).
// TL3 gap: whether claude -p delivers metadata.source byte-for-byte to the PreToolUse hook (main conversation probe).

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3249s-"));
after(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  restore();
});

const F = require("./feature-2852-reset-allowance/fixture");
const SRC_MOD = "hooks/lib/accept-answer-source.js";
const src = (name) => F.need(SRC_MOD, name);
const DIALOG = "workflow.accept-approval";
const ACCEPTS = ["review-tests-warnings", "run-tests-baseline-unobserved", "run-tests-unrunnable", "reentry-approval"];
// pick(o) — the decoded fields this test pins (an implementation may carry more).
const pick = (o) => o && { step: o.step, accept: o.accept, over_limit: o.over_limit };
const labelsOf = (q) => (q && Array.isArray(q.options) ? q.options.map((x) => x && x.label) : []);

caseBegin("encode-decode-round-trip", "hooks/lib/accept-answer-source.js");
test("encode prints the fixed-order v1 string and decode reads it back for every accept kind and o value", () => {
  const encode = src("encode");
  const decode = src("decode");
  const m = F.need(SRC_MOD);
  assert.strictEqual(m.DIALOG_ID, DIALOG, "DIALOG_ID names the accept dialog");
  assert.deepStrictEqual(m.ACCEPTS.slice().sort(), ACCEPTS.slice().sort(), "the four accept kinds");
  const STEP_OF = { "review-tests-warnings": "review_tests", "run-tests-baseline-unobserved": "run_tests",
    "run-tests-unrunnable": "run_tests", "reentry-approval": "outline" };
  for (const accept of ACCEPTS) {
    for (const o of [0, 1]) {
      const obj = { step: STEP_OF[accept], accept, over_limit: o === 1 };
      const want = `${DIALOG}~v1;s=${obj.step};a=${accept};o=${o}`;
      assert.strictEqual(encode(obj), want, `encode ${accept} o=${o}`);
      assert.deepStrictEqual(pick(decode(want)), obj, `decode ${accept} o=${o}`);
      assert.deepStrictEqual(pick(decode(encode(obj))), obj, `round trip ${accept} o=${o}`);
    }
  }
  for (const step of F.STEPS) {
    const obj = { step, accept: "reentry-approval", over_limit: true };
    assert.deepStrictEqual(pick(decode(encode(obj))), obj, `every VALID_STEPS member round-trips: ${step}`);
  }
});
caseEnd();

caseBegin("decode-rejects-grammar-violations", "hooks/lib/accept-answer-source.js");
test("every value outside the v1 grammar decodes to null (table-driven)", () => {
  const decode = src("decode");
  const body = (o) => {
    const f = Object.assign({ v: "v1", s: "review_tests", a: "review-tests-warnings", o: "0" }, o);
    return `${DIALOG}~${f.v};s=${f.s};a=${f.a};o=${f.o}`;
  };
  assert.ok(decode(body({})) !== null, "control: the valid value decodes");
  const ROWS = [
    ["step outside VALID_STEPS", body({ s: "write_code_x" })],
    ["step in another case", body({ s: "Review_Tests" })],
    ["step empty", body({ s: "" })],
    ["accept outside the four kinds", body({ a: "accept-gap" })],
    ["accept exit6 (out of scope)", body({ a: "exit6-residual" })],
    ["accept empty", body({ a: "" })],
    ["o = 2", body({ o: "2" })],
    ["o = true", body({ o: "true" })],
    ["o = -1", body({ o: "-1" })],
    ["o empty", body({ o: "" })],
    ["o with a leading zero", body({ o: "01" })],
    ["an extra field", `${body({})};x=1`],
    ["a missing field (no o=)", `${DIALOG}~v1;s=review_tests;a=review-tests-warnings`],
    ["fields out of order", `${DIALOG}~v1;a=review-tests-warnings;s=review_tests;o=0`],
    ["version v2", body({ v: "v2" })],
    ["no version", `${DIALOG}~s=review_tests;a=review-tests-warnings;o=0`],
    ["no ~ (bare dialog id)", DIALOG],
    ["another dialog id", "codex-review-loop.upstream-inconsistency~v1;s=review_tests;a=review-tests-warnings;o=0"],
    ["a > smuggled into the step", body({ s: "review_tests>outline" })],
    ["empty string", ""],
  ];
  for (const [label, value] of ROWS) assert.strictEqual(decode(value), null, `${label}: ${value}`);
  for (const v of [null, undefined, 42, {}, ["x"]]) assert.strictEqual(decode(v), null, `non-string ${JSON.stringify(v)}`);
});
test("encode refuses an object outside the grammar (null, never a partial string)", () => {
  const encode = src("encode");
  const base = { step: "review_tests", accept: "review-tests-warnings", over_limit: false };
  const ROWS = [
    ["step", { step: "nope" }],
    ["accept", { accept: "accept-gap" }],
    ["over_limit not boolean", { over_limit: 1 }],
    ["step missing", { step: undefined }],
  ];
  for (const [label, over] of ROWS) assert.strictEqual(encode(Object.assign({}, base, over)), null, label);
});
caseEnd();

caseBegin("question-for-labels-and-over-limit-text", "hooks/lib/accept-answer-source.js");
test("questionFor: one question with Approve:/Reject: labels; o=1 states over-limit once per step; no `>`", () => {
  const questionFor = src("questionFor");
  for (const accept of ACCEPTS) {
    const under = questionFor({ step: "run_tests", accept, over_limit: false });
    const over = questionFor({ step: "run_tests", accept, over_limit: true });
    for (const [label, q] of [["o=0", under], ["o=1", over]]) {
      assert.ok(q && typeof q.question === "string" && q.question.length > 0, `${accept} ${label}: question text`);
      assert.ok(q.question.includes("run_tests"), `${accept} ${label}: names the step: ${q.question}`);
      const labels = labelsOf(q);
      assert.strictEqual(labels.length, 2, `${accept} ${label}: two options`);
      assert.ok(labels[0].startsWith("Approve: "), `${accept} ${label}: first label Approve: ${labels[0]}`);
      assert.ok(labels[1].startsWith("Reject: "), `${accept} ${label}: second label Reject: ${labels[1]}`);
      const all = [q.question, ...labels, ...q.options.map((x) => x.description || "")].join("\n");
      assert.ok(!all.includes(">"), `${accept} ${label}: no > anywhere: ${all}`);
    }
    assert.notStrictEqual(over.question, under.question, `${accept}: o=1 asks a different question`);
    assert.match(over.question, /limit/i, `${accept}: o=1 names the reentry limit: ${over.question}`);
    assert.match(over.question, /once|one time/i, `${accept}: o=1 says once per step: ${over.question}`);
    assert.doesNotMatch(under.question, /limit/i, `${accept}: o=0 does not claim an over-limit approval: ${under.question}`);
  }
  assert.strictEqual(questionFor(null), null, "no decoded payload, no question");
});
caseEnd();
