#!/usr/bin/env node
"use strict";
// Tests: hooks/workflow-run-tests/accept-record.js, hooks/workflow-run-tests/run-parts.js, hooks/lib/run-tests-completion-note.js, hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, run-tests, run-parts, unrunnable, legacy, accept-sentinel, scope:issue-specific, issue-3115
// #3115: which accept records are honoured, how far an old one reaches, when one ends, and what is disclosed.
// TL3 gap (what this test does NOT catch):
// - The user answering the permission prompt of the sentinel in a live session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });

const K = require("./feature-3115-accept-carry/carry-kit")(X);
const { toLegacy } = require("./feature-3115-accept-carry/legacy")({ test, X, K });
const { C, RUNTIME } = K;

caseBegin("legacy-accept-covers-one-input-version", "hooks/workflow-run-tests/accept-record.js");
for (const [label, sameTree, want] of [["another input_version", false, "pending"], ["the same input_version", true, "complete"]]) {
  test(`an old accept, an earlier UNRUNNABLE of ${label}: ${want} after an unrelated pass`, () => {
    const s = K.session("legacy-window");
    s.run([X.T_IN], K.unrunRes(X.T_IN));
    if (!sameTree) fs.writeFileSync(path.join(s.dir, "untracked.txt"), "changed\n");
    s.run([C], K.unrunRes(C));
    const versions = X.rt(s.sid).run_parts.map((p) => p.input_version);
    assert.ok(versions.every((v) => typeof v === "string") && (versions[0] === versions[1]) === sameTree, `fixture: ${versions}`);
    K.userAccept(s);
    toLegacy(Object.assign(s, { kind: "unrunnable" }));
    s.run([X.T_OUT], { pass: [X.T_OUT] });
    const e = X.rt(s.sid);
    assert.strictEqual(e.status, want);
    assert.deepStrictEqual((e.run_parts_open || []).flatMap((f) => [...(f.selection || [f.path])]), sameTree ? [] : [X.T_IN], "the open UNRUNNABLE");
  });
}
caseEnd();

caseBegin("accept-without-its-binding-is-unreadable", "hooks/workflow-run-tests/accept-record.js");
for (const kind of ["block", "auto"]) {
  for (const key of ["digest", "scope"]) {
    test(`a ${kind} accept whose ${key} is null accepts nothing: the failure is open again`, () => {
      const s = K.accepted(kind, `no-${key}`);
      const list = structuredClone(X.rt(s.sid).failure_accepts);
      assert.ok(typeof list[0][key] === "string" && list[0][key] !== "", `fixture: ${key} is recorded`);
      K.annotate(s, "failure_accepts", list.map((a) => ({ ...a, [key]: null })));
      s.run([C], { pass: [C] });
      K.pendingOn(s, [s.path], "unaccepted again");
    });
  }
}
test("accepts the commit gate does not recompute need no binding", () => {
  const proof = K.accepted("proof", "proof-unbound");
  const unbound = (s, more) => K.annotate(s, "failure_accepts", structuredClone(X.rt(s.sid).failure_accepts).map((a) => ({ ...a, scope: null, digest: null, ...more })));
  unbound(proof);
  K.kept(proof, () => proof.run([C], { pass: [C] }), "proof");
  const auto = K.accepted("auto", "auto-unbound");
  unbound(auto, { class: "flaky-timeout-on-branch", detail: "timeout" });
  K.kept(auto, () => auto.run([C], { pass: [C] }), "auto by cause");
});
caseEnd();

caseBegin("accept-of-a-deleted-test-ends-without-its-part", "hooks/workflow-run-tests/run-parts.js");
test("the accepted test's part is no longer listed and its file is deleted: the next run ends the accept", () => {
  const s = K.accepted("block", "gone-no-part");
  s.run([C], { pass: [C] });
  K.annotate(s, "run_parts", structuredClone(X.rt(s.sid).run_parts).slice(-1));
  s.run([C], { pass: [C] });
  assert.strictEqual(K.acceptsOf(s, s.path).length, 1, "control: kept while the file exists");
  fs.rmSync(path.join(s.dir, s.path));
  s.run([C], { pass: [C] });
  assert.deepStrictEqual(K.acceptsOf(s, s.path), []);
  assert.strictEqual(X.rt(s.sid).status, "complete");
});
caseEnd();

caseBegin("a-failed-run-replaces-the-missing-contract-mark", "hooks/workflow-mark/run-tests-accept-handler.js");
test("a run with no RUN_CONTRACT, then A fails and B is UNRUNNABLE: A's accept, then B's accept passes", () => {
  const s = K.session("contract-after-none");
  K.O.hook(s.sid, `bash ${K.O.ROOT_FWD}/tests/run-all.sh ${X.T_IN}`, 0, "no contract line\n", K.O.ROOT_FWD);
  assert.strictEqual(X.rt(s.sid).contract_absent, true, "fixture: the first run left no contract");
  s.run([X.T_IN, C], { fail: [X.T_IN], exits: { [X.T_IN]: 1 }, unrun: [{ path: C, missing: RUNTIME }], o: { exitCode: 1 } });
  assert.strictEqual(X.rt(s.sid).contract_absent, false);
  K.settle(s, "block");
  K.pendingOn(s, [], "B is still UNRUNNABLE");
  K.userAccept(s);
  assert.strictEqual(X.rt(s.sid).status, "complete");
});
caseEnd();

caseBegin("accept-discloses-the-runtime-of-an-earlier-run","hooks/lib/run-tests-completion-note.js");
test("UNRUNNABLE, then another test passes, then the accept: the message names the missing runtime", () => {
  const s = K.session("names-runtime");
  assert.notStrictEqual(RUNTIME, "uv", "fixture: not the kit's default label");
  s.run([X.T_IN], K.unrunRes(X.T_IN, "uv"));
  s.run([C], { pass: [C] });
  const a = K.userAccept(s);
  assert.match(a.info, /\buv\b/);
  assert.doesNotMatch(a.info, /\bunknown\b/);
  assert.match(String(K.note(s)), /\buv\b/);
});
caseEnd();
