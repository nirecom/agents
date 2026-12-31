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
test("an old accept where no run has an input_version: only the last run's UNRUNNABLE is covered", () => {
  const s = K.session("legacy-null");
  X.git(s.dir, "branch", "-m", "main", "topic-base");
  s.run([X.T_IN], K.unrunRes(X.T_IN));
  s.run([C], K.unrunRes(C));
  const parts = structuredClone(X.rt(s.sid).run_parts);
  assert.deepStrictEqual(parts.map((p) => p.input_version), [null, null], "fixture: no merge base");
  K.userAccept(s);
  toLegacy(Object.assign(s, { kind: "unrunnable" }));
  s.run([X.T_OUT], { pass: [X.T_OUT] });
  const e = structuredClone(X.rt(s.sid));
  assert.deepStrictEqual([e.status, e.run_parts_open.map((f) => [f.kind, f.selection])], ["pending", [["unrunnable-unlisted", [X.T_IN]]]], "only the earlier UNRUNNABLE is open");
  // The old form names no path, so the accept is bound to the run it was given for.
  assert.deepStrictEqual(e.failure_accepts.map((a) => [a.path, a.state, a.at_part]), [[null, "valid", parts[1].seq]], "only the last run's accept is carried");
});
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

// disclosed(s, count, words) - one line in all, with that count and every word, also after an unrelated run.
function disclosed(s, count, words) {
  const look = (label) => {
    const lines = String(K.note(s)).split("\n");
    assert.strictEqual(lines.length, 1, `${label}: one line: ${lines.join(" / ")}`);
    assert.ok(lines[0].startsWith(`- Unverified tests: ${count} `), `${label}: count ${count}: ${lines[0]}`);
    for (const w of words) assert.ok(lines[0].includes(w), `${label}: names ${w}: ${lines[0]}`);
  };
  look("after the accept");
  K.kept(s, () => s.run([X.T_UND], { pass: [X.T_UND] }), "after an unrelated pass");
  look("after an unrelated pass");
}
caseBegin("disclosure-counts-every-accept-of-a-kind", "hooks/lib/run-tests-completion-note.js");
test("two UNRUNNABLE tests lack different runtimes: one line, count 2, both runtimes", () => {
  const s = K.session("two-runtimes");
  s.run([X.T_IN, C], { unrun: [{ path: X.T_IN, missing: "uv" }, { path: C, missing: "pwsh" }] });
  K.userAccept(s);
  disclosed(s, 2, ["UNRUNNABLE", "uv", "pwsh"]);
});
test("one UNRUNNABLE test lacks a second runtime, accepted later: one line, count 1, both runtimes", () => {
  const s = K.accepted("unrunnable", "second-runtime");
  s.late([s.path], K.unrunRes(s.path, "uv"));
  assert.strictEqual(X.rt(s.sid).status, "pending", "fixture: the second shortage is open");
  K.userAccept(s);
  disclosed(s, 1, ["UNRUNNABLE", RUNTIME, "uv"]);
});
for (const [kind, words, specs] of [
  ["block", ["accepted by the user"], [{ path: X.T_IN, detail: "unrunnable-at-base" }, { path: C, cls: "file-verdict-preexisting", detail: "test-file-changed" }]],
  ["auto", ["auto-accepted"], [{ path: X.T_OUT, detail: "skip-at-base" }, { path: C, detail: "timeout-at-base" }]],
]) {
  test(`two failures settled as ${kind} for different causes: one line, count 2, both causes`, () => {
    const s = K.session(`two-${kind}`);
    const paths = specs.map((x) => x.path);
    s.run(paths, { fail: paths, exits: Object.fromEntries(paths.map((p) => [p, 1])) });
    const r = K.classify(s, specs);
    if (kind === "block") K.userAccept(s);
    assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", K.KINDS[kind].basis], `fixture: accepted: ${r.err}`);
    disclosed(s, 2, [...words, ...specs.map((x) => x.detail)]);
  });
}
caseEnd();
