#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/run-tests-baseline-evidence.js, bin/workflow/lib/run-tests-baseline-evidence/preconditions.js, bin/workflow/lib/run-tests-baseline-evidence/rerun-list.js
// Tags: TL2, bin, run-tests, baseline, run-parts, accept-sentinel, rerun-list, scope:issue-specific, issue-3115
// #3115: a failure left by an earlier run can still be judged and accepted, the same failure is not asked
// about twice, and whatever is left after an accept is named together with its way out.
// TL3 gap (what this test does NOT catch):
// - The model acting on the printed exits in a live /run-tests session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("../hooks/feature-3093-block-accept/fixture");
after(() => { X.cleanup(); restore(); });
const K = require("../hooks/feature-3115-accept-carry/carry-kit")(X);

const { C, RUNTIME } = K;
const { T_IN, T_OUT, T_UND } = X;
const status = (s) => X.rt(s.sid).status;
const remaining = (r) => r.err.split(/\r?\n/).filter((l) => l.startsWith("BASELINE_REMAINING:"));
const exitsOf = (paths, code) => Object.fromEntries(paths.map((p) => [p, code]));
const rerunList = (s) => K.cli(["rerun-list", "--session", s.sid]);
const listed = (r) => r.out.split("\n").filter(Boolean).sort();
const remove = (s, p) => fs.rmSync(path.join(s.dir, p));

caseBegin("failure-of-an-earlier-run-is-judged", "bin/workflow/lib/run-tests-baseline-evidence/preconditions.js");
for (const kind of ["block", "auto", "proof"]) {
  test(`${kind}: the test failed, then only another test passed: the failure is judged and settled`, () => {
    const s = K.session(`earlier-${kind}`);
    const p = K.KINDS[kind].path;
    s.run([p], K.failRes(p));
    s.run([C], { pass: [C] });
    assert.strictEqual(X.rt(s.sid).run_outcome, "pass", "fixture: the last run passed");
    const f = K.failingList(s);
    assert.deepStrictEqual([f.rc, f.out.split("\n").includes(p)], [0, true], `failing lists it: ${f.err}`);
    K.settle(s, kind);
    assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", K.KINDS[kind].basis]);
  });
}
test("a dispatch whose outcome has not arrived refuses the judgment by name", () => {
  const s = K.session("earlier-unsettled");
  s.run([T_IN], K.failRes(T_IN));
  s.run([C], { pass: [C] });
  assert.strictEqual(K.failingList(s).rc, 0, "control: judged while every dispatch is settled");
  const stem = K.O.placeOutcome(s.sid, { seq: s.nextSeq(), cwd: s.dir, testArgs: [C], contract: { pass: 1 } });
  fs.rmSync(path.join(K.O.controlDir(s.sid), `${stem}.outcome.json`));
  const f = K.failingList(s);
  assert.strictEqual(f.rc, 3, f.out);
  assert.ok(f.err.includes(stem), `stderr names the dispatch: ${f.err}`);
});
caseEnd();

// no-case-records is a block detail of two classes, so each field can move while the others hold.
const ROW = { path: T_IN, cls: "undetermined", detail: "no-case-records", head: ["not ok 7 - fixture"] };
let sameFailure = null;
// failedAgain(exit) - ROW was accepted, then its test failed again with that exit.
function failedAgain(exit) {
  if (sameFailure === null) {
    const first = K.session("same");
    first.run([T_IN], K.failRes(T_IN));
    K.classify(first, [ROW]);
    K.userAccept(first);
    sameFailure = K.snapshot(first);
  }
  const s = sameFailure();
  const before = K.verdict(s);
  assert.deepStrictEqual(before.slice(0, 2), ["complete", X.BLOCK_BASIS], "fixture: accepted");
  s.run([T_IN], { fail: [T_IN], exits: exitsOf([T_IN], exit) });
  assert.deepStrictEqual(K.acceptsOf(s, T_IN).map((e) => e.state), ["recheck"], "the accept waits for the comparison");
  return { s, before };
}

caseBegin("same-failure-is-not-asked-again", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("every compared field is the same: restored without a question, basis and disclosure kept", () => {
  const { s, before } = failedAgain(1);
  const r = K.classify(s, [ROW]);
  assert.strictEqual(r.rc, 0, r.err);
  assert.deepStrictEqual(K.verdict(s), before);
  assert.deepStrictEqual(K.acceptsOf(s, T_IN).map((e) => e.state), ["valid"]);
});
for (const kind of ["auto", "proof"]) {
  test(`${kind}: the same failure again stays settled under the same basis`, () => {
    const s = K.accepted(kind, `same-${kind}`);
    const before = K.verdict(s);
    s.run([s.path], K.failRes(s.path));
    assert.deepStrictEqual(K.acceptsOf(s, s.path).map((e) => e.state), ["recheck"]);
    assert.strictEqual(K.classify(s, [K.KINDS[kind].spec]).rc, 0);
    assert.deepStrictEqual(K.verdict(s), before);
  });
}
caseEnd();

caseBegin("one-changed-field-ends-the-accept", "bin/workflow/lib/run-tests-baseline-evidence.js");
for (const [field, change, exit] of [
  ["class", { cls: "file-verdict-preexisting" }],
  ["detail", { detail: "unrunnable-at-base" }],
  ["exit", {}, 3],
  ["scope", { force: { scope: "undeterminable" } }],
  ["digest", { force: { digest: "0".repeat(64) } }],
  ["new failure lines", { head: ["not ok 8 - another"] }],
]) {
  test(`only ${field} differs: the user is asked again`, () => {
    const { s } = failedAgain(exit || 1);
    const r = K.classify(s, [Object.assign({}, ROW, change)]);
    assert.strictEqual(r.rc, 1, `${field}: ${r.err}`);
    K.pendingOn(s, [T_IN], field);
    assert.deepStrictEqual(K.acceptsOf(s, T_IN), [], "the old accept is gone");
    assert.deepStrictEqual(remaining(r), [], "nothing was accepted, so nothing is announced as left");
  });
}
test("a changed row that is auto-acceptable goes through the normal judgment", () => {
  const s = K.accepted("auto", "auto-changed");
  s.run([T_OUT], K.failRes(T_OUT));
  assert.deepStrictEqual(K.acceptsOf(s, T_OUT).map((e) => e.state), ["recheck"]);
  assert.strictEqual(K.classify(s, [{ path: T_OUT, detail: "timeout-at-base" }]).rc, 0);
  assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", "baseline-auto-accepted"]);
  assert.deepStrictEqual(K.acceptsOf(s, T_OUT).map((e) => [e.state, e.detail]), [["valid", "timeout-at-base"]], "the new row is the one recorded");
});
caseEnd();

// mixed(fail, unrun) - one run in which some tests failed and others lacked a runtime.
function mixed(label, fail, unrun) {
  const s = K.session(label);
  s.run([...fail, ...unrun], { fail, unrun: unrun.map((p) => ({ path: p, missing: RUNTIME })), exits: exitsOf(fail, 1) });
  return s;
}

caseBegin("failure-and-unrunnable-are-accepted-in-turn", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("a block row next to an UNRUNNABLE: each is accepted on its own, the second completes", () => {
  const s = mixed("in-turn", [T_IN], [C]);
  assert.strictEqual(K.classify(s, [K.KINDS.block.spec]).rc, 1, "the block row waits for the user");
  K.userAccept(s);
  K.pendingOn(s, [], "the failure is accepted, the UNRUNNABLE is left");
  assert.deepStrictEqual(structuredClone(X.rt(s.sid).unrunnable_tests), [{ path: C, missing: RUNTIME }]);
  assert.strictEqual(X.rt(s.sid).unrunnable_count, 1);
  K.userAccept(s);
  assert.deepStrictEqual(K.verdict(s).slice(0, 2), ["complete", X.BLOCK_BASIS]);
  assert.deepStrictEqual([K.acceptsOf(s, T_IN).map((e) => e.kind), K.acceptsOf(s, C).map((e) => e.kind)], [["block"], ["unrunnable"]]);
});
caseEnd();

caseBegin("what-is-left-after-an-accept-is-named", "bin/workflow/lib/run-tests-baseline-evidence.js");
test("the accept is recorded and something is left: exit 1, one BASELINE_REMAINING line per factor", () => {
  const s = mixed("remaining", [T_OUT], [C, T_UND]);
  const r = K.classify(s, [K.KINDS.auto.spec]);
  assert.strictEqual(r.rc, 1, r.err);
  assert.strictEqual(status(s), "pending");
  assert.deepStrictEqual(K.acceptsOf(s, T_OUT).map((e) => e.state), ["valid"], "the accept is recorded");
  const lines = remaining(r);
  assert.strictEqual(lines.length, 2, r.err);
  for (const p of [C, T_UND]) assert.strictEqual(lines.filter((l) => l.includes(p)).length, 1, `one line names ${p}: ${r.err}`);
});
// An earlier unproven run counted FAIL=2 but named one test: its second failure can never be listed. The
// named test then fails in a run of its own, whose list is whole, so the judgment and the accept go through.
for (const kind of ["auto", "block"]) {
  test(`${kind}: the last known failure is accepted but another one was never named: pending, and named as left`, () => {
    const s = K.session(`unlisted-${kind}`);
    const p = K.KINDS[kind].path;
    s.run(["tests"], { fail: [T_IN, T_OUT], o: { failing: [p] }, exits: exitsOf([p], 1) });
    s.run([p], K.failRes(p));
    const f = K.failingList(s);
    assert.deepStrictEqual([f.rc, f.out.split("\n").includes(p)], [0, true], `fixture: the judgment is reachable: ${f.err}`);
    const r = K.classify(s, [K.KINDS[kind].spec]);
    assert.strictEqual(r.rc, 1, r.err);
    if (kind === "block") K.userAccept(s);
    else assert.ok(remaining(r).length >= 1, `the unknown is named as left: ${r.err}`);
    assert.deepStrictEqual(K.acceptsOf(s, p).map((e) => e.state), ["valid"], "the accept is recorded");
    K.pendingOn(s, [], "no known failure is left, the step still waits");
    assert.ok((X.rt(s.sid).run_parts_open || []).length > 0, "run_parts_open names the unknown");
  });
}
test("a classification that misses a failure records no accept and prints no BASELINE_REMAINING", () => {
  const s = mixed("partial", [T_OUT, T_IN], [C]);
  const r = K.classify(s, [K.KINDS.auto.spec]);
  assert.strictEqual(r.rc, 1, r.err);
  assert.deepStrictEqual([remaining(r), K.acceptsOf(s, T_OUT)], [[], []]);
  K.pendingOn(s, [T_IN, T_OUT], "both are open");
});
test("an unaccepted block row records no accept for any row and prints no BASELINE_REMAINING", () => {
  const s = mixed("block-row", [T_OUT, T_IN], [C]);
  const r = K.classify(s, [K.KINDS.auto.spec, K.KINDS.block.spec]);
  assert.strictEqual(r.rc, 1, r.err);
  assert.deepStrictEqual([remaining(r), K.acceptsOf(s, T_OUT)], [[], []]);
  K.pendingOn(s, [T_IN, T_OUT], "both are open");
});
caseEnd();

const hit = (id) => `worktree-change ${id} tree=/x kind=tracked paths=a.txt`;

caseBegin("rerun-list-names-every-rerunnable-test", "bin/workflow/lib/run-tests-baseline-evidence/rerun-list.js");
test("failing, UNRUNNABLE and HIT tests are listed once each", () => {
  const s = K.session("list");
  s.run([T_IN, T_OUT, C], { fail: [T_IN], unrun: [{ path: C, missing: RUNTIME }], pass: [T_OUT], hits: [hit(T_IN), hit(T_OUT)], exits: { [T_IN]: 1 } });
  const r = rerunList(s);
  assert.deepStrictEqual([r.rc, listed(r)], [0, [C, T_IN, T_OUT].sort()], r.err);
});
test("an UNRUNNABLE left alone after an unrelated pass is listed", () => {
  const s = K.session("list-unrun");
  s.run([T_IN], K.unrunRes(T_IN));
  s.run([C], { pass: [C] });
  const r = rerunList(s);
  assert.deepStrictEqual([r.rc, listed(r)], [0, [T_IN]], r.err);
});
test("a failing test whose file is gone is left out while another one remains", () => {
  const s = K.session("list-gone");
  s.run([T_IN, T_OUT], { fail: [T_IN, T_OUT], exits: exitsOf([T_IN, T_OUT], 1) });
  remove(s, T_OUT);
  const r = rerunList(s);
  assert.deepStrictEqual([r.rc, listed(r)], [0, [T_IN]], r.err);
});
caseEnd();

caseBegin("rerun-list-full-run-needed", "bin/workflow/lib/run-tests-baseline-evidence/rerun-list.js");
for (const [label, act] of [
  ["an unknown run whose failures are not all named", (s) => s.run(["tests"], { fail: [T_IN, T_OUT], o: { failing: [T_IN] } })],
  ["a HIT that names no test", (s) => s.run([T_IN], { fail: [T_IN], hits: ["worktree-change tree=/x kind=tracked paths=a.txt"] })],
  ["a HIT whose test file is gone", (s) => { s.run([T_IN, T_OUT], { fail: [T_IN], pass: [T_OUT], hits: [hit(T_OUT)] }); remove(s, T_OUT); }],
  ["a truncated window", (s) => {
    s.run([T_IN], K.failRes(T_IN));
    K.annotate(s, "run_parts", X.rt(s.sid).run_parts.map((p) => Object.assign({}, p, { truncated: true })));
    s.run([C], { pass: [C] });
  }],
]) {
  test(`${label}: exit 9, no list`, () => {
    const s = K.session("full");
    act(s);
    const r = rerunList(s);
    assert.deepStrictEqual([r.rc, r.out], [9, ""], r.err);
    assert.notStrictEqual(r.err.trim(), "", "stderr says why");
  });
}
caseEnd();

caseBegin("rerun-list-any-existing-test-needed", "bin/workflow/lib/run-tests-baseline-evidence/rerun-list.js");
for (const [label, act] of [
  ["a green run with an unproven selection", (s) => s.run(["tests"], { pass: [C] })],
  ["an unproven run whose only failing test is gone", (s) => { s.run(["tests"], { pass: [C], fail: [T_OUT] }); remove(s, T_OUT); }],
  ["a proven run whose failing tests are all gone", (s) => {
    s.run([T_IN, T_OUT], { fail: [T_IN, T_OUT], exits: exitsOf([T_IN, T_OUT], 1) });
    for (const p of [T_IN, T_OUT]) remove(s, p);
  }],
]) {
  test(`${label}: exit 11, never an empty list with exit 0`, () => {
    const s = K.session("any");
    act(s);
    const r = rerunList(s);
    assert.deepStrictEqual([r.rc, r.out], [11, ""], r.err);
    const advice = r.err.split(/(?<=[.;])\s+|\r?\n/).filter((x) => x.includes("test_args"));
    assert.ok(advice.some((x) => /\bexist/i.test(x) && /\b(one|1)\b/i.test(x)),
      `stderr says in one sentence to name at least one existing test in test_args: ${r.err}`);
    s.run([C], { pass: [C] });
    assert.strictEqual(status(s), "complete", "following it settles the step");
  });
}
caseEnd();
