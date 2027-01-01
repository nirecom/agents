#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/accept-record.js, hooks/workflow-run-tests/record-run.js
// Tags: TL2, hooks, run-tests, run-parts, baseline, accept-sentinel, legacy, scope:issue-specific, issue-3331
// #3331: no accept closes an unrun test, and recording unrun tests takes no accept away.
// TL3 gap (what this test does NOT catch):
// - The user answering the permission prompt of the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });

const K = require("./feature-3115-accept-carry/carry-kit")(X);
const LEGACY = require("./feature-3115-accept-carry/legacy")({ test, X, K });
const U = require("./feature-3331-unrun-factor/kit");

const verdict = (s) => K.verdict(s).slice(0, 2);

caseBegin("unrun-test-not-closed-by-an-unrunnable-accept", "hooks/workflow-run-tests/accept-record.js");
test("the user's accept is refused while an unrun test is open, and works once it was run", () => {
  const s = K.session("unrunnable-beside-unrun");
  s.run([X.T_IN], K.unrunRes(X.T_IN));
  U.record(s, [K.C], "add");
  assert.notStrictEqual(X.accept(s.sid, s.dir).unapplied, "", "refused while the test was never run");
  U.left(s, [K.C], "after the refused accept");
  s.run([K.C], { pass: [K.C] });
  U.left(s, [], "after the run");
  K.userAccept(s);
  assert.deepStrictEqual(verdict(s), ["complete", "unrunnable-accepted"]);
});
caseEnd();

caseBegin("unrun-test-not-closed-by-a-failure-accept", "hooks/workflow-run-tests/accept-record.js");
for (const kind of ["proof", "auto", "block"]) {
  test(`the ${kind} accept of a failure beside it reaches only the runs so far`, () => {
    const s = K.session(`${kind}-beside-unrun`);
    s.run([K.KINDS[kind].path], K.badRes(kind));
    U.record(s, [K.C], "add");
    K.settle(s, kind);
    U.left(s, [K.C], "after the accept");
    const accepts = K.acceptsOf(s, K.KINDS[kind].path);
    assert.deepStrictEqual(accepts.map((a) => [a.state, a.at_part]), [["valid", U.runs(s).at(-1).seq]], "the accept covers the failed run, not the unrun part");
    s.run([K.C], { pass: [K.C] });
    assert.deepStrictEqual(verdict(s), ["complete", K.KINDS[kind].basis]);
  });
}
caseEnd();

caseBegin("unrun-record-keeps-the-accepts", "hooks/workflow-run-tests/record-run.js");
for (const kind of Object.keys(K.KINDS)) {
  for (const [form, toForm] of [["current", (s) => s], ["old", LEGACY.toLegacy]]) {
    test(`a step completed by the ${kind} accept in the ${form} form is reopened by the unrun test alone`, () => {
      const s = toForm(K.accepted(kind, `${kind}-${form}`));
      U.record(s, [K.C]);
      U.left(s, [K.C], "after the record");
      assert.deepStrictEqual(K.failing(s), [], "the accepted failure is not open again");
      assert.strictEqual(U.factors(s, "unrunnable").length, 0, "the accepted shortage is not open again");
      s.run([K.C], { pass: [K.C] });
      assert.deepStrictEqual(verdict(s), ["complete", K.KINDS[kind].basis]);
    });
  }
}
caseEnd();
