#!/usr/bin/env node
"use strict";
// Tests: bin/accept-approval-dialog
// Tags: TL2, accept-answer, reentry, cli, askuserquestion, subprocess, table-driven, scope:issue-specific, pwsh-not-required
// #3249 S2-5: bin/accept-approval-dialog --session --step --accept prints DIALOG_SOURCE=<payload> and the
// canonical question with its Approve:/Reject: labels; o=1 exactly when the step is reentry-held.
// --latest prints the seq of the newest matching accept_answer, so the model never reads the state.
// Invalid arguments exit non-zero.
// TL3 gap: a model reading this output and issuing the AskUserQuestion it describes (main conversation).

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3249d-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  restore();
});

const F = require("../hooks/feature-2852-reset-allowance/fixture");
const A = require("../lib/accept-answer-fixture");
const CLI = path.join(F.ROOT, "bin", "accept-approval-dialog");
const RE = (step) => ({ kind: "step_reentry", step, cause: "reset", trigger_id: "reset:f3249d", provenance: "declared", origin: "fixture-3249" });

function run(args) {
  assert.ok(fs.existsSync(CLI), "bin/accept-approval-dialog exists");
  const env = Object.assign({}, process.env, { CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: SCRATCH, env, encoding: "utf8", timeout: 30000 });
  return { status: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
}
const sourceOf = (out) => ((/^DIALOG_SOURCE=(.*)$/m.exec(out) || [])[1] || "").trim();
let n = 0;
function session(tag, extra) {
  const sid = `f3249d-${tag}-${++n}`;
  F.seed(sid, [...F.completeRange("workflow_init", "run_tests"), ...(extra || [])]);
  return sid;
}

caseBegin("prints-source-and-question", "bin/accept-approval-dialog");
test("prints DIALOG_SOURCE with o=0 for a free step, and the canonical question with Approve:/Reject: labels", () => {
  const sid = session("free");
  const r = run(["--session", sid, "--step", "run_tests", "--accept", "run-tests-unrunnable"]);
  assert.strictEqual(r.status, 0, r.err);
  assert.strictEqual(sourceOf(r.out), "workflow.accept-approval~v1;s=run_tests;a=run-tests-unrunnable;o=0", r.out);
  const q = F.need("hooks/lib/accept-answer-source.js", "questionFor")({ step: "run_tests", accept: "run-tests-unrunnable", over_limit: false });
  assert.ok(r.out.includes(q.question), `prints the question text: ${r.out}`);
  for (const o of q.options) assert.ok(r.out.includes(o.label), `prints the label ${o.label}`);
});
caseEnd();

caseBegin("held-step-prints-o1", "bin/accept-approval-dialog");
test("a reentry-held step gets o=1 and the over-limit question", () => {
  const sid = session("held", [RE("run_tests"), RE("run_tests"), RE("run_tests")]);
  const r = run(["--session", sid, "--step", "run_tests", "--accept", "run-tests-baseline-unobserved"]);
  assert.strictEqual(r.status, 0, r.err);
  assert.strictEqual(sourceOf(r.out), "workflow.accept-approval~v1;s=run_tests;a=run-tests-baseline-unobserved;o=1", r.out);
  const q = F.need("hooks/lib/accept-answer-source.js", "questionFor")({ step: "run_tests", accept: "run-tests-baseline-unobserved", over_limit: true });
  assert.ok(r.out.includes(q.question), `prints the over-limit question: ${r.out}`);
  const other = run(["--session", sid, "--step", "review_tests", "--accept", "review-tests-warnings"]);
  assert.strictEqual(sourceOf(other.out), "workflow.accept-approval~v1;s=review_tests;a=review-tests-warnings;o=0", "another step stays o=0");
});
caseEnd();

caseBegin("latest-prints-newest-matching-seq", "bin/accept-approval-dialog");
test("--latest prints the seq of the newest accept_answer of that step and accept; none exits non-zero", () => {
  const sid = session("latest");
  const s1 = A.seedAnswer(sid, { step: "run_tests", accept: "run-tests-unrunnable" });
  const s2 = A.seedAnswer(sid, { step: "run_tests", accept: "run-tests-unrunnable" });
  A.seedAnswer(sid, { step: "run_tests", accept: "run-tests-baseline-unobserved" });
  A.seedAnswer(sid, { step: "review_tests", accept: "run-tests-unrunnable" });
  assert.ok(s2 > s1, "control: two matching answers");
  const r = run(["--session", sid, "--step", "run_tests", "--accept", "run-tests-unrunnable", "--latest"]);
  assert.strictEqual(r.status, 0, r.err);
  const m = /(?:^|ANSWER_SEQ=)(\d+)\s*$/m.exec(r.out.trim());
  assert.ok(m, `prints a seq: ${r.out}`);
  assert.strictEqual(Number(m[1]), s2, "the newest matching answer");
  const none = run(["--session", sid, "--step", "run_tests", "--accept", "reentry-approval", "--latest"]);
  assert.notStrictEqual(none.status, 0, `no matching answer: ${none.out}`);
});
caseEnd();

caseBegin("invalid-arguments-exit-non-zero", "bin/accept-approval-dialog");
test("missing or invalid arguments exit non-zero and print no DIALOG_SOURCE (table-driven)", () => {
  const sid = session("bad");
  const ROWS = [
    ["no arguments", []],
    ["no --session", ["--step", "run_tests", "--accept", "run-tests-unrunnable"]],
    ["no --step", ["--session", sid, "--accept", "run-tests-unrunnable"]],
    ["no --accept", ["--session", sid, "--step", "run_tests"]],
    ["step outside VALID_STEPS", ["--session", sid, "--step", "nope", "--accept", "run-tests-unrunnable"]],
    ["accept outside the four kinds", ["--session", sid, "--step", "run_tests", "--accept", "accept-gap"]],
    ["session id with a path", ["--session", "../x", "--step", "run_tests", "--accept", "run-tests-unrunnable"]],
    ["unknown flag", ["--session", sid, "--step", "run_tests", "--accept", "run-tests-unrunnable", "--bogus"]],
  ];
  for (const [label, args] of ROWS) {
    const r = run(args);
    assert.notStrictEqual(r.status, 0, `${label}: non-zero (${r.out})`);
    assert.strictEqual(sourceOf(r.out), "", `${label}: no DIALOG_SOURCE`);
  }
});
caseEnd();

const LATEST = ["--step", "run_tests", "--accept", "run-tests-unrunnable", "--latest"];
const UNRUN = { step: "run_tests", accept: "run-tests-unrunnable" };
const seqPrinted = (out) => Number(((/^ANSWER_SEQ=(\d+)\s*$/m.exec(out)) || [])[1]);

caseBegin("latest-skips-unusable-answers", "bin/accept-approval-dialog");
test("--latest skips a consumed answer, one before a later same-step reentry, and one before the last cycle boundary (table-driven)", () => {
  const ROWS = [
    ["consumed (accept_answer_used names it)", (sid, s) => A.appendRaw(sid, [A.usedEvent(s, UNRUN)])],
    ["a later step_reentry of the same step", (sid) => A.appendRaw(sid, [RE("run_tests")])],
    ["at or before the last cycle boundary", (sid) => A.appendRaw(sid, [F.cycleBoundary(1)])],
  ];
  for (const [label, spoil] of ROWS) {
    const sid = session(label.replace(/[^a-z]/gi, "-").slice(0, 20));
    const s = A.seedAnswer(sid, UNRUN);
    const control = run(["--session", sid, ...LATEST]);
    assert.strictEqual(seqPrinted(control.out), s, `${label}: control: the answer is found before it is spoiled (${control.err})`);
    spoil(sid, s);
    const r = run(["--session", sid, ...LATEST]);
    assert.strictEqual(r.status, 1, `${label}: no usable answer exits 1 (${r.out})`);
    assert.ok(!/ANSWER_SEQ=/.test(r.out), `${label}: prints no ANSWER_SEQ: ${r.out}`);
  }
});
caseEnd();

caseBegin("latest-prints-newest-valid", "bin/accept-approval-dialog");
test("--latest prints the newest usable answer when a spoiled one exists beside it", () => {
  const sid = session("valid-after-boundary");
  A.seedAnswer(sid, UNRUN);
  A.appendRaw(sid, [F.cycleBoundary(1)]);
  const valid = A.seedAnswer(sid, UNRUN);
  const r = run(["--session", sid, ...LATEST]);
  assert.strictEqual(r.status, 0, r.err);
  assert.strictEqual(seqPrinted(r.out), valid, `after a boundary: ${r.out}`);
  const sid2 = session("valid-after-reentry");
  A.seedAnswer(sid2, UNRUN);
  A.appendRaw(sid2, [RE("run_tests")]);
  const valid2 = A.seedAnswer(sid2, UNRUN);
  const r2 = run(["--session", sid2, ...LATEST]);
  assert.strictEqual(r2.status, 0, r2.err);
  assert.strictEqual(seqPrinted(r2.out), valid2, `after a reentry: ${r2.out}`);
});
caseEnd();
