"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt.js: group.js (fingerprint
// and group id), lock.js (pid lock with an injected pid-alive probe), run.js (the request handed to an
// injected test abstract node).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface:
// - group.fingerprintOf(resDir, {root, baseWt}) -> hex (readSide -> bodyOf with makeNormalizer -> sha256);
//   group.groupOf({range, fingerprint}) -> "g-<12hex>".
// - lock.acquire(lockPath, {pid, now, isAlive}) -> {acquired:true} | {acquired:false, reason:"running"|"stale", holder:{pid, startedAt}};
//   a stale lock is never taken over; lock.release(lockPath, {isAlive}) throws while the holder lives.
// - run.runSuiteFor({checkoutDir, durations, fileTimeout, node, launch}) -> node.runSuite({cwd, args, env, timeoutMs}, launch);
//   run.rerunFailed({checkoutDir, failing, node, logdir, timeout}) -> {[path]: {exit, resDir}} through node.runFile.

caseBegin("group-same-range-and-fingerprint", "bin/lib/audit-test-debt/group.js");
test("group: same range + same normalised fail-details -> same g-<12hex>; a different text or range -> different", () => {
  const G = S.lib("group");
  const norm = { root: S.ROOT, baseWt: S.ROOT };
  const fp = (label, text) => G.fingerprintOf(S.resDir(label, { cases: [["1", "FAIL", "c1", "t"]], details: [["1", "c1", text]] }), norm);
  const a = fp("ga", "boom after 12ms");
  const b = fp("gb", "boom after 40ms");
  const c = fp("gc", "a different failure");
  assert.equal(a, b, "durations normalise away");
  assert.notEqual(a, c);
  const R1 = "aaaaaaaaaaaa..bbbbbbbbbbbb";
  const R2 = "cccccccccccc..bbbbbbbbbbbb";
  const g = G.groupOf({ range: R1, fingerprint: a });
  assert.match(g, /^g-[0-9a-f]{12}$/);
  assert.equal(G.groupOf({ range: R1, fingerprint: b }), g);
  assert.notEqual(G.groupOf({ range: R1, fingerprint: c }), g);
  assert.notEqual(G.groupOf({ range: R2, fingerprint: a }), g);
});
caseEnd();

caseBegin("lock-live-stale-release", "bin/lib/audit-test-debt/lock.js");
test("lock: free -> acquired; a live holder -> running; a dead holder -> stale (not taken over)", () => {
  const Lk = S.lib("lock");
  const lockPath = path.join(S.tmpDir("lock"), "lock");
  const now = () => new Date("2026-01-02T03:04:05Z");
  assert.equal(Lk.acquire(lockPath, { pid: 111, now, isAlive: () => false }).acquired, true);
  const live = Lk.acquire(lockPath, { pid: 222, now, isAlive: (pid) => pid === 111 });
  assert.deepEqual([live.acquired, live.reason, live.holder && live.holder.pid], [false, "running", 111]);
  const stale = Lk.acquire(lockPath, { pid: 333, now, isAlive: () => false });
  assert.deepEqual([stale.acquired, stale.reason], [false, "stale"]);
  assert.equal(Lk.acquire(lockPath, { pid: 333, now, isAlive: () => false }).acquired, false, "still not taken over");
});
test("lock: release refuses a live holder and removes a dead one", () => {
  const Lk = S.lib("lock");
  const lockPath = path.join(S.tmpDir("lock2"), "lock");
  Lk.acquire(lockPath, { pid: 111, now: () => new Date(), isAlive: () => false });
  assert.throws(() => Lk.release(lockPath, { isAlive: () => true }), Error);
  assert.ok(fs.existsSync(lockPath), "a live holder's lock stays");
  Lk.release(lockPath, { isAlive: () => false });
  assert.equal(fs.existsSync(lockPath), false);
  assert.equal(Lk.acquire(lockPath, { pid: 444, now: () => new Date(), isAlive: () => false }).acquired, true);
});
caseEnd();

function fakeNode() {
  const seen = { suite: [], file: [] };
  return {
    seen,
    runSuite: (request, launch) => { seen.suite.push(request); return launch(request); },
    runFile: (request) => { seen.file.push(request); return { status: 1 }; },
  };
}
const launch = () => ({ status: 1, stdout: "FAIL: tests/a.sh (exit 1)\nPASS: tests/b.sh\n", stderr: "" });

caseBegin("run-suite-request-and-rerun", "bin/lib/audit-test-debt/run.js");
test("run: runSuite gets --all, RUN_ALL_TIMEOUT_SECONDS (900 by default, --file-timeout overrides) and RUN_ALL_DUR_DIR", () => {
  const R = S.lib("run");
  const cache = S.tmpDir("run");
  const durations = path.join(cache, "durations");
  for (const [fileTimeout, want] of [[undefined, "900"], [30, "30"]]) {
    const node = fakeNode();
    R.runSuiteFor({ checkoutDir: cache, durations, fileTimeout, node, launch });
    const req = node.seen.suite[0];
    assert.ok(req.args.includes("--all"), JSON.stringify(req.args));
    assert.equal(req.cwd, cache);
    assert.equal(req.env.RUN_ALL_TIMEOUT_SECONDS, want);
    assert.equal(req.env.RUN_ALL_DUR_DIR, durations);
  }
});
test("run: only the FAIL files are re-run, once each, through runFile with a kept logdir", () => {
  const R = S.lib("run");
  const cache = S.tmpDir("rerun");
  const node = fakeNode();
  const out = R.rerunFailed({ checkoutDir: cache, failing: ["tests/a.sh", "tests/c.sh"], node, logdir: path.join(cache, "logs"), timeout: 900 });
  assert.deepEqual(node.seen.file.map((q) => q.rel), ["tests/a.sh", "tests/c.sh"]);
  for (const q of node.seen.file) assert.equal(q.logdir, path.join(cache, "logs"));
  assert.deepEqual(Object.keys(out).sort(), ["tests/a.sh", "tests/c.sh"]);
});
caseEnd();
