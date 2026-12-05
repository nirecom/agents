"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-state/dispatch-settlement.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, scope:issue-specific
// The derivations the no-grant ingest stands on (#3119): mergeParts never lets a no-grant (late)
// part rebuild the window or clear a failure; listUnconsumed / listUnsettled derive four states
// from the control-dir files and mark each stem grantable; dispatchPrecondition refuses a
// failing list whose source stem is not grantable.

const fs = require("fs");
const path = require("path");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const X = require("./kit");
const L = require("./late");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { check, eq } = F;
const { A, B } = D;

const part = (seq, selection, failing, extra) => Object.assign({
  seq, selection, failing, exits: {}, hits: 0, hit_ids: [], hit_summary: [], unrunnable: 0, input_version: "v1",
}, extra || {});

caseBegin("late-full-part-does-not-rebuild", "hooks/workflow-run-tests/run-parts.js");
function lateFullPartDoesNotRebuild() {
  const runParts = X.K.runParts();
  const m = runParts.mergeParts([part(1, [A], [A]), part(2, "full", [], { late: true })]);
  check("mergeParts: a late full part does not rebuild the window (the failure stays)", () => {
    const f = m && m.failingTests;
    return Array.isArray(f) && f.includes(A) ? null : `merged=${F.show(m)}`;
  });
}
caseEnd();

caseBegin("late-path-part-does-not-clear", "hooks/workflow-run-tests/run-parts.js");
function latePathPartDoesNotClear() {
  const runParts = X.K.runParts();
  const m = runParts.mergeParts([part(1, [A], [A]), part(2, [A], [], { late: true }), part(3, [B], [])]);
  check("mergeParts: a late part of the same path does not clear its failure", () => {
    const f = m && m.failingTests;
    return Array.isArray(f) && f.includes(A) ? null : `merged=${F.show(m)}`;
  });
}
caseEnd();

// One session, six stems; the only .abandoned is s1's, at T+100.
//   s1 abandoned, no outcome   -> out of every list
//   s2 abandoned, outcome      -> unconsumed + unsettled, late (s3 is newer and ingested), not grantable
//   s3 ingested                -> out
//   s4 dispatched at T+40      -> before the settlement: not grantable
//   s6 dispatched at T+100     -> same mtime as the settlement: not grantable
//   s5 dispatched at T+200     -> grantable
caseBegin("four-states-and-grantable", "hooks/workflow-state/dispatch-settlement.js");
function fourStatesAndGrantable() {
  const contract = F.mod("hooks/lib/worker-outcome-contract.js");
  const cwd = D.repo();
  const sid = X.K.session("3119-derive");
  const dir = F.controlDir(sid);
  const T = Math.floor(Date.now() / 1000) - 7200;
  const at = { 1: 10, 2: 20, 3: 30, 4: 40, 6: 100, 5: 200 };
  for (const seq of [1, 2, 3, 4, 5, 6]) {
    const stem = X.K.place(sid, { seq, cwd, testArgs: [A], contract: { pass: 1 }, absent: seq === 1 });
    fs.utimesSync(X.marker(sid, stem), T + at[seq], T + at[seq]);
  }
  fs.writeFileSync(path.join(dir, contract.ingestedMarkerName("worker-test-runner-3")), "");
  for (const seq of [1, 2]) {
    const p = path.join(dir, `worker-test-runner-${seq}.abandoned`);
    fs.writeFileSync(p, `${JSON.stringify({ at: new Date().toISOString(), by: "dead-owner" })}\n`);
    fs.utimesSync(p, T + 100, T + 100);
  }
  const s = X.settlement();
  const un = s.listUnconsumed({ sessionId: sid, worker: "test-runner" });
  const stems = (un.stems || []).map((d) => d.stem.replace("worker-test-runner-", "s"));
  const byStem = (n) => (un.stems || []).find((d) => d.stem === `worker-test-runner-${n}`) || {};
  check("listUnconsumed: abandoned with no outcome and ingested stems are out; order is dispatch order", () => eq(stems, ["s2", "s4", "s6", "s5"], "stems"));
  check("listUnconsumed: an abandoned stem with an outcome is late", () => eq(byStem(2).late, true, "s2.late"));
  check("listUnconsumed: grantable only after the last settlement (equal mtime is not)", () => {
    eq([2, 4, 6, 5].map((n) => byStem(n).grantable), [false, false, false, true], "[s2,s4,s6,s5].grantable");
  });
  check("listUnsettled: an abandoned stem with an outcome counts, one with none does not", () => {
    eq(X.unsettledStems(sid), ["worker-test-runner-2", "worker-test-runner-4", "worker-test-runner-6", "worker-test-runner-5"], "unsettled");
  });
}
caseEnd();

caseBegin("precondition-refuses-no-grant-source", "hooks/workflow-state/dispatch-settlement.js");
function preconditionRefusesNoGrantSource() {
  const { cwd, sid } = L.preSettle("3119-pre-cond", [{ testArgs: [A], contract: { fail: 1 }, failing: [A] }]);
  check("dispatchPrecondition: a failing list from a pre-settlement stem is refused", () => {
    const why = X.K.precondition(sid, F.runTests(sid));
    return typeof why === "string" && why.length > 0 ? null : `precondition=${F.show(why)}`;
  });
  X.place(sid, { seq: 3, cwd, testArgs: [A], contract: { fail: 1 }, failing: [A], afterSettle: true });
  X.K.poke(sid);
  check("dispatchPrecondition: a failing list from a grantable stem stands", () => eq(X.K.precondition(sid, F.runTests(sid)), null, "precondition"));
}
caseEnd();

module.exports = { lateFullPartDoesNotRebuild, latePathPartDoesNotClear, fourStatesAndGrantable, preconditionRefusesNoGrantSource };
