"use strict";
// tests/hooks/feature-3056-pm-level-concurrency.js
// Tests: hooks/pm-session/pml2-notify.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level
// #3056 condition 1: a promote rewrites another PM's pm key through updateTopLevel while a child process keeps
// appending events to that PM's state; both updates survive. A held state lock of the other PM makes the
// promote stop within its write timeout, as a failure with no own record.
// TL3 gap: two real Claude Code sessions racing over the hook entry (not runPmWriter in process) are not run.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-concurrency-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, rec, seed, promote, ok, refused, pml2Raw, notices, winner } = F;
W.migrationDone(true);

const M = 60;
// The child appends M run_tests step_status events to sid, one every few ms, and says "ready" after the first.
const CHILD = [
  "const io = require(process.argv[1]);",
  "const sid = process.argv[2]; const m = Number(process.argv[3]);",
  "const ev = { kind: 'step_status', step: 'run_tests', status: 'pending', provenance: 'observed', origin: 'run-tests-hook' };",
  "for (let i = 0; i < m; i++) {",
  "  io.appendEvents(sid, [Object.assign({}, ev)]);",
  "  if (i === 0) process.stdout.write('ready\\n');",
  "  const t = Date.now(); while (Date.now() - t < 4) { /* spin */ }",
  "}",
].join("\n");
const ioPath = path.join(P.ROOT, "hooks", "workflow-state", "state-io.js");
const runTestsEvents = (sid) => ((P.raw(sid) || {}).events || []).filter((e) => e && e.step === "run_tests" && e.status === "pending");

test("C1 a promote's write to another PM keeps the events that PM's session appends at the same time", async () => {
  const a = seed("PM-a", rec({ "o/cx": 1 }));
  const c = seed("PM-c");
  const child = cp.spawn(process.execPath, ["-e", CHILD, ioPath, a.sid, String(M)], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => { err += d; });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  await new Promise((resolve) => { child.stdout.on("data", resolve); child.on("exit", resolve); });
  const r = promote(c.sid, "--repo o/cx");
  const code = await exited;
  assert.strictEqual(code, 0, err);
  assert.strictEqual(runTestsEvents(a.sid).length, M, "an appended event was lost");
  ok(r);
  assert.strictEqual(pml2Raw(a.sid), undefined, "the strip was lost");
  assert.strictEqual(notices(a.sid).length, 1);
  assert.strictEqual(winner("o/cx"), c.id);
  W.archive(a.sid);
  W.archive(c.sid);
});

test("C2 a held state lock of the other PM stops the promote within its timeout; the own record is not written", () => {
  const a = seed("PM-a", rec({ "o/cy": 1 }));
  const c = seed("PM-c");
  const io = require(ioPath);
  const lock = `${io.getStatePath(a.sid)}.lock`;
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString() }));
  const before = pml2Raw(a.sid);
  try {
    const t0 = Date.now();
    const r = promote(c.sid, "--repo o/cy");
    const took = Date.now() - t0;
    refused(r, /\/pm-promote/);
    assert.ok(took < 3000, `took ${took}ms`);
    assert.strictEqual(pml2Raw(c.sid), undefined);
    assert.deepStrictEqual(pml2Raw(a.sid), before);
    assert.strictEqual(winner("o/cy"), a.id);
  } finally {
    fs.rmSync(lock, { force: true });
    W.archive(a.sid);
    W.archive(c.sid);
  }
});
