"use strict";
// Tests: hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/record-run.js
// Tags: TL2, hooks, run-tests, run-parts, fail-closed, scope:issue-specific, issue-3115
// #3115: "nothing is left open" is needed for complete, never enough by itself; and an unknown
// selection is settled by a later green run, not by the run that closes its last failure.

const fs = require("fs");
const path = require("path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/run-tests-outcome-fixture");
const R = require("./route");
const { check, eq } = F;

const pending = (label, r) => check(`${label} [${r.kind}]: pending`, () => eq(F.runTests(r.sid).status, "pending", "status"));
const complete = (label, r) => check(`${label} [${r.kind}]: complete`, () => eq(F.runTests(r.sid).status, "complete", "status"));

// enumerated() — a run whose selection cannot be proven but whose failures ([A]) are all listed.
function enumerated() {
  const r = R.route("version");
  r.run(["tests/hooks"], { pass: [r.B, r.C], fail: [r.A] });
  return r;
}

caseBegin("first-unproven-green-run-waits", "hooks/workflow-run-tests/record-run.js");
function firstUnprovenGreenWaits() {
  for (const kind of ["dispatch", "version"]) {
    const r = R.route(kind);
    r.run(["tests/hooks"], { pass: [r.A, r.B, r.C] });
    pending("a first green run with an unproven selection", r);
    R.wantOpen("a first green run with an unproven selection", r, true);
    r.run([r.C], { pass: [r.C] });
    complete("the next green partial run", r);
  }
}
caseEnd();

caseBegin("skip-only-run-does-not-complete", "hooks/workflow-run-tests/record-run.js");
function skipOnlyRunDoesNotComplete() {
  const r = R.route("stdout");
  r.run([r.A], { skip: [r.A] });
  pending("only a SKIP (exit 77)", r);
  const later = R.route("stdout");
  later.run([later.A], { fail: [later.A] });
  later.run([later.A], { pass: [later.A] });
  complete("fixture: A failed then passed", later);
  later.run([later.B], { skip: [later.B] });
  pending("a SKIP-only run after a complete one", later);
}
caseEnd();

caseBegin("write-tests-unfinished-does-not-complete", "hooks/workflow-run-tests/record-run.js");
function writeTestsUnfinishedDoesNotComplete() {
  const r = R.route("dispatch");
  // The store refuses to reopen the step, so the prefix is rewritten without its completion.
  const p = path.join(process.env.WORKFLOW_STATE_DIR, `${r.sid}.json`);
  const s = JSON.parse(fs.readFileSync(p, "utf8"));
  s.events = s.events.filter((e) => e.step !== "write_tests").map((e, i) => Object.assign(e, { seq: i + 1 }));
  fs.writeFileSync(p, JSON.stringify(s));
  r.run([r.A], { fail: [r.A] });
  r.run([r.A], { pass: [r.A] });
  check("write_tests is not finished: run_tests does not complete", () => {
    const s = F.runTests(r.sid).status;
    return s === "complete" ? "run_tests is complete" : null;
  });
}
caseEnd();

caseBegin("enumerated-unknown-closes-on-the-next-green", "hooks/workflow-run-tests/run-parts.js");
function enumeratedUnknownClosesOnTheNextGreen() {
  const r = enumerated();
  R.want("an unproven run with A failing", r, "pending", [r.A]);
  r.run([r.A], { pass: [r.A] });
  R.want("the run that closes the last failure", r, "pending", []);
  R.wantOpen("the run that closes the last failure", r, true);
  r.run([r.C], { pass: [r.C] });
  complete("the next green partial run", r);
}
caseEnd();

caseBegin("only-a-green-run-closes-the-unknown", "hooks/workflow-run-tests/run-parts.js");
function onlyAGreenRunClosesTheUnknown() {
  const rows = [
    ["a failing run", (r) => r.run([r.C], { fail: [r.C] })],
    ["a SKIP-only run", (r) => r.run([r.C], { skip: [r.C], o: { exitCode: 0 } })],
    ["a run with an UNRUNNABLE", (r) => r.run([r.B, r.C], { pass: [r.B], unrun: [{ path: r.C, missing: "pwsh" }] })],
    ["a late green run", (r) => r.late(1, [r.C], { pass: [r.C] })],
  ];
  for (const [label, act] of rows) {
    const r = enumerated();
    r.run([r.A], { pass: [r.A] });
    act(r);
    pending(`${label} after the last failure closed`, r);
    check(`${label}: the unknown itself is still open`, () => {
      const kinds = (R.open(r.sid) || []).map((f) => JSON.stringify(f));
      return kinds.some((k) => /unknown/.test(k)) ? null : `run_parts_open=${F.show(R.open(r.sid))}`;
    });
  }
}
caseEnd();

caseBegin("unlisted-unknown-needs-a-full-run", "hooks/workflow-run-tests/run-parts.js");
function unlistedUnknownNeedsAFullRun() {
  const r = R.route("dispatch");
  // FAIL=2 with one name: the hook cannot say which tests failed.
  r.run(["tests/hooks"], { pass: [r.C], fail: [r.A, r.B], o: { failing: [r.A] } });
  pending("an unknown run whose failures cannot be listed", r);
  r.run([r.A, r.B, r.C], { pass: [r.A, r.B, r.C] });
  r.run([r.C], { pass: [r.C] });
  pending("two green partial runs", r);
  r.run([], { pass: [r.A, r.B, r.C] });
  complete("a full run", r);
}
caseEnd();

module.exports = {
  firstUnprovenGreenWaits, skipOnlyRunDoesNotComplete, writeTestsUnfinishedDoesNotComplete,
  enumeratedUnknownClosesOnTheNextGreen, onlyAGreenRunClosesTheUnknown, unlistedUnknownNeedsAFullRun,
};
