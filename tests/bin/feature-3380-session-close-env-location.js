"use strict";
// Tests: bin/session-close-build-env.js
// Tags: TL2, scope:issue-specific, session-close, control-dir, issue-3380
// #3380: final-report-env.json lives only in <state dir>/<sid>.control/; the retired plans-dir form is not used.
// --wf-meta is the only mode run here, so no git or gh process is started.
// TL3 gap (what this test does NOT catch):
// - a real /session-close run passing --session to the builder
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "close-env-location-"));
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
const SCRIPT = path.join(__dirname, "..", "..", "bin", "session-close-build-env.js");
const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], {
  cwd: TMP, env: { ...process.env, HOME, USERPROFILE: HOME }, encoding: "utf8", timeout: 60000,
});
const current = (sid) => path.join(STATE, `${sid}.control`, "final-report-env.json");
const retired = (sid) => path.join(PLANS, `${sid}-final-report-env.json`);
const OLD = '{"PR_NUMBER":"999"}';

caseBegin("writes-control-dir-only", "bin/session-close-build-env.js");
test("writes the env file in the control dir and leaves the retired copy alone", () => {
  const sid = "sid-current";
  fs.writeFileSync(retired(sid), OLD);
  const r = run("--wf-meta", "--session", sid);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(path.resolve(r.stdout.trim().replace(/^ENV_FILE=/, "")), path.resolve(current(sid)));
  assert.strictEqual(JSON.parse(fs.readFileSync(current(sid), "utf8")).PR_NUMBER, "");
  assert.strictEqual(fs.readFileSync(retired(sid), "utf8"), OLD);
});
caseEnd();

caseBegin("retired-path-argument-refused", "bin/session-close-build-env.js");
test("refuses the retired env file path given as an argument", () => {
  const sid = "sid-positional";
  fs.writeFileSync(retired(sid), OLD);
  for (const args of [["--wf-meta", retired(sid)], ["--wf-meta", "--session", sid, retired(sid)]]) {
    const r = run(...args);
    assert.strictEqual(r.status, 1, `${args.join(" ")}: ${r.stdout}`);
    assert.match(r.stderr, /^Usage:/);
  }
  assert.strictEqual(fs.readFileSync(retired(sid), "utf8"), OLD);
  assert.strictEqual(fs.existsSync(current(sid)), false);
});
caseEnd();

caseBegin("control-dir-not-a-directory", "bin/session-close-build-env.js");
test("exits 1 when <sid>.control is a regular file", () => {
  const sid = "sid-blocked";
  fs.writeFileSync(path.join(STATE, `${sid}.control`), "x");
  const r = run("--wf-meta", "--session", sid);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(r.stderr, /is not a real directory/);
  assert.strictEqual(r.stdout, "");
});
caseEnd();
