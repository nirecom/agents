#!/usr/bin/env node
"use strict";
// Tests: bin/worker-dispatch.js, hooks/lib/owner-liveness.js, hooks/workflow-state/dispatch-abandon.js
// Tags: TL2, bin, worker-dispatch, run-tests, dispatch-outcome, scope:issue-specific
// #3119: the dispatcher's .dispatched marker records its owner as JSON ({at, pid, start_ms, host,
// platform, uptime_ms, deadline_at}), and before it writes that marker it settles (.abandoned)
// every earlier unsettled test-runner stem whose owner is dead; an unknown (legacy) owner is left.
// The real dispatcher runs with only the suite process canned (spawn-stub.js).
// TL3 gap (what this test does NOT catch):
// - a real dispatcher killed with its Claude Code session; the dead owner here is a finished child pid.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const restore = isolate();
after(() => restore());
delete process.env.CLAUDE_PROJECT_DIR;

const ROOT = path.resolve(__dirname, "..", "..");
const fwd = (p) => p.replace(/\\/g, "/");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3119own-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const DISPATCH = path.join(ROOT, "bin", "worker-dispatch.js");
const PRELOAD = path.join(ROOT, "tests", "feature-1643-worker-dispatch-lib", "spawn-stub.js");
const CANNED = path.join(TMP, "canned.json");
const CALLS = path.join(TMP, "calls.jsonl");
fs.writeFileSync(CANNED, JSON.stringify([{ status: 0, stdout: "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1 UNRUNNABLE=0 TIMEOUT=0\n" }]));

// The target repo: initialized tests section, committed.
const MAIN = path.join(TMP, "main");
fs.mkdirSync(path.join(MAIN, "tests"), { recursive: true });
gitInit(MAIN);
fs.writeFileSync(path.join(MAIN, "tests", "run-all.sh"), "#!/usr/bin/env bash\nexit 0\n");
fs.writeFileSync(path.join(MAIN, ".agents.json"), `${JSON.stringify({ tests: { dir: "tests", categorization: "flat", testHarness: "off", caseMarker: "off" } })}\n`);
for (const args of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--no-verify", "-m", "fixture"]]) {
  const r = spawnSync("git", ["-C", MAIN].concat(args), { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

const controlDir = (sid) => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir.js")).getSessionControlDir(sid);
const stem = (seq) => `worker-test-runner-${seq}`;
const at = (sid, name) => path.join(controlDir(sid), name);

// payload(sid, seq, extra) -> the payload path in sid's control dir.
function payload(sid, seq, extra) {
  const dir = controlDir(sid);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${stem(seq)}.json`);
  fs.writeFileSync(p, JSON.stringify(Object.assign({ cwd: fwd(MAIN), test_args: [] }, extra || {})));
  return p;
}

// dispatch(sid, seq, extra) -> the real dispatcher over that payload, suite canned.
function dispatch(sid, seq, extra) {
  const p = payload(sid, seq, extra);
  const env = Object.assign({}, process.env, { WD_SPAWN_MODULE: path.join(ROOT, "bin", "worker-dispatch", "spawn.js"), WD_CANNED: CANNED, WD_CALL_LOG: CALLS });
  const r = spawnSync(process.execPath, ["-r", PRELOAD, DISPATCH, "test-runner", fwd(MAIN), fwd(p)], { encoding: "utf8", timeout: 30000, env, cwd: TMP });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", started: Date.now() };
}

// An earlier dispatch with no outcome: payload plus a marker whose body is the given text.
function placeUnsettled(sid, seq, body) {
  payload(sid, seq, { timeout_seconds: 60 });
  fs.writeFileSync(at(sid, `${stem(seq)}.dispatched`), body);
}

// A dead owner: a finished child's pid, on this host, recorded before a reboot (uptime then > now).
function deadOwner() {
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const now = Date.now();
  return {
    at: new Date(now - 60000).toISOString(), pid: gone, start_ms: now - 61000, host: os.hostname(), platform: process.platform,
    uptime_ms: os.uptime() * 1000 + 3600 * 1000, deadline_at: new Date(now + 3600 * 1000).toISOString(),
  };
}

const readOwner = (file) => {
  const text = fs.readFileSync(file, "utf8");
  try { return JSON.parse(text); } catch (_) { throw new assert.AssertionError({ message: `marker is not owner JSON: ${JSON.stringify(text.slice(0, 120))}` }); }
};
const isIso = (s) => typeof s === "string" && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s;

caseBegin("marker-records-owner-json", "bin/worker-dispatch.js");
test("marker-records-owner-json: {at, pid, start_ms, host, platform, uptime_ms, deadline_at}; deadline = now + timeout + 600 s", () => {
  const sid = "s-3119-own-json";
  const before = Date.now();
  const d = dispatch(sid, 1, { timeout_seconds: 60 });
  const after = Date.now();
  const marker = at(sid, `${stem(1)}.dispatched`);
  assert.equal(fs.existsSync(marker), true, `marker written (exit ${d.status}, stdout ${JSON.stringify(d.stdout.slice(0, 300))})`);
  const o = readOwner(marker);
  assert.equal(isIso(o.at), true, `at is ISO: ${o.at}`);
  assert.equal(Number.isInteger(o.pid) && o.pid > 0, true, `pid: ${o.pid}`);
  assert.equal(typeof o.start_ms, "number", `start_ms: ${o.start_ms}`);
  assert.equal(o.host, os.hostname(), "host");
  assert.equal(o.platform, process.platform, "platform");
  assert.equal(typeof o.uptime_ms === "number" && o.uptime_ms > 0, true, `uptime_ms: ${o.uptime_ms}`);
  assert.equal(isIso(o.deadline_at), true, `deadline_at is ISO: ${o.deadline_at}`);
  const dl = Date.parse(o.deadline_at);
  assert.ok(dl >= before + 660000 - 2000 && dl <= after + 660000 + 2000, `deadline_at ${o.deadline_at} is not now + 60 s + 600 s`);
});
caseEnd();

caseBegin("marker-deadline-defaults-to-120-seconds", "bin/worker-dispatch.js");
test("marker-deadline-defaults-to-120-seconds: a payload with no timeout_seconds gets now + 120 s + 600 s", () => {
  const sid = "s-3119-own-default";
  const before = Date.now();
  dispatch(sid, 1);
  const after = Date.now();
  const dl = Date.parse(readOwner(at(sid, `${stem(1)}.dispatched`)).deadline_at);
  assert.ok(dl >= before + 720000 - 2000 && dl <= after + 720000 + 2000, `deadline_at ${new Date(dl).toISOString()} is not now + 120 s + 600 s`);
});
caseEnd();

caseBegin("dead-stem-settled-before-marker", "bin/worker-dispatch.js");
test("dead-stem-settled-before-marker: an earlier stem whose owner is dead gets .abandoned before the new marker", () => {
  const sid = "s-3119-own-dead";
  placeUnsettled(sid, 1, `${JSON.stringify(deadOwner())}\n`);
  dispatch(sid, 2, { timeout_seconds: 60 });
  const ab = at(sid, `${stem(1)}.abandoned`);
  assert.equal(fs.existsSync(ab), true, "stem 1 .abandoned written");
  const rec = JSON.parse(fs.readFileSync(ab, "utf8"));
  assert.equal(isIso(rec.at), true, `.abandoned at: ${rec.at}`);
  assert.equal(typeof rec.by === "string" && rec.by !== "" && rec.by !== "user", true, `.abandoned by (automatic, not the user): ${rec.by}`);
  const marker = at(sid, `${stem(2)}.dispatched`);
  assert.equal(fs.existsSync(marker), true, "stem 2 marker written");
  assert.ok(fs.statSync(ab).mtimeMs <= fs.statSync(marker).mtimeMs, "the settlement is not after the new marker");
});
caseEnd();

caseBegin("legacy-stem-not-settled", "bin/worker-dispatch.js");
test("legacy-stem-not-settled: an earlier stem with an ISO-only marker (owner unknown) is left unsettled", () => {
  const sid = "s-3119-own-legacy";
  placeUnsettled(sid, 1, `${new Date(Date.now() - 60000).toISOString()}\n`);
  dispatch(sid, 2, { timeout_seconds: 60 });
  assert.equal(fs.existsSync(at(sid, `${stem(2)}.dispatched`)), true, "stem 2 marker written");
  assert.equal(fs.existsSync(at(sid, `${stem(1)}.abandoned`)), false, "stem 1 has no .abandoned");
});
caseEnd();

caseBegin("repeat-dispatch-still-refused", "bin/worker-dispatch.js");
test("repeat-dispatch-still-refused: the one-shot marker still refuses a second dispatch of the same payload (exit 1)", () => {
  const sid = "s-3119-own-repeat";
  dispatch(sid, 1, { timeout_seconds: 60 });
  const marker = at(sid, `${stem(1)}.dispatched`);
  const first = fs.readFileSync(marker, "utf8");
  const again = dispatch(sid, 1, { timeout_seconds: 60 });
  assert.equal(again.status, 1, `exit: ${again.stdout.slice(0, 200)}`);
  assert.equal(fs.readFileSync(marker, "utf8"), first, "the marker is not rewritten");
});
caseEnd();
