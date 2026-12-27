"use strict";
// Tests: bin/session-sync-engine, bin/lib/session-sync/cli.js, bin/lib/session-sync/git.js, bin/lib/session-sync/proc.js, bin/lib/session-sync/lock.js, bin/lib/session-sync/selfheal.js, bin/lib/session-sync/classify.js, bin/lib/session-sync/jsonl.js, bin/lib/session-sync/history.js, bin/lib/session-sync/conflict.js, bin/lib/session-sync/exclude.js, bin/lib/session-sync/mtime.js, bin/lib/session-sync/apply.js, bin/lib/session-sync/state.js, bin/lib/session-sync/integrate.js
// Tags: TL1, TL2, session-sync, session-sync-engine, real-git, two-clone, self-heal, jsonl-union, scope:issue-specific, process-tree-kill
// #2658: fourth part of the session-sync engine suite (split from feature-2658-session-sync-engine-integrate.js
// so each entrypoint stays well under the per-file runner timeout). Covers the clone stuck mid-rebase
// self-heal (push, pull and startup background pull) of the integrate-rules module, and the state-results
// case of the integrate-state module (moved here from feature-2658-session-sync-engine.js by runtime). The
// two-clone convergence of a same-uuid jsonl conflict moved to feature-2658-session-sync-engine-integrate-7.js by runtime.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { makeFixtures } = require("./feature-2658-session-sync-engine/fixtures");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2658-session-sync-engine-integrate-3-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});
const F = makeFixtures(TMP);

const rules = require("./feature-2658-session-sync-engine/integrate-rules");
const cli = require("./feature-2658-session-sync-engine/integrate-state");

caseBegin("selfheal-mid-rebase", "bin/lib/session-sync/selfheal.js");
rules.selfheal(F);
caseEnd();

caseBegin("state-results-and-status", "bin/lib/session-sync/state.js");
cli.stateResults(F);
caseEnd();

// #1682: two options of proc.run, both absent for every caller above.
const procRun = (code, opts) => require("../../bin/lib/session-sync/proc").run(process.execPath, ["-e", code], { deadlineMs: 20000, ...opts });
const ECHO = "process.stdin.pipe(process.stdout)";
const SLEEP = "setTimeout(() => {}, 30000)";

caseBegin("proc-run-input-and-kill", "bin/lib/session-sync/proc.js");
test("input is written to stdin and stdin is closed; without it stdin is empty", async () => {
  const cases = [
    { name: "text", input: { input: "moss\nharbor" }, want: "moss\nharbor" },
    { name: "larger than a pipe buffer", input: { input: "m".repeat(300000) }, want: "m".repeat(300000) },
    { name: "empty text", input: { input: "" }, want: "" },
    { name: "absent", input: {}, want: "" },
  ];
  for (const { name, input, want } of cases) {
    const r = await procRun(ECHO, input);
    assert.ok(r.stdout === want, `${name}: ${r.stdout.length} characters came back, ${want.length} expected`);
    assert.deepEqual([r.code, r.timedOut, r.stderr], [0, false, ""], name);
  }
});
test("a child that leaves its stdin unread does not break the run", async () => {
  const r = await procRun("process.exit(3)", { input: "m".repeat(300000) });
  assert.deepEqual([r.code, r.timedOut], [3, false]);
});
test("kill replaces the tree kill at the deadline and run waits for its Promise", async () => {
  const cases = [
    { name: "plain function", kill: () => undefined, settled: true },
    { name: "Promise that resolves", kill: (mark) => new Promise((done) => { setTimeout(() => { mark(); done(); }, 300); }), settled: true },
    { name: "Promise that rejects", kill: (mark) => new Promise((_, no) => { setTimeout(() => { mark(); no(new Error("stop failed")); }, 300); }), settled: true },
  ];
  for (const { name, kill, settled } of cases) {
    const seen = [];
    let done = name === "plain function";
    const r = await procRun(SLEEP, { deadlineMs: 400, kill: (child) => { seen.push(child.pid); child.kill("SIGKILL"); return kill(() => { done = true; }); } });
    assert.deepEqual([r.code, r.timedOut, done], [null, true, settled], name);
    assert.ok(seen.length === 1 && Number.isInteger(seen[0]), `${name}: kill ran ${seen.length} times`);
  }
});
test("kill is not called when the child ends before the deadline", async () => {
  let calls = 0;
  const r = await procRun("process.exit(0)", { kill: () => { calls += 1; } });
  assert.deepEqual([r.code, r.timedOut, calls], [0, false, 0]);
});
test("without kill the deadline still ends the child", async () => {
  const started = Date.now();
  const r = await procRun(SLEEP, { deadlineMs: 400 });
  assert.deepEqual([r.code, r.timedOut], [null, true]);
  assert.ok(Date.now() - started < 15000, "the run waited for the child");
});
caseEnd();
