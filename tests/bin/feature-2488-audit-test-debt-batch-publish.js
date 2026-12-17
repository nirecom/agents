#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/batch.js, bin/lib/audit-test-debt/observed.js, bin/lib/audit-test-debt/run.js, bin/lib/audit-test-debt/lines.js, bin/lib/audit-test-debt/update.js, bin/lib/audit-test-debt/cli.js
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, maintenance-class, batch
// #2488 reopen — the test debt audit runs the suite in batches under a deadline, records only what it
// observed, and replaces only the observed ledger rows. The publish cases with a local bare origin live in
// ./feature-2488-audit-test-debt/publish-delta.js; the skip / observed.tsv and consecutive-run cases run from
// ./feature-2488-audit-test-debt-skip-observed.js and ./feature-2488-audit-test-debt-consecutive.js.
// TL3 gap: a 20 h run on a real test compute node and a real forge PR are not observed here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const LANES_SRC = fs.readFileSync(path.join(S.ROOT, "bin", "lib", "test-host-lanes.sh"), "utf8");
const shConst = (name) => Number(new RegExp(`^${name}=(\\d+)\\s*$`, "m").exec(LANES_SRC)[1]);

caseBegin("cli-file-timeout-bound", "bin/lib/audit-test-debt/cli.js");
test("cli: the largest --file-timeout plus one heartbeat stays strictly under the run-all wait cap", () => {
  const C = S.lib("cli");
  const cap = shConst("THL_RUN_ALL_CAP");
  const hb = shConst("THL_HEARTBEAT_DEFAULT");
  const bound = cap - hb - 1;
  assert.ok(bound + hb < cap, "the bound leaves the transition wait under the cap");
  const ok = C.parseArgs(["--file-timeout", String(bound)]);
  assert.ok(ok, `--file-timeout ${bound} is accepted`);
  assert.equal(ok.fileTimeout, bound);
  assert.equal(C.parseArgs(["--file-timeout", String(bound + 1)]), null, `--file-timeout ${bound + 1} is a usage error`);
  const err = [];
  assert.equal(C.main(["--file-timeout", String(bound + 1)], { out: () => {}, err: (l) => err.push(l) }), 2);
  assert.match(err.join("\n"), /--force/, "the usage names --force");
});
test("cli: the approved --file-timeout limit is 1739 (accepted) and 1740 exits 2", () => {
  const C = S.lib("cli");
  assert.equal(C.parseArgs(["--file-timeout", "1739"])?.fileTimeout, 1739);
  assert.equal(C.parseArgs(["--file-timeout", "1740"]), null);
  assert.equal(C.main(["--file-timeout", "1740"], { out: () => {}, err: () => {} }), 2);
});
test("cli: --force is accepted and sets force", () => {
  const o = S.lib("cli").parseArgs(["--force"]);
  assert.ok(o, "--force parses");
  assert.equal(o.force, true);
  assert.equal(S.lib("cli").parseArgs([]).force, false);
});
caseEnd();

const plist = (n, tag = "p") => Array.from({ length: n }, (_, i) => `tests/${tag}${String(i).padStart(4, "0")}.sh`);

caseBegin("batch-plan-order-split", "bin/lib/audit-test-debt/batch.js");
test("batch: parsePlan keeps the path column of the plan lines, in plan order", () => {
  const B = S.lib("batch");
  const text = "run-all: plan for 2 files\nplan\t1\t1\ttests/a.sh\tTL2\nplan\t2\t3\ttests/b/c.js\tTL3\nResults: none\n";
  assert.deepEqual(B.parsePlan(text), ["tests/a.sh", "tests/b/c.js"]);
});
// A plan row is exactly plan<TAB>idx<TAB>lane<TAB>path<TAB>tier. A malformed plan row throws: dropping it
// silently would leave a path out of every batch. A repeated path is kept once, at its first row.
const PLAN_CASES = [
  { name: "normal rows", input: "plan\t1\t1\ttests/a.sh\tTL2\nplan\t2\t3\ttests/b c/d.js\tTL3\n", want: ["tests/a.sh", "tests/b c/d.js"] },
  { name: "non-plan lines ignored", input: "run-all: plan for 1 files\nplanned\tx\nPASS: tests/z.sh\n# plan\t1\t1\ttests/y.sh\tTL2\nplan\t1\t1\ttests/a.sh\tTL2\nResults: none\n", want: ["tests/a.sh"] },
  { name: "empty input", input: "", want: [] },
  { name: "no trailing newline", input: "plan\t1\t1\ttests/a.sh\tTL2", want: ["tests/a.sh"] },
  { name: "CRLF line ends", input: "run-all: plan\r\nplan\t1\t1\ttests/a.sh\tTL2\r\nplan\t2\t1\ttests/b.sh\tTL2\r\n", want: ["tests/a.sh", "tests/b.sh"] },
  { name: "duplicate path kept once", input: "plan\t1\t1\ttests/a.sh\tTL2\nplan\t2\t2\ttests/b.sh\tTL2\nplan\t3\t1\ttests/a.sh\tTL2\n", want: ["tests/a.sh", "tests/b.sh"] },
  { name: "tab inside the path column", input: "plan\t1\t1\ttests/a\tb.sh\tTL2\n", throws: true },
  { name: "missing tier column", input: "plan\t1\t1\ttests/a.sh\n", throws: true },
  { name: "missing path column", input: "plan\t1\t1\n", throws: true },
  { name: "empty path column", input: "plan\t1\t1\t\tTL2\n", throws: true },
];
test("batch: parsePlan table", () => {
  const B = S.lib("batch");
  assert.equal(typeof B.parsePlan, "function", "parsePlan is exported");
  // A TypeError would be a crash in parsePlan, not its refusal of the row.
  const refusal = (e) => e instanceof Error && !(e instanceof TypeError);
  for (const { name, input, want, throws } of PLAN_CASES) {
    if (throws) assert.throws(() => B.parsePlan(input), refusal, `${name}: a malformed plan row throws`);
    else assert.deepEqual(B.parsePlan(input), want, name);
  }
});
// #3291 D5: orderPaths(paths, observed, genStartEpoch) — the sha no longer matters; a path unobserved in the
// generation (no row, or epoch < Audit-Full-Started) comes first.
test("batch: paths unobserved in the generation come first, each group oldest epoch first, ties in plan order", () => {
  const B = S.lib("batch");
  const head = "a".repeat(40);
  const old = "b".repeat(40);
  const genStart = 20;
  const observed = new Map([["tests/p1.sh", { sha: head, epoch: 100 }], ["tests/p2.sh", { sha: old, epoch: 50 }],
    ["tests/p4.sh", { sha: old, epoch: 10 }], ["tests/p5.sh", { sha: head, epoch: 5 }]]);
  const plan = ["tests/p1.sh", "tests/p2.sh", "tests/p3.sh", "tests/p4.sh", "tests/p5.sh", "tests/p6.sh"];
  assert.deepEqual(B.orderPaths(plan, observed, genStart),
    ["tests/p3.sh", "tests/p6.sh", "tests/p5.sh", "tests/p4.sh", "tests/p2.sh", "tests/p1.sh"]);
});
test("batch/run: the approved constants are BATCH_FILES 200, RUN_DEADLINE_MS 20 h, WATCHDOG_MS 23 h", () => {
  const H = 3600 * 1000;
  assert.equal(S.lib("batch").BATCH_FILES, 200);
  assert.equal(S.lib("batch").RUN_DEADLINE_MS, 20 * H);
  assert.equal(S.lib("run").WATCHDOG_MS, 23 * H);
});
test("batch: splitBatches cuts BATCH_FILES paths per batch and keeps every path once, in order", () => {
  const B = S.lib("batch");
  const n = B.BATCH_FILES;
  assert.ok(Number.isInteger(n) && n > 0, "BATCH_FILES is a positive integer");
  const all = plist(2 * n + 1);
  const parts = B.splitBatches(all, n);
  assert.deepEqual(parts.map((p) => p.length), [n, n, 1]);
  assert.deepEqual(parts.flat(), all);
});
test("batch: a batch does not start when the time left is below the longest batch so far", () => {
  const B = S.lib("batch");
  const D = B.RUN_DEADLINE_MS;
  const first = B.FIRST_BATCH_ESTIMATE_MS;
  assert.ok(first > 0 && first < D, "the first-batch estimate fits in the deadline");
  assert.equal(B.mayStartBatch(D - first, undefined), true, "time left = the first estimate: start");
  assert.equal(B.mayStartBatch(D - first + 1, undefined), false, "time left below the first estimate: no start");
  const longest = first * 2;
  assert.equal(B.mayStartBatch(D - longest, longest), true);
  assert.equal(B.mayStartBatch(D - longest + 1, longest), false);
});
caseEnd();

// fakeNode(step) — a test abstract node whose runSuite advances a fake clock; step(req, i) -> {ms, res}.
function fakeNode(step) {
  const clock = { t: 0 };
  const calls = [];
  const node = {
    runSuite(req) {
      calls.push(Object.assign({ at: clock.t }, req));
      const s = step(req, calls.length - 1);
      clock.t += s.ms;
      return s.res;
    },
  };
  return { node, calls, now: () => clock.t };
}
const passOut = (req) => req.args.filter((a) => /\.sh$/.test(a)).map((a) => `PASS: ${a}`).join("\n") + "\n";
const batchPaths = (req) => req.args.filter((a) => /\.sh$/.test(a)).map((a) => a.replace(/\\/g, "/").replace(/^.*?(tests\/)/, "$1"));
const runBatches = (f, paths) => S.lib("run").runSuiteBatches({ checkoutDir: S.tmpDir("co"), durations: S.tmpDir("dur"),
  fileTimeout: 900, node: f.node, launch: () => null, paths, now: f.now });

caseBegin("batch-run-class-deadline-watchdog", "bin/lib/audit-test-debt/run.js");
test("run: each batch runs as the maintenance class with --deadline <time left> and a watchdog of WATCHDOG_MS minus elapsed", () => {
  const B = S.lib("batch");
  const { WATCHDOG_MS } = S.lib("run");
  assert.ok(WATCHDOG_MS > B.RUN_DEADLINE_MS, "the watchdog outlasts the deadline");
  const all = plist(2 * B.BATCH_FILES + 3);
  const hour = 60 * 60 * 1000;
  const f = fakeNode((req) => ({ ms: hour, res: { status: 0, stdout: passOut(req) } }));
  const r = runBatches(f, all);
  assert.equal(f.calls.length, 3);
  for (const c of f.calls) {
    assert.equal(c.env.TEST_LANES_CLASS, "maintenance");
    const i = c.args.indexOf("--deadline");
    assert.ok(i >= 0, `--deadline in ${c.args.slice(0, 4).join(" ")}`);
    const secs = Number(c.args[i + 1]);
    assert.ok(Number.isInteger(secs) && secs > 0 && secs * 1000 <= B.RUN_DEADLINE_MS - c.at, `deadline ${secs}s at ${c.at}`);
    assert.ok(c.timeoutMs > 0 && c.timeoutMs <= WATCHDOG_MS - c.at, `watchdog ${c.timeoutMs} at ${c.at}`);
  }
  assert.deepEqual(f.calls.flatMap(batchPaths), all, "the batches hold every path once, in order");
  assert.equal(r.completed.length, 3);
  assert.deepEqual(r.notRun, []);
  assert.equal(r.aborted, null);
});
caseEnd();

caseBegin("batch-run-not-run-and-abort", "bin/lib/audit-test-debt/run.js");
test("run: no batch starts once the time left is below the longest batch; its paths are not run", () => {
  const B = S.lib("batch");
  const all = plist(2 * B.BATCH_FILES + 3);
  const long = Math.floor(B.RUN_DEADLINE_MS * 0.45);
  const f = fakeNode((req) => ({ ms: long, res: { status: 1, stdout: passOut(req) } }));
  const r = runBatches(f, all);
  assert.equal(f.calls.length, 2, "the third batch is not started");
  assert.deepEqual(r.notRun, all.slice(2 * B.BATCH_FILES));
  assert.equal(r.completed.length, 2);
});
test("run: a batch ending in exit 3 or a spawn timeout is not run and not merged; 0/1/77 are completed", () => {
  const B = S.lib("batch");
  const all = plist(4 * B.BATCH_FILES);
  const res = [{ status: 77 }, { status: 3 }, { status: null, error: { code: "ETIMEDOUT" }, signal: "SIGTERM" }, { status: 1 }];
  const f = fakeNode((req, i) => ({ ms: 1000, res: Object.assign({ stdout: passOut(req) }, res[i]) }));
  const r = runBatches(f, all);
  const n = B.BATCH_FILES;
  assert.deepEqual(r.notRun, all.slice(n, 3 * n));
  assert.deepEqual(r.completed.map((c) => c.status), [77, 1]);
  const L = S.lib("lines");
  const merged = new Set(r.completed.flatMap((c) => L.observedPaths(L.parseRunOutput(c.stdout))));
  assert.deepEqual([...merged].sort(), all.slice(0, n).concat(all.slice(3 * n)).sort(), "only the completed batches are observed");
});
test("run: exit 2 or 4 aborts the run and starts no further batch", () => {
  const B = S.lib("batch");
  for (const code of [2, 4]) {
    const f = fakeNode((req, i) => ({ ms: 1000, res: { status: i === 0 ? code : 0, stdout: passOut(req) } }));
    const r = runBatches(f, plist(3 * B.BATCH_FILES));
    assert.equal(r.aborted, code);
    assert.equal(f.calls.length, 1, `exit ${code}: one batch only`);
  }
});
caseEnd();

caseBegin("lines-observed-paths", "bin/lib/audit-test-debt/lines.js");
test("lines: observedPaths holds PASS, FAIL, XFAIL, XPASS, TIMEOUT and UNRUNNABLE paths, never a child's indented line", () => {
  const L = S.lib("lines");
  const text = ["PASS: tests/a.sh", "FAIL: tests/b.sh (exit 1)", "XFAIL: tests/c.sh::x (exit 1)",
    "XPASS: tests/d.sh (test-debt-ledger)", "TIMEOUT: tests/e.sh (900s)", "UNRUNNABLE: tests/f.sh (no runner)",
    "  PASS: tests/g.sh", "Results: 1 passed, 1 failed"].join("\n");
  const got = [...new Set(L.observedPaths(L.parseRunOutput(text)))].sort();
  assert.deepEqual(got, ["tests/a.sh", "tests/b.sh", "tests/c.sh", "tests/d.sh", "tests/e.sh", "tests/f.sh"]);
});
caseEnd();

caseBegin("observed-tsv-and-complete", "bin/lib/audit-test-debt/observed.js");
test("observed: the state has observed.tsv; a write keeps other paths' records and replaces the written ones", () => {
  const O = S.lib("observed");
  const p = S.lib("state").statePaths({ cacheDir: S.tmpDir("cache"), node: "local" });
  assert.equal(p.observed, path.join(p.root, "observed.tsv"));
  fs.mkdirSync(p.root, { recursive: true });
  assert.equal(O.readObserved(p.observed).size, 0, "no file: nothing observed");
  const [s1, s2] = ["1".repeat(40), "2".repeat(40)];
  O.writeObserved(p.observed, ["tests/a.sh", "tests/b.sh"], s1, 100);
  O.writeObserved(p.observed, ["tests/b.sh"], s2, 200);
  const m = O.readObserved(p.observed);
  assert.deepEqual(m.get("tests/a.sh"), { sha: s1, epoch: 100 });
  assert.deepEqual(m.get("tests/b.sh"), { sha: s2, epoch: 200 });
  assert.ok(fs.readFileSync(p.observed, "utf8").split("\n").includes(`tests/a.sh\t${s1}\t100`), "rows are path<TAB>sha<TAB>epoch");
});
test("observed: complete only when every plan path was published at HEAD or observed in this run", () => {
  const O = S.lib("observed");
  const head = "3".repeat(40);
  const observed = new Map([["tests/a.sh", { sha: head, epoch: 1 }], ["tests/b.sh", { sha: "4".repeat(40), epoch: 2 }]]);
  const planPaths = ["tests/a.sh", "tests/b.sh", "tests/c.sh"];
  assert.equal(O.auditComplete({ planPaths, observed, runObserved: ["tests/b.sh", "tests/c.sh"], head }), true);
  assert.equal(O.auditComplete({ planPaths, observed, runObserved: ["tests/c.sh"], head }), false, "b.sh was seen at an older sha only");
});
caseEnd();

const rows = (ledger) => ledger.map((e) => [e.kind, e.node, e.path, e.state, e.value].join(" ")).sort();

caseBegin("update-observed-only", "bin/lib/audit-test-debt/update.js");
test("update: only observed paths change; a not-run path's row and other nodes' rows stay", () => {
  const U = S.lib("update");
  const ledger = [S.entry({ path: "tests/a.sh" }), S.entry({ path: "tests/b.sh" }),
    S.entry({ kind: "heavy", path: "tests/h.sh", value: "200" }), S.entry({ node: "ci", path: "tests/a.sh" })];
  const judged = { xfail: [], heavy: [], long: [] };
  const r = U.nextLedger(ledger, judged, "local", { xfail: ["tests/a.sh"], heavy: [], long: [] });
  assert.equal(r.changed, true);
  assert.deepEqual(rows(r.ledger), rows(ledger.slice(1)));
  const again = U.nextLedger(ledger, { xfail: [S.entry({ path: "tests/a.sh", state: "flaky" })], heavy: [], long: [] }, "local",
    { xfail: ["tests/a.sh"], heavy: [], long: [] });
  assert.deepEqual(rows(again.ledger), rows([S.entry({ path: "tests/a.sh", state: "flaky" })].concat(ledger.slice(1))));
});
caseEnd();

caseBegin("update-branch-delta", "bin/lib/audit-test-debt/update.js");
test("update: branchDelta holds additions, changes and removals; applyDelta lays them on a newer base", () => {
  const U = S.lib("update");
  const A1 = S.entry({ kind: "heavy", path: "tests/a.sh", value: "100" });
  const A2 = Object.assign({}, A1, { value: "180" });
  const B = S.entry({ path: "tests/b.sh" });
  const C = S.entry({ path: "tests/c.sh" });
  const D = S.entry({ path: "tests/d.sh" });
  const delta = U.branchDelta({ mergeBase: [A1, C], tip: [A2, B] });
  assert.deepEqual(rows(U.applyDelta([A1, C, D], delta)), rows([A2, B, D]));
});
test("update: when the base changed the same key since the merge-base, the base wins", () => {
  const U = S.lib("update");
  const A1 = S.entry({ kind: "heavy", path: "tests/a.sh", value: "100" });
  const delta = U.branchDelta({ mergeBase: [A1], tip: [Object.assign({}, A1, { value: "180" })] });
  const A3 = Object.assign({}, A1, { value: "300" });
  assert.deepEqual(rows(U.applyDelta([A3], delta)), rows([A3]));
});
caseEnd();

require("./feature-2488-audit-test-debt/publish-delta");
