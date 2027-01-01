"use strict";
// Tests: skills/run-tests/scripts/run-tests-driver/split.js
// Tags: TL2, run-tests, skill-driver, run-parts, fixture, scope:issue-specific, issue-3331
// #3331 kit: the driver and the real hook take turns. turn() leaves the outcome of the dispatch the driver
// printed, lets the hook take it in, and passes its status to the driver. No case markers here.
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { H, notDone } = require("../feature-3331-drivers-workflow/kit");
const { makeRunTests } = require("../feature-3331-drivers-workflow/run-tests-kit");
const F = require("../../lib/run-tests-outcome-fixture");
const { outcomeArgs } = require("../../hooks/feature-2688-run-parts/route");
const { writeAbandoned } = require("../../../hooks/workflow-state/dispatch-abandon");
const { isGrantable } = require("../../../hooks/workflow-state/dispatch-settlement");
const { handle } = require("../../../hooks/workflow-mark/run-tests-accept-handler");
const { handle: handleReset } = require("../../../hooks/workflow-mark/reset-handler");
const { workers } = require("../../../hooks/lib/worker-dispatch-registry");

const SPEC = workers["test-runner"].payloadSpec;
const ITEMS = SPEC.test_args.maxItems;
const CHARS = SPEC.test_args.maxCommandLineChars;
const POOL = 2 * ITEMS + 40;
// short(n): a test path of few characters. long(n): one with spaces, so that the characters run out first.
const short = (n) => `tests/bin/t-${n}.js`;
const long = (n) => `tests/bin/a long name ${"x".repeat(75)} ${100 + n}.js`;
const range = (from, to, name = short) => Array.from({ length: to - from }, (_, i) => name(from + i));
const costOf = (list) => list.reduce((n, s) => n + (/[ \t"]/.test(s) ? 2 * s.length + 3 : s.length + 1), 0);

// What a run of `tests` left: every test passed, those of `bad` were the exception.
const passed = (tests) => ({ pass: tests });
const but = (key, bad, o) => (tests) => ({ pass: tests.filter((t) => !bad.includes(t)), [key]: key === "unrun" ? bad.map((p) => ({ path: p, missing: "pwsh" })) : bad, o });
const unrunnable = (...bad) => but("unrun", bad);
const failed = (...bad) => but("fail", bad);
const skipped = (tests) => ({ skip: tests, o: { status: "skip", exitCode: 77 } });

module.exports = function makeSplit() {
  const K = makeRunTests();
  const { W, call, tier1 } = K;
  const files = Object.fromEntries([...range(0, POOL), ...range(0, 200, long)].map((p) => [p, "fixture\n"]));
  const { dir } = K.started(files, short(0));
  // The test files belong to the base, so that the change under test stays one file.
  fs.writeFileSync(path.join(dir, "changed.js"), "fixture\n");
  W.git(dir, "add", "-A");
  W.git(dir, "commit", "-q", "-m", "the change under test");
  K.stubs.base.set({ stdout: `base=${W.git(dir, "rev-parse", "HEAD~1").trim()}\nbase_is_head=false\n` });
  const env = { RUN_TL3: "off" };
  let clock = 0;

  const begin = () => ({ sid: W.session("run_tests"), dir });
  // select(s, tests, added): start and select as one selection, whatever was selected before.
  function select(s, tests, added = []) {
    tier1(dir, ...tests);
    H.assertAction(call(s, "start"), "judge");
    return call(s, "select", { input: { tests: added } });
  }
  const selected = (tests) => {
    const s = begin();
    return { s, r: select(s, tests) };
  };
  const stamp = (sid, stem) => {
    clock = Math.max(Date.now() / 1000, clock + 0.01);
    fs.utimesSync(path.join(W.controlDir(sid), `${stem}.dispatched`), clock, clock);
  };

  // leave(s, file, payload, resOf): the dispatch of `file`; its outcome is there unless resOf is null.
  function leave(s, file, payload, resOf) {
    const bytes = fs.readFileSync(file);
    const stem = path.basename(file, ".json");
    const marked = path.join(W.controlDir(s.sid), stem);
    if (resOf === null) {
      fs.writeFileSync(`${marked}.dispatched`, "{}\n");
      stamp(s.sid, stem);
      return { stem, status: "absent" };
    }
    const args = outcomeArgs(payload.cwd, /-(\d+)$/.exec(stem)[1], payload.test_args, resOf(payload.test_args || []));
    F.placeOutcome(s.sid, args);
    fs.writeFileSync(file, bytes);
    const outcome = JSON.parse(fs.readFileSync(`${marked}.outcome.json`, "utf8"));
    outcome.payload_sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    fs.writeFileSync(`${marked}.outcome.json`, `${JSON.stringify(outcome)}\n`);
    stamp(s.sid, stem);
    return { stem, status: outcome.status };
  }
  const ingest = (s) => F.hook(s.sid, "git status", 0, "");
  // work(s, r, resOf) -> {tests, payload, file, stem, status, grantable} of the one dispatch r printed.
  function work(s, r, resOf = passed) {
    H.assertAction(r, "run");
    const d = K.dispatched(r);
    const left = leave(s, d.file, d.payload, resOf);
    const grantable = isGrantable({ sessionId: s.sid, worker: "test-runner", stem: left.stem });
    ingest(s);
    if (resOf !== null) assert.ok(F.isIngested(s.sid, left.stem), `fixture: ${left.stem} was not ingested`);
    return Object.assign(left, { tests: d.payload.test_args, payload: d.payload, file: d.file, grantable });
  }
  const settle = (s, status) => call(s, "settle", { result: status });
  // turn(s, r, resOf) -> the driver's answer to the status of that dispatch; `done` is what was dispatched.
  function turn(s, r, resOf) {
    const done = work(s, r, resOf);
    return Object.assign(settle(s, done.status), { done });
  }
  // outside(s, tests, resOf): a run of these tests that this driver did not dispatch.
  let extra = 900;
  function outside(s, tests, resOf = passed) {
    const stem = F.placeOutcome(s.sid, outcomeArgs(H.fwd(dir), ++extra, tests, resOf(tests)));
    stamp(s.sid, stem);
    ingest(s);
    assert.ok(F.isIngested(s.sid, stem), `fixture: ${stem} was not ingested`);
  }
  const abandon = (s, stem) => assert.ok(writeAbandoned(W.controlDir(s.sid), stem, "fixture"));

  const entry = (s) => F.runTests(s.sid);
  const record = (s) => (entry(s).run_parts || []).filter((e) => e.kind === "unrun");
  const recorded = (s) => record(s).flatMap((e) => e.tests).sort();
  const payloads = (s) => (fs.existsSync(W.controlDir(s.sid)) ? fs.readdirSync(W.controlDir(s.sid)) : []).filter((n) => /^worker-test-runner-\d+\.json$/.test(n)).sort();

  // Guidance. bare(r): the steps that repeat the last dispatch with no input. listed(s, r): the paths that the
  // printed rerun-list command gives. named(r): an existing test the answer names itself.
  const bare = (r) => r.steps.filter((t) => /--at dispatch\b/.test(t) && !/--at dispatch\b.*--input/.test(t));
  function listed(s, r) {
    const command = r.steps.map((t) => /node \S*run-tests-baseline-evidence\S* rerun-list --session \S+/.exec(t)).filter(Boolean)[0];
    assert.ok(command, `no rerun-list command\n${r.show}`);
    assert.ok(r.steps.some((t) => /--at dispatch\b.*--input/.test(t)), `the list has no dispatch to go to\n${r.show}`);
    assert.deepStrictEqual(bare(r), [], r.show);
    const got = W.runPrinted(command[0], { root: K.run.root, cwd: dir });
    assert.strictEqual(got.code, 0, got.show);
    return got.lines;
  }
  const again = (s, input) => call(s, "dispatch", input ? { input } : {});
  const retry = (s, r) => again(s, { tests: listed(s, r) });
  const named = (r) => (r.out.match(/tests\/bin\/t-\d+\.js/g) || []).find((p) => fs.existsSync(path.join(dir, p)));
  // accept(s, r): the accept the answer prints, answered by the user with a reason. -> what refused it, or "".
  function accept(s, r) {
    const form = /echo "<<WORKFLOW_\w*UNRUNNABLE_ACCEPTED\w*: step=run_tests kind=[\w-]+ <reason>>>"/.exec(r.out);
    assert.ok(form, `no accept printed\n${r.show}`);
    const refused = [];
    handle({ cmd: form[0].replace("<reason>", "fixture runtime is not available here"), sessionId: s.sid, repoCwd: dir, toolCwd: dir,
      pushMessage() {}, pushUnapplied: (m) => refused.push(String(m)), signalFatal: (m) => refused.push(String(m)) });
    return refused.join("\n");
  }
  // reset(s): what the hook writes once the user approved a reset of run_tests.
  function reset(s) {
    const refused = [];
    handleReset({ cmd: 'echo "<<WORKFLOW_RESET_FROM_run_tests: fixture reset>>"', sessionId: s.sid, repoCwd: dir, toolCwd: dir,
      pushMessage() {}, pushUnapplied: (m) => refused.push(String(m)) });
    assert.deepStrictEqual(refused, [], "fixture: the reset was refused");
  }

  const SETTLES = (r) => r.runs.some((c) => /--advance\b.*run_tests.*--complete/.test(c));
  const BASELINE = (r) => r.runs.some((c) => c.includes("run-tests-baseline"));
  // middle(r, ...numbers): the next split is dispatched, its numbers are on one line, and the step is left alone.
  function middle(r, ...numbers) {
    H.assertAction(r, "run");
    notDone(r);
    assert.ok(!r.out.includes("MARK_STEP_run_tests_pending") && !BASELINE(r), `a split on the way settles nothing\n${r.show}`);
    const has = (l) => numbers.every((n) => (l.match(/\d+/g) || []).includes(String(n)));
    assert.ok(r.lines.some(has), `no line says ${numbers.join(" / ")}\n${r.show}`);
  }
  // complete(s, r): the last answer completes the step when its command runs; waiting(s, label): it is not complete.
  function complete(s, r) {
    H.assertAction(r, "run");
    assert.ok(SETTLES(r), r.show);
    K.play(r, { cwd: dir, env });
    assert.deepStrictEqual([entry(s).status, recorded(s)], ["complete", []], r.show);
  }
  const waiting = (s, label) => assert.strictEqual(entry(s).status, "pending", label);
  // blockedAsIs(s, point): the call is blocked and neither the state nor the payloads move.
  function blockedAsIs(s, point) {
    const before = [W.workflowSteps(s.sid), payloads(s)];
    const r = point();
    H.assertHalt(r, "blocked");
    assert.deepStrictEqual([W.workflowSteps(s.sid), payloads(s)], before, r.show);
    return r;
  }
  // toStart(s, r): the rest of the split is dropped and the reader is sent to a new selection.
  function toStart(r) {
    assert.ok(r.steps.some((t) => /--at start\b/.test(t)), r.show);
    assert.ok(!r.runs.some((c) => c.includes("worker-dispatch")), r.show);
  }

  return Object.assign({}, K, {
    dir, begin, select, selected, work, turn, settle, outside, ingest, abandon, leave, entry, record, recorded, payloads, bare, listed,
    again, retry, named, accept, reset, SETTLES, BASELINE, middle, complete, waiting, blockedAsIs, toStart,
  });
};
Object.assign(module.exports, { H, F, SPEC, ITEMS, CHARS, short, long, range, costOf, passed, unrunnable, failed, skipped });
