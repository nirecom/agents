#!/usr/bin/env node
"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/settle.js, skills/run-tests/scripts/run-tests-driver/split.js
// Tags: TL2, run-tests, skill-driver, run-parts, accept-sentinel, baseline, scope:issue-specific, issue-3331, dup-group-keep:time-hard-limit
// #3331: the answer after the last part of a split, and the reruns it prints, lead to complete by themselves.
// TL3 gap (what this test does NOT catch):
// - the user answering the permission prompt of the accept, and the model that carries out the lines
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd } = require("../lib/harness");
const makeSplit = require("./feature-3331-drivers-workflow-run-tests-split/kit");

const X = makeSplit();
after(X.W.cleanup);
const guidance = require("./feature-3331-drivers-workflow-run-tests-split/guidance-cases")(X);
guidance.verdict();
guidance.follow();

const { H, ITEMS, short, range, unrunnable } = makeSplit;
const { selected, work, turn, settle, call, again } = X;
const STATUSES = ["pass", "fail", "timeout", "runner-error", "unrunnable", "skip", "absent", "untrusted", "scan-failed"];
const BASELINE_EXITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 124, 255];
const TWO = range(0, ITEMS + 1);
// sweep(s): every status of the last dispatch, and every exit of the baseline after a failing one.
function* sweep(s) {
  for (const status of STATUSES) yield [`settle ${status}`, settle(s, status)];
  settle(s, "fail");
  for (const code of BASELINE_EXITS) yield [`baseline ${code}`, call(s, "baseline", { result: code })];
}

caseBegin("split-no-bare-dispatch-again", "skills/run-tests/scripts/run-tests-driver/settle.js");
test("after a split no answer repeats only the last dispatch", () => {
  const { s, r } = selected(TWO);
  work(s, turn(s, r));
  for (const [label, got] of sweep(s)) assert.deepStrictEqual(X.bare(got), [], `${label}\n${got.show}`);
  const own = selected(TWO);
  work(own.s, turn(own.s, own.r, unrunnable(short(3))));
  work(own.s, again(own.s, { tests: [short(3)] }));
  for (const [label, got] of sweep(own.s)) assert.deepStrictEqual(X.bare(got), [], `after a rerun of one test, ${label}\n${got.show}`);
});
test("nor does one while a recorded test never ran", () => {
  const { s, r } = selected(TWO);
  work(s, r);
  work(s, X.select(s, [short(0), short(1)]), unrunnable(short(1)));
  require("../../hooks/workflow-run-tests/record-run").recordUnrun({ sessionId: s.sid, root: H.fwd(X.dir), tests: [short(5)], mode: "add" });
  for (const [label, got] of sweep(s)) assert.deepStrictEqual(X.bare(got), [], `${label}\n${got.show}`);
});
test("a selection that was never cut keeps the short way, after a cut one too", () => {
  const fresh = selected([short(0)]);
  const after_ = selected(TWO);
  X.complete(after_.s, turn(after_.s, turn(after_.s, after_.r)));
  after_.r = X.select(after_.s, [short(0)]);
  for (const { s, r } of [fresh, after_]) {
    work(s, r);
    const got = Object.fromEntries(sweep(s));
    const short_ = Object.keys(got).filter((k) => X.bare(got[k]).length > 0);
    assert.deepStrictEqual(short_, ["settle pass", "settle unrunnable", "baseline 3"]);
    assert.ok(!got["settle skip"].out.includes("rerun-list"), got["settle skip"].show);
  }
});
caseEnd();
