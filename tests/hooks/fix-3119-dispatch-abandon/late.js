"use strict";
// Tests: hooks/workflow-run-tests/dispatch-outcome.js, hooks/workflow-run-tests/run-parts.js
// Tags: TL2, hooks, run-tests, dispatch-outcome, run-parts, fail-closed, scope:issue-specific
// No-grant ingest (#3119): an outcome of a settled stem, or of a dispatch made before the last
// settlement, or a late one, never completes run_tests. Green is consumed only; anything else
// is recorded as an add-only part and keeps run_tests pending.

const fs = require("fs");
const path = require("path");
const F =require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const X = require("./kit");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { check, eq } = F;
const { A, B } = D;

const hasA = (sid) => {
  const f = D.failing(sid);
  return Array.isArray(f) && f.includes(A) ? null : `failing_tests=${F.show(f)}`;
};

// A settled stem a (dead owner, no outcome), then a green run b dispatched after it: complete.
function settledThenComplete(tag) {
  const cwd = D.repo();
  const sid = X.K.session(tag);
  X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "dead" });
  X.K.poke(sid);
  X.place(sid, { seq: 2, cwd, testArgs: [B], contract: { pass: 1 }, afterSettle: true });
  X.K.poke(sid);
  if (F.runTests(sid).status !== "complete") throw new Error(`fixture: run_tests is ${F.runTests(sid).status}, not complete, before the late outcome`);
  return { cwd, sid, a: "worker-test-runner-1" };
}

caseBegin("late-red-on-settled-stem-is-pending", "hooks/workflow-run-tests/dispatch-outcome.js");
function lateRedOnSettledStemIsPending() {
  const { cwd, sid, a } = settledThenComplete("3119-late-red");
  X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A] });
  X.K.poke(sid);
  check("late red on a settled stem: the outcome is ingested", () => eq(F.isIngested(sid, a), true, "a ingested"));
  check("late red on a settled stem: run_tests goes back to pending", () => eq(F.runTests(sid).status, "pending", "status"));
  check("late red on a settled stem: its failure is recorded", () => hasA(sid));
}
caseEnd();

caseBegin("late-green-on-settled-stem-is-consumed-only", "hooks/workflow-run-tests/dispatch-outcome.js");
function lateGreenOnSettledStemIsConsumedOnly() {
  const { cwd, sid, a } = settledThenComplete("3119-late-green");
  const before = F.eventCount(sid);
  X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { pass: 1 } });
  X.K.poke(sid);
  check("late green on a settled stem: the outcome is consumed (.ingested)", () => eq(F.isIngested(sid, a), true, "a ingested"));
  check("late green on a settled stem: no event is written", () => eq(F.eventCount(sid), before, "event count"));
  check("late green on a settled stem: run_tests stays complete", () => eq(F.runTests(sid).status, "complete", "status"));
}
caseEnd();

caseBegin("late-worker-fail-with-green-numbers-is-pending", "hooks/workflow-run-tests/dispatch-outcome.js");
function lateWorkerFailWithGreenNumbersIsPending() {
  const { cwd, sid, a } = settledThenComplete("3119-late-veto");
  X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { pass: 1 }, status: "fail", exitCode: 0 });
  X.K.poke(sid);
  check("late worker fail with green numbers: the outcome is ingested", () => eq(F.isIngested(sid, a), true, "a ingested"));
  check("late worker fail with green numbers: not consumed only, run_tests goes back to pending", () => eq(F.runTests(sid).status, "pending", "status"));
}
caseEnd();

// x (dead, no outcome) is settled by this poke; outcomes in `pre` were dispatched before it.
function preSettle(tag, pre) {
  const cwd = D.repo();
  const sid = X.K.session(tag);
  X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true, owner: "dead" });
  const stems = pre.map((o, i) => X.place(sid, Object.assign({ seq: i + 2, cwd }, o)));
  X.K.poke(sid);
  if (!X.abandoned(sid, "worker-test-runner-1")) throw new Error("fixture: the dead stem was not settled");
  return { cwd, sid, stems };
}

// forge(sid, stem) — the landed outcome names another session, so it fails the trust check.
function forge(sid, stem) {
  const p = path.join(F.controlDir(sid), `${stem}.outcome.json`);
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  j.session_id = `${sid}-forged`;
  fs.writeFileSync(p, `${JSON.stringify(j)}\n`);
}

caseBegin("late-untrusted-on-settled-stem-is-not-ingested", "hooks/workflow-run-tests/dispatch-outcome.js");
function lateUntrustedOnSettledStemIsNotIngested() {
  const { cwd, sid, a } = settledThenComplete("3119-late-untrusted");
  X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A] });
  forge(sid, a);
  if (F.mod("hooks/workflow-run-tests/dispatch-outcome.js").readTrustedOutcome({ sessionId: sid, stem: a }).outcome !== null) {
    throw new Error("fixture: the forged outcome is still trusted");
  }
  const ingested = () => fs.existsSync(path.join(F.controlDir(sid), `${a}.ingested`));
  X.K.poke(sid);
  check("late untrusted on a settled stem: no .ingested is written", () => eq(ingested(), false, "a .ingested"));
  check("late untrusted on a settled stem: the stem is unsettled until the user approves", () => eq(X.unsettledStems(sid), [a], "unsettled"));
  check("late untrusted on a settled stem: run_tests is demoted to pending, naming the stem", () => {
    const rt = F.runTests(sid);
    eq([rt.status, rt.dispatch_unsettled], ["pending", a], "[status, dispatch_unsettled]");
  });
  check("late untrusted on a settled stem: nothing of the forged outcome is recorded", () => {
    const rt = F.runTests(sid);
    eq([rt.run_outcome || null, rt.failing_tests || null, rt.outcome_source || null], [null, null, null], "[run_outcome, failing_tests, outcome_source]");
  });
  X.K.poke(sid);
  check("late untrusted on a settled stem: a second call still writes no .ingested", () => eq(ingested(), false, "a .ingested"));
  check("late untrusted on a settled stem: a second call leaves the stem unsettled", () => eq(X.unsettledStems(sid), [a], "unsettled"));
}
caseEnd();

caseBegin("pre-settle-green-does-not-complete", "hooks/workflow-run-tests/dispatch-outcome.js");
function preSettleGreenDoesNotComplete() {
  const { sid, stems } = preSettle("3119-pre-green", [{ testArgs: [A], contract: { pass: 1 } }]);
  check("pre-settle green: the outcome is consumed", () => eq(F.isIngested(sid, stems[0]), true, "ingested"));
  check("pre-settle green: run_tests is not complete", () => {
    const s = F.runTests(sid).status;
    return s !== "complete" ? null : "run_tests is complete";
  });
}
caseEnd();

caseBegin("pre-settle-red-survives-other-path-green", "hooks/workflow-run-tests/run-parts.js");
function preSettleRedSurvivesOtherPathGreen() {
  const { cwd, sid } = preSettle("3119-pre-red", [{ testArgs: [A], contract: { fail: 1 }, failing: [A] }]);
  check("pre-settle red: run_tests is pending with the failure", () => {
    eq(F.runTests(sid).status, "pending", "status");
    return hasA(sid);
  });
  X.place(sid, { seq: 3, cwd, testArgs: [B], contract: { pass: 1 }, afterSettle: true });
  X.K.poke(sid);
  check("a later grantable green of another path keeps the pre-settle failure", () => hasA(sid));
  check("a later grantable green of another path does not complete run_tests", () => eq(F.runTests(sid).status, "pending", "status"));
}
caseEnd();

caseBegin("pre-settle-pass-does-not-clear-pre-settle-failure", "hooks/workflow-run-tests/run-parts.js");
function preSettlePassDoesNotClearPreSettleFailure() {
  const { sid } = preSettle("3119-pre-pass", [
    { testArgs: [A], contract: { fail: 1 }, failing: [A] },
    { testArgs: [A], contract: { pass: 1 } },
  ]);
  check("a pre-settle pass of the same path does not clear the pre-settle failure", () => hasA(sid));
  check("run_tests stays pending", () => eq(F.runTests(sid).status, "pending", "status"));
}
caseEnd();

caseBegin("post-settle-path-green-completes", "hooks/workflow-run-tests/dispatch-outcome.js");
function postSettlePathGreenCompletes() {
  const { cwd, sid } = preSettle("3119-post", [{ testArgs: [A], contract: { fail: 1 }, failing: [A] }]);
  const d = X.place(sid, { seq: 3, cwd, testArgs: [A], contract: { pass: 1 }, afterSettle: true });
  X.K.poke(sid);
  check("post-settle: the green run of that path is ingested", () => eq(F.isIngested(sid, d), true, "ingested"));
  check("post-settle: it clears the failure", () => eq(D.failing(sid) || [], [], "failing_tests"));
  check("post-settle: run_tests is complete", () => eq(F.runTests(sid).status, "complete", "status"));
}
caseEnd();

// a stays open (legacy marker, unknown owner); b goes red; the tree changes; then a lands green late.
caseBegin("late-green-after-red-and-tree-change", "hooks/workflow-run-tests/dispatch-outcome.js");
function lateGreenAfterRedAndTreeChange() {
  const cwd = D.repo();
  const sid = X.K.session("3119-late-tree");
  const a = X.place(sid, { seq: 1, cwd, testArgs: [A], absent: true });
  X.place(sid, { seq: 2, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A] });
  X.K.poke(sid);
  X.commitChange(cwd);
  X.K.land(sid, { seq: 1, cwd, testArgs: [A], contract: { pass: 1 } });
  X.K.poke(sid);
  check("late green after a newer red and a tree change: consumed", () => eq(F.isIngested(sid, a), true, "a ingested"));
  check("late green after a newer red and a tree change: run_tests is not complete", () => {
    const s = F.runTests(sid).status;
    return s !== "complete" ? null : "run_tests is complete";
  });
}
caseEnd();

// b stays open (unknown owner); a newer dispatch a lands red and is ingested; then a call ingests nothing.
function fileFailureBesideOpenDispatch(tag) {
  const cwd = D.repo();
  const sid = X.K.session(tag);
  const b = X.place(sid, { seq: 1, cwd, testArgs: [B], absent: true });
  const a = X.place(sid, { seq: 2, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A] });
  X.K.poke(sid);
  if (!F.isIngested(sid, a)) throw new Error("fixture: the failing outcome was not ingested");
  if (!X.unsettledStems(sid).includes(b)) throw new Error("fixture: the older dispatch is not unsettled");
  const before = F.eventCount(sid);
  const out = X.K.poke(sid).stdout;
  return { cwd, sid, a, b, before, out };
}

caseBegin("file-failure-survives-non-ingesting-call", "hooks/workflow-run-tests/dispatch-outcome.js");
function fileFailureSurvivesNonIngestingCall() {
  const { sid, before, out } = fileFailureBesideOpenDispatch("3119-file-keep");
  check("file failure beside an open dispatch: run_tests stays pending", () => eq(F.runTests(sid).status, "pending", "status"));
  check("file failure beside an open dispatch: run_outcome is kept", () => eq(F.runTests(sid).run_outcome, "fail", "run_outcome"));
  check("file failure beside an open dispatch: failing_tests is kept", () => hasA(sid));
  check("file failure beside an open dispatch: the non-ingesting call writes no event", () => eq(F.eventCount(sid), before, "event count"));
  check("file failure beside an open dispatch: no unsettled message is surfaced", () => (out.includes("dispatch-unsettled") ? `stdout=${out}` : null));
}
caseEnd();

caseBegin("kept-file-failure-is-not-grantable-after-settlement", "bin/workflow/lib/run-tests-baseline-evidence/preconditions.js");
function keptFileFailureIsNotGrantableAfterSettlement() {
  const { sid, a, b } = fileFailureBesideOpenDispatch("3119-file-settle");
  X.setOwner(sid, b, X.owner("dead"));
  X.K.poke(sid);
  check("control: the open dispatch is settled (.abandoned)", () => eq(X.abandoned(sid, b), true, "abandoned"));
  check("control: no test-runner dispatch is unsettled any more", () => eq(X.unsettledStems(sid), [], "unsettled"));
  const r = F.mod("bin/workflow/lib/run-tests-baseline-evidence.js").failing(sid);
  check("baseline evidence refuses the kept record as not grantable", () => {
    const why = r.stderr || "";
    return r.code !== 0 && why.includes("cannot complete run_tests") && why.includes(a) ? null : `code=${r.code} stderr=${why} stdout=${r.stdout}`;
  });
  X.K.poke(sid);
  check("run_tests stays pending after the settlement", () => eq(F.runTests(sid).status, "pending", "status"));
}
caseEnd();

caseBegin("stdout-failure-is-demoted-while-dispatch-unsettled", "hooks/workflow-run-tests/dispatch-outcome.js");
function stdoutFailureIsDemotedWhileDispatchUnsettled() {
  const cwd = D.repo();
  const sid = X.K.session("3119-stdout-demote");
  F.seed(sid, [F.status("run_tests", "pending"), F.note("run_outcome", "fail"), F.note("failing_tests", [A])]);
  const b = X.place(sid, { seq: 1, cwd, testArgs: [B], absent: true });
  check("control: the stdout failure is seeded with no outcome_source", () => {
    eq(F.runTests(sid).run_outcome, "fail", "run_outcome");
    eq(F.runTests(sid).outcome_source || null, null, "outcome_source");
    return hasA(sid);
  });
  const out = X.K.poke(sid).stdout;
  check("stdout failure: run_outcome is cleared", () => eq(F.runTests(sid).run_outcome || null, null, "run_outcome"));
  check("stdout failure: failing_tests is cleared", () => eq(F.runTests(sid).failing_tests || null, null, "failing_tests"));
  check("stdout failure: the unsettled stem is annotated", () => eq(F.runTests(sid).dispatch_unsettled, b, "dispatch_unsettled"));
  check("stdout failure: the unsettled message is surfaced", () => (out.includes("dispatch-unsettled") ? null : `stdout=${out}`));
}
caseEnd();

module.exports = {
  lateRedOnSettledStemIsPending, lateGreenOnSettledStemIsConsumedOnly, lateUntrustedOnSettledStemIsNotIngested,
  lateWorkerFailWithGreenNumbersIsPending,
  preSettleGreenDoesNotComplete,
  preSettleRedSurvivesOtherPathGreen, preSettlePassDoesNotClearPreSettleFailure, postSettlePathGreenCompletes,
  lateGreenAfterRedAndTreeChange, preSettle, fileFailureSurvivesNonIngestingCall,
  keptFileFailureIsNotGrantableAfterSettlement, stdoutFailureIsDemotedWhileDispatchUnsettled,
};
