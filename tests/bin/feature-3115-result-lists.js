#!/usr/bin/env node
"use strict";
// Tests: bin/worker-dispatch/workers/test-runner.js, bin/worker-dispatch/emit.js, hooks/lib/worker-outcome-contract.js
// Tags: TL2, bin, worker-dispatch, test-runner, dispatch-outcome, run-parts, table-driven, scope:issue-specific, issue-3115
// #3115: which tests were skipped or UNRUNNABLE travels from the runner's report lines through the outcome
// file into run_tests, so a skipped test never closes its own earlier failure.
// The runner is a stub printing the given report; the dispatcher, the outcome file and the hook are real.
// TL3 gap (what this test does NOT catch):
// - A live /run-tests session whose real run-all.sh prints the report.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("../lib/run-tests-outcome-fixture");

const TMP = F.setup("f3115-lists");
const D = require("../hooks/feature-2688-run-parts/drive");
const emit = require("../../bin/worker-dispatch/emit");
const contract = require("../../hooks/lib/worker-outcome-contract");

const { A, B, C } = D;
const RUNTIME = "Pester>=5.0";
const ENTRY = { renderer: "test-runner-yaml" };
const REPORT = path.join(TMP, "report.txt");

// checkout() - a copy of this checkout whose shared runner prints REPORT; its first line is the exit code.
let copy = null;
function checkout() {
  if (copy !== null) return copy;
  const dir = F.makeRepo("checkout", {
    "tests/run-all.sh": `#!/usr/bin/env bash\ntail -n +2 '${F.fwd(REPORT)}'\nexit "$(head -n 1 '${F.fwd(REPORT)}')"\n`,
  });
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(F.ROOT, d), path.join(dir, d), { recursive: true });
  copy = dir;
  return dir;
}

function target() {
  const cwd = D.repo();
  F.writeFiles(cwd, { ".agents.json": `${JSON.stringify({ tests: { dir: "tests", categorization: "flat", testHarness: "off", caseMarker: "off" } })}\n` });
  F.git(cwd, ["add", ".agents.json"]);
  F.git(cwd, ["commit", "-q", "-m", "settings"]);
  return cwd;
}

const counts = (c) => {
  const v = Object.assign({ pass: 0, fail: 0, skip: 0, unrunnable: 0 }, c);
  return `RUN_CONTRACT: PASS=${v.pass} FAIL=${v.fail} SKIP=${v.skip} EXECUTED=${v.pass + v.fail + v.skip} UNRUNNABLE=${v.unrunnable} TIMEOUT=0`;
};

// session(tag) -> dispatch(args, exit, lines): one real dispatch, its outcome read back, then ingested.
function session(tag) {
  const sid = D.session(tag);
  const cwd = target();
  let seq = 0;
  const dispatch = (args, exit, lines) => {
    const stem = `worker-test-runner-${++seq}`;
    fs.mkdirSync(F.controlDir(sid), { recursive: true });
    const payload = path.join(F.controlDir(sid), `${stem}.json`);
    fs.writeFileSync(payload, JSON.stringify({ cwd, timeout_seconds: 60, test_args: args }));
    fs.writeFileSync(REPORT, `${[String(exit), ...lines].join("\n")}\n`);
    const env = Object.assign({}, process.env);
    for (const n of ["AGENTS_MAIN_ROOT", "TEST_MAX_LANES_PER_HOST", "RUN_ALL_DEADLINE", "RUN_ALL_PROGRESS", "RUN_ALL_REAP"]) delete env[n];
    const r = spawnSync(process.execPath, [path.join(checkout(), "bin", "worker-dispatch.js"), "test-runner", cwd, payload],
      { encoding: "utf8", env, cwd: TMP, timeout: 120000, windowsHide: true });
    const file = path.join(F.controlDir(sid), `${stem}.outcome.json`);
    assert.ok(fs.existsSync(file), `fixture: the dispatcher wrote an outcome: ${r.stdout}${r.stderr}`);
    const outcome = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.notStrictEqual(outcome.status, "runner-error", `fixture: the stub ran: ${r.stdout}${r.stderr}`);
    F.hook(sid, "git status", 0, "");
    assert.ok(F.isIngested(sid, stem), "fixture: the outcome was ingested");
    return outcome.worker_result;
  };
  return { sid, cwd, dispatch };
}
const verdict = (s) => [F.runTests(s.sid).status, D.failing(s.sid) || []];

// [report line, skipped path, unrunnable item]
const LINES = [
  [`SKIP: ${A}`, A],
  [`UNRUNNABLE: ${B} (missing: ${RUNTIME})`, undefined, { path: B, missing: RUNTIME }],
  [`UNRUNNABLE: ${C} (missing: test file)`, undefined, { path: C, missing: "test file" }],
  ["SKIP:"],
  ["SKIP: "],
  ["  SKIP: tests/hooks/indented.js"],
  ["| SKIP: tests/hooks/child.js"],
  ["see SKIP: tests/hooks/mid-line.js"],
  ["skip: tests/hooks/lower.js"],
  ["SKIP tests/hooks/case.js::one"],
  ["UNRUNNABLE: tests/hooks/no-label.js"],
  ["UNRUNNABLE: tests/hooks/empty-label.js (missing: )"],
  ["UNRUNNABLE:  (missing: uv)"],
  ["| UNRUNNABLE: tests/hooks/child.js (missing: uv)"],
];

caseBegin("report-lines-reach-the-outcome", "bin/worker-dispatch/workers/test-runner.js");
test("only the runner's own SKIP and UNRUNNABLE lines are listed", () => {
  const s = session("lines");
  const wr = s.dispatch([A, B, C], 77, [...LINES.map((l) => l[0]), counts({ skip: 1, unrunnable: 2 })]);
  assert.deepStrictEqual(wr.skipped_tests, LINES.map((l) => l[1]).filter(Boolean));
  assert.deepStrictEqual(wr.unrunnable_tests, LINES.map((l) => l[2]).filter(Boolean));
});
test("a child's SKIP reason or SKIP path is not listed, and the earlier failure closes", () => {
  const s = session("child-skip");
  s.dispatch([A], 1, [`FAIL: ${A} (exit 1)`, counts({ fail: 1 })]);
  const wr = s.dispatch([A, B], 0, ["SKIP: no docker", "SKIP: tests/x.sh", `PASS: ${A}`, `SKIP: ${B}`, `SKIP ${B}::main`, counts({ pass: 1, skip: 1 })]);
  assert.deepStrictEqual(wr.skipped_tests, [B]);
  assert.deepStrictEqual(structuredClone(F.runTests(s.sid).run_parts.at(-1).passed), [A]);
  assert.deepStrictEqual(verdict(s), ["complete", []]);
});
test("the UNRUNNABLE test and its missing runtime are recorded", () => {
  const s = session("unrun");
  s.dispatch([A, B], 0, [`PASS: ${A}`, `UNRUNNABLE: ${B} (missing: ${RUNTIME})`, `Missing runtimes: ${RUNTIME} (1 file)`, counts({ pass: 1, unrunnable: 1 })]);
  assert.deepStrictEqual(structuredClone(F.runTests(s.sid).unrunnable_tests), [{ path: B, missing: RUNTIME }]);
  assert.strictEqual(F.runTests(s.sid).status, "pending");
});
for (const [label, lines, want] of [
  ["the failed test is SKIP: still failing", [`SKIP: ${A}`, `PASS: ${B}`], ["pending", [A]]],
  ["the failed test passes, another is SKIP: closed", [`PASS: ${A}`, `SKIP: ${B}`], ["complete", []]],
  ["the other test's path is written with ./: still matched", [`PASS: ${A}`, `SKIP: ./${B}`], ["complete", []]],
  ["the SKIP line is missing: nothing is proven", [`PASS: ${A}`], ["pending", [A]]],
]) {
  test(`a failed run, then a partial run with SKIP=1: ${label}`, () => {
    const s = session("skip");
    s.dispatch([A], 1, [`FAIL: ${A} (exit 1)`, counts({ fail: 1 })]);
    assert.deepStrictEqual(verdict(s), ["pending", [A]], "fixture: the failure is recorded");
    s.dispatch([A, B], 0, [...lines, counts({ pass: 1, skip: 1 })]);
    assert.deepStrictEqual(verdict(s), want);
  });
}
caseEnd();

const LISTS = { skipped_tests: [A], unrunnable_tests: [{ path: B, missing: RUNTIME }] };
// outcomeWith(extra) - a valid outcome record plus the given worker_result keys.
const outcomeWith = (extra) => ({
  schema_version: 1, worker: "test-runner", stem: "worker-test-runner-1", session_id: "s-3115", payload_sha256: "a".repeat(64),
  cwd: "/repo", status: "unrunnable", exit_code: 77, duration_ms: 1000,
  worker_result: Object.assign({
    run_contract: { pass: 0, fail: 0, skip: 1, executed: 1, unrunnable: 1, timeout: 0 },
    failing_tests: [], log_tail: ["line"], summary: "fixture",
  }, extra),
});
const pick = (wr) => ({ skipped_tests: wr.skipped_tests, unrunnable_tests: wr.unrunnable_tests });

caseBegin("lists-survive-the-outcome-round-trip", "bin/worker-dispatch/emit.js");
test("outcome -> result -> outcome keeps both lists", () => {
  const again = emit.outcomeFields(ENTRY, emit.resultFromOutcome(outcomeWith(LISTS)));
  assert.deepStrictEqual(pick(again.worker_result), LISTS);
});
test("an outcome without the lists stays without them", () => {
  const again = emit.outcomeFields(ENTRY, emit.resultFromOutcome(outcomeWith({})));
  assert.deepStrictEqual(pick(again.worker_result), { skipped_tests: undefined, unrunnable_tests: undefined });
});
test("the printed YAML does not change with the lists", () => {
  const yaml = (extra) => emit.render(ENTRY, emit.resultFromOutcome(outcomeWith(extra)));
  assert.strictEqual(yaml(LISTS), yaml({}));
});
caseEnd();

caseBegin("contract-judges-the-lists", "hooks/lib/worker-outcome-contract.js");
test("well-formed lists are accepted and kept", () => {
  for (const lists of [LISTS, { skipped_tests: [], unrunnable_tests: [] }]) {
    const v = contract.validateOutcome(outcomeWith(lists));
    assert.strictEqual(v.ok, true, v.reason);
    assert.deepStrictEqual(pick(v.outcome.worker_result), lists);
  }
});
test("the lists are optional: an outcome of an older worker is still valid", () => {
  const v = contract.validateOutcome(outcomeWith({}));
  assert.strictEqual(v.ok, true, v.reason);
  assert.strictEqual(contract.SCHEMA_VERSION, 1);
});
for (const [label, key, value] of [
  ["a string", "skipped_tests", A],
  ["null", "skipped_tests", null],
  ["an object", "skipped_tests", { 0: A }],
  ["a number inside", "skipped_tests", [A, 1]],
  ["a string", "unrunnable_tests", B],
  ["null", "unrunnable_tests", null],
  ["an object", "unrunnable_tests", { path: B, missing: RUNTIME }],
  ["a bare path inside", "unrunnable_tests", [B]],
  ["null inside", "unrunnable_tests", [null]],
  ["an item without missing", "unrunnable_tests", [{ path: B }]],
  ["an item without path", "unrunnable_tests", [{ missing: RUNTIME }]],
  ["an item whose path is a number", "unrunnable_tests", [{ path: 1, missing: RUNTIME }]],
  ["an item whose missing is a list", "unrunnable_tests", [{ path: B, missing: [RUNTIME] }]],
]) {
  test(`${key} as ${label} breaks the contract and is named`, () => {
    const v = contract.validateOutcome(outcomeWith({ [key]: value }));
    assert.strictEqual(v.ok, false, JSON.stringify(v));
    assert.ok(v.reason.includes(`worker_result.${key}`), v.reason);
  });
}
caseEnd();

caseBegin("outcome-without-lists-proves-nothing-about-skips", "hooks/lib/worker-outcome-contract.js");
for (const [label, extra, want] of [
  ["SKIP=1 and no list: the failure stays", { skip: 1 }, ["pending", [A]]],
  ["UNRUNNABLE=1 and no list: the failure stays", { unrunnable: 1 }, ["pending", [A]]],
  ["SKIP=0: nothing is unknown, the pass closes it", { pass: 2 }, ["complete", []]],
]) {
  test(`a failed run, then an older worker's outcome with ${label}`, () => {
    const sid = D.session("old");
    const cwd = D.repo();
    D.dispatch(sid, cwd, 1, [A], { fail: 1 }, [A]);
    D.dispatch(sid, cwd, 2, [A, B], Object.assign({ pass: 1 }, extra));
    assert.deepStrictEqual(verdict({ sid }), want);
  });
}
caseEnd();
