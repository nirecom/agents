#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/test-result-lists.js, hooks/lib/test-file-gone.js, hooks/workflow-run-tests/run-parts.js, hooks/workflow-run-tests/part-merge.js, hooks/workflow-run-tests/apply-parts.js, hooks/workflow-run-tests/open-factors.js
// Tags: TL2, hooks, run-tests, run-parts, dispatch-outcome, late-dispatch, scope:issue-specific, issue-3115
// #3115: what a partial run records about skipped, UNRUNNABLE and deleted tests, and what it may close.
// TL3 gap (what this test does NOT catch):
// - A live /run-tests session whose real run-all.sh and worker write these results.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("../lib/run-tests-outcome-fixture");

const TMP = F.setup("f3115-recording");
process.env.DEFAULT_BRANCHES = "main,master";
const D = require("./feature-2688-run-parts/drive");
const R = require("./feature-2688-run-parts/route");
const { parseResultLists } = require("../../hooks/lib/test-result-lists");
const { isTestFileGone } = require("../../hooks/lib/test-file-gone");
const { RESET_EXIT, ANY_TEST_EXIT, factorLines } = require("../../hooks/workflow-run-tests/open-factors");

const RUNTIME = "uv";
const NO_REASON = "no docker";
const HIT = (p) => `worktree-change ${p} tree=/x kind=tracked paths=a.txt`;
const verdict = (r) => [F.runTests(r.sid).status, D.failing(r.sid) || []];
const lastPart = (r) => F.runTests(r.sid).run_parts.at(-1);
const remove = (r, rel) => fs.rmSync(path.join(r.cwd, rel));
const rerunList = (r) => F.run("bin/workflow/run-tests-baseline-evidence", ["rerun-list", "--session", r.sid]);
// The Git Bash spelling of a native path; the path itself where there is no such spelling.
const posixForm = (p) => (process.platform === "win32" ? F.fwd(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`) : p);

caseBegin("child-skip-lines-stay-out-of-the-skip-list", "hooks/lib/test-result-lists.js");
for (const [label, lines, want] of [
  ["a child's reason", [`SKIP: ${D.A}`, `SKIP ${D.A}::main`, `SKIP: ${NO_REASON}`], [D.A]],
  ["a child's reason, no case line anywhere", [`SKIP: ${NO_REASON}`, `SKIP: ${D.A}`], [D.A]],
  ["a child's test path", ["SKIP: tests/x.sh", `PASS: ${D.B}`, `SKIP: ${D.A}`, `SKIP ${D.A}::main`], [D.A]],
  ["a child's test path before another file's case line", ["SKIP: tests/x.sh", `PASS ${D.B}::one`, `SKIP: ${D.A}`, `SKIP ${D.A}::main`], [D.A]],
]) {
  test(`only the runner's own SKIP is listed: ${label}`, () => {
    assert.deepStrictEqual(parseResultLists(lines.join("\n")).skipped, want);
  });
}
test("stdout route: a child's SKIP lines keep the passed list, and the earlier failure closes", () => {
  const r = R.route("stdout");
  r.run([r.A], { fail: [r.A] });
  assert.deepStrictEqual(verdict(r), ["pending", [r.A]], "fixture: A failed");
  const lines = [`SKIP: ${NO_REASON}`, "SKIP: tests/x.sh", `PASS: ${r.A}`, `PASS ${r.A}::one`, `SKIP: ${r.B}`, `SKIP ${r.B}::main`,
    "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=1 EXECUTED=2 UNRUNNABLE=0 TIMEOUT=0"];
  F.hook(r.sid, `bash ${F.ROOT_FWD}/tests/run-all.sh ${r.A} ${r.B}`, 0, `${lines.join("\n")}\n`, F.ROOT_FWD);
  assert.deepStrictEqual(structuredClone(lastPart(r).passed), [r.A]);
  assert.deepStrictEqual(verdict(r), ["complete", []]);
});
caseEnd();

caseBegin("skip-reason-in-a-worker-list-is-not-a-test", "hooks/workflow-run-tests/run-parts.js");
test("worker route: a SKIP reason in the list keeps the passed list, and the earlier failure closes", () => {
  const r = R.route("dispatch");
  r.run([r.A], { fail: [r.A] });
  r.run([r.A, r.B], { pass: [r.A], skip: [r.B], o: { skipped: [NO_REASON, r.B] } });
  assert.deepStrictEqual(structuredClone(lastPart(r).passed), [r.A]);
  assert.deepStrictEqual(verdict(r), ["complete", []]);
});
test("worker route: a list that names no skipped test proves nothing", () => {
  const r = R.route("dispatch");
  r.run([r.A], { fail: [r.A] });
  r.run([r.A, r.B], { pass: [r.A], skip: [r.B], o: { skipped: [NO_REASON] } });
  assert.strictEqual(lastPart(r).passed, null);
  assert.deepStrictEqual(verdict(r), ["pending", [r.A]]);
});
caseEnd();

caseBegin("late-all-skip-run-keeps-complete", "hooks/workflow-run-tests/apply-parts.js");
const lateSkip = (status) => {
  const r = R.route("dispatch");
  r.run([r.A], { pass: [r.A] });
  const before = structuredClone(F.runTests(r.sid));
  assert.strictEqual(before.status, "complete", "fixture: complete");
  r.late(1, [r.B], { skip: [r.B], o: { status, exitCode: 77 } });
  return { r, before };
};
test("a late run whose tests were all SKIP only adds its part", () => {
  const { r, before } = lateSkip("skip");
  const { run_parts: parts, ...rest } = structuredClone(F.runTests(r.sid));
  const { run_parts: partsBefore, ...restBefore } = before;
  assert.deepStrictEqual(parts.slice(0, -1), partsBefore, "earlier parts are untouched");
  assert.deepStrictEqual([parts.length, parts.at(-1).late, parts.at(-1).selection], [partsBefore.length + 1, true, [r.B]]);
  assert.deepStrictEqual(rest, restBefore, "nothing else changed");
});
for (const word of ["fail", "runner-error"]) {
  test(`the same counts with the worker's word ${word}: pending`, () => {
    const { r } = lateSkip(word);
    assert.strictEqual(F.runTests(r.sid).status, "pending");
  });
}
caseEnd();

caseBegin("unknown-selection-closes-no-hit", "hooks/workflow-run-tests/part-merge.js");
for (const [label, res] of [["the HIT's test failed", (r) => ({ fail: [r.A] })], ["a pass", (r) => ({ pass: [r.A] })]]) {
  test(`a run with an unknown selection leaves an earlier HIT open: ${label}`, () => {
    const r = R.route("dispatch");
    r.run([r.A], { pass: [r.A], hits: [HIT(r.A)] });
    assert.strictEqual(F.runTests(r.sid).hit_count, 1, "fixture: the HIT is recorded");
    r.run([r.A, "README.md"], res(r));
    assert.strictEqual(lastPart(r).selection, "unknown", "fixture: the selection cannot be proven");
    assert.deepStrictEqual([F.runTests(r.sid).status, F.runTests(r.sid).hit_count], ["pending", 1]);
  });
}
caseEnd();

caseBegin("deleted-test-is-gone-under-any-root-spelling", "hooks/lib/test-file-gone.js");
test("only a missing file under an existing root is gone", () => {
  const dir = path.join(TMP, "gone");
  F.writeFiles(dir, { [D.A]: "\n" });
  for (const root of [dir, F.fwd(dir), posixForm(dir)]) {
    assert.deepStrictEqual([isTestFileGone(root, D.A), isTestFileGone(root, D.B)], [false, true], root);
  }
  const noRoot = path.join(TMP, "no-such-root");
  for (const root of [noRoot, posixForm(noRoot), "", null]) assert.strictEqual(isTestFileGone(root, D.A), false, `root ${root}`);
});
test("a root written /c/...: the deleted test leaves rerun-list, and the next run closes it", () => {
  const r = R.route("dispatch");
  const cwd = posixForm(r.cwd);
  R.place(r.sid, cwd, 1, [r.A, r.B], { fail: [r.A, r.B] });
  assert.deepStrictEqual(verdict(r), ["pending", [r.A, r.B]], "fixture: both failed");
  assert.strictEqual(lastPart(r).root, cwd, "fixture: the root is recorded as given");
  assert.strictEqual(rerunList(r).stdout, `${r.A}\n${r.B}\n`, "control: both files exist");
  remove(r, r.A);
  assert.strictEqual(rerunList(r).stdout, `${r.B}\n`);
  R.place(r.sid, cwd, 2, [r.B], { pass: [r.B] });
  assert.deepStrictEqual(verdict(r), ["complete", []]);
});
test("a run whose root no longer exists closes no failure of another test", () => {
  const r = R.route("dispatch");
  r.run([r.A], { fail: [r.A] });
  R.place(r.sid, F.fwd(path.join(TMP, "no-such-root")), 200, [r.B], { pass: [r.B] });
  assert.deepStrictEqual(verdict(r), ["pending", [r.A]]);
});
caseEnd();

caseBegin("unnamed-unrunnable-closes-without-its-deleted-test", "hooks/workflow-run-tests/part-merge.js");
const unnamed = () => {
  const r = R.route("dispatch");
  r.run([r.A, r.B], { unrun: [r.A, r.B].map((p) => ({ path: p, missing: RUNTIME })), o: { unrunnableTests: undefined } });
  assert.strictEqual(lastPart(r).unrunnable_tests, null, "fixture: the UNRUNNABLE tests are not named");
  return r;
};
test("one of the two tests is deleted: a clean run of the other closes the shortage", () => {
  const r = unnamed();
  remove(r, r.A);
  r.run([r.C], { pass: [r.C] });
  assert.strictEqual(F.runTests(r.sid).status, "pending", "the test that is left did not run");
  r.run([r.B], { pass: [r.B] });
  assert.strictEqual(F.runTests(r.sid).status, "complete");
});
test("neither test is deleted: a clean run of one leaves the shortage open", () => {
  const r = unnamed();
  r.run([r.B], { pass: [r.B] });
  assert.strictEqual(F.runTests(r.sid).status, "pending");
});
test("both tests are deleted: a clean run of any other test closes the shortage", () => {
  const r = unnamed();
  for (const p of [r.A, r.B]) remove(r, p);
  r.run([r.C], { pass: [r.C] });
  assert.strictEqual(F.runTests(r.sid).status, "complete");
});
caseEnd();

caseBegin("a-deleted-test-has-its-own-exit", "hooks/workflow-run-tests/open-factors.js");
for (const [label, factor, exit] of [
  ["failure", { kind: "failure", seq: 1, path: D.A }, ANY_TEST_EXIT],
  ["HIT", { kind: "hit", seq: 1, path: D.A }, RESET_EXIT],
  ["missing test file", { kind: "unrunnable", seq: 1, path: D.A, missing: "test file" }, ANY_TEST_EXIT],
  ["missing test file next to a runtime", { kind: "unrunnable", seq: 1, path: D.A, missing: `${RUNTIME}, test file` }, ANY_TEST_EXIT],
]) {
  test(`${label}: the exit for a removed test is offered`, () => {
    const [line] = factorLines([factor]);
    assert.ok(line.includes(exit), line);
  });
}
caseEnd();
