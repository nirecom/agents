#!/usr/bin/env node
"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/split.js, skills/run-tests/scripts/run-tests-driver/dispatch.js, skills/run-tests/scripts/run-tests-driver/settle.js, skills/run-tests/scripts/run-tests-driver/select.js
// Tags: TL2, run-tests, skill-driver, worker-dispatch, run-parts, path-normalize, scope:issue-specific, issue-3331
// #3331: a selection over the limits of one dispatch runs in parts, and completes only when every part ran.
// TL3 gap (what this test does NOT catch):
// - the real worker between the printed dispatch and its outcome, and the model that carries out the lines
// - the path form the real bin/select-tests.sh prints under another shell or mount table; its output is a stub here
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const makeSplit = require("./feature-3331-drivers-workflow-run-tests-split/kit");

const X = makeSplit();
after(X.W.cleanup);
const walk = require("./feature-3331-drivers-workflow-run-tests-split/walk-cases")(X);
const hold = require("./feature-3331-drivers-workflow-run-tests-split/hold-cases")(X);
const failure = require("./feature-3331-drivers-workflow-run-tests-split/failure-cases")(X);
for (const cases of [walk, hold, failure]) for (const group of Object.values(cases)) group();

// bin/select-tests.sh is a bash script, so under Git Bash it prints paths with the drive letter as the first segment.
// These cases come last: started() moves the stubs of the world to another repository.
const { H } = makeSplit;
const { stubs, call, started, dispatched } = X;
const WIN_ONLY = { skip: H.WIN ? false : "the drive-segment form exists only on win32" };
const RELS = ["tests/bin/a.js", "tests/hooks/b c.js"];
// Built at run time: C:/x -> the same path with the lower-case drive letter as its first segment.
const msys = (p) => H.fwd(p).replace(/^([A-Za-z]):/, (_m, d) => `${"/"}${d.toLowerCase()}`);
const offered = (r) => r.lines.filter((l) => l.startsWith("TIER1=")).map((l) => l.slice("TIER1=".length).replace(/^"|"$/g, ""));
// startWith(paths): a start whose selector prints these lines.
function startWith(paths) {
  const s = started();
  stubs.select.set({ stdout: paths(s.dir).map((p) => `${p}\n`).join("") });
  return { s, r: call(s, "start") };
}

caseBegin("select-reads-the-drive-segment-form", "skills/run-tests/scripts/run-tests-driver/select.js");
test("paths with the drive letter as first segment become repo-relative and reach the dispatch", WIN_ONLY, () => {
  const { s, r } = startWith((dir) => RELS.map((p) => msys(path.join(dir, p))));
  H.assertAction(r, "judge");
  assert.deepStrictEqual(offered(r), RELS, r.show);
  const next = call(s, "select", { input: { tests: [] } });
  assert.deepStrictEqual(dispatched(next).payload.test_args, RELS);
});
caseEnd();

caseBegin("select-does-not-double-an-addition-in-another-form", "skills/run-tests/scripts/run-tests-driver/select.js");
test("a Tier 2 addition that Tier 1 already holds is dispatched once", WIN_ONLY, () => {
  const { s } = startWith((dir) => [msys(path.join(dir, RELS[0]))]);
  const next = call(s, "select", { input: { tests: [RELS[0], RELS[1]] } });
  assert.deepStrictEqual(dispatched(next).payload.test_args, RELS);
});
caseEnd();

caseBegin("select-keeps-native-and-relative-forms", "skills/run-tests/scripts/run-tests-driver/select.js");
test("a native absolute path and a relative path are read as before", () => {
  const { r } = startWith((dir) => [H.fwd(path.join(dir, RELS[0])), path.join(dir, RELS[1]), "tests/bin/rel.js"]);
  H.assertAction(r, "judge");
  assert.deepStrictEqual(offered(r), [...RELS, "tests/bin/rel.js"], r.show);
});
caseEnd();

caseBegin("select-converts-nothing-off-windows", "skills/run-tests/scripts/run-tests-driver/select.js");
test("off win32 a one-letter first segment stays a directory name", { skip: H.WIN ? "off win32 only" : false }, () => {
  const foreign = `${"/"}c/x/tests/a.js`;
  const { s, r } = startWith(() => [foreign]);
  assert.deepStrictEqual(offered(r), [path.relative(s.dir, foreign)], r.show);
});
caseEnd();
