"use strict";
// Tests: bin/worker-dispatch.js, bin/worker-dispatch/payload.js, hooks/lib/worker-dispatch-registry.js
// Tags: TL2, worker-dispatch, dispatcher, payload, schema, scope:issue-specific
// Issue #1643: an invalid payload is rejected with no side effect — no child process, no file
// change. The argv / free-text / registry half is feature-1643-worker-dispatch-schema.sh.
// TL3 gap: real skill round-trips and PLANS_DIR resolution. Mitigation: bin/check-verification-gate.sh.
const { caseBegin, caseEnd } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DISPATCH = path.resolve(__dirname, "..", "..", "bin", "worker-dispatch.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "wd-schema-rej-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const slash = (p) => p.replace(/\\/g, "/");

// A temp main worktree with one probe test that records every run, a PLANS_DIR and a workflow dir.
// A repo other than agents is run by the checkout's shared runner, so the probe is a test file.
const MAIN = path.join(TMP, "mainrepo");
const PLANS = path.join(TMP, "plans");
const WF = path.join(TMP, "wf");
const SPAWN_LOG = path.join(TMP, "spawned");
for (const d of [path.join(MAIN, "tests"), PLANS, WF]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(MAIN, ".agents.json"),
  '{"tests":{"dir":"tests","categorization":"flat","testHarness":"off","caseMarker":"off"}}\n');
fs.writeFileSync(path.join(MAIN, "tests", "probe.sh"),
  `#!/usr/bin/env bash\n# Tests: tests/probe.sh\n# Tags: fixture, scope:issue-specific\necho spawned >> "${slash(SPAWN_LOG)}"\n`);
for (const args of [["init", "-q", "-b", "main"], ["config", "core.hooksPath", "/dev/null"],
  ["config", "user.email", "test@example.com"], ["config", "user.name", "Test"],
  ["add", "-A"], ["commit", "-q", "--no-verify", "-m", "initial"]]) {
  const r = spawnSync("git", ["-C", MAIN, ...args], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git ${args[0]}: ${r.stderr}`);
}

// Path and content of every file of the main repo (without .git), PLANS_DIR and the workflow dir.
function snapshot() {
  const rows = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === ".git") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else rows.push(`${path.relative(TMP, p)}\t${fs.readFileSync(p, "base64")}`);
    }
  };
  walk(MAIN);
  walk(PLANS);
  walk(WF);
  return rows.sort();
}
const spawnCount = () => (fs.existsSync(SPAWN_LOG) ? fs.readFileSync(SPAWN_LOG, "utf8").trim().split("\n").length : 0);

function dispatch(name, body) {
  const file = path.join(PLANS, `${name}.json`);
  fs.writeFileSync(file, body);
  const env = { ...process.env, WORKFLOW_PLANS_DIR: slash(PLANS), WORKFLOW_STATE_DIR: slash(WF) };
  delete env.CLAUDE_CODE_SESSION_ID;
  const before = snapshot();
  const r = spawnSync(process.execPath, [DISPATCH, "test-runner", slash(MAIN), slash(file)],
    { encoding: "utf8", env, timeout: 60000 });
  const out = `${r.stdout}${r.stderr}`;
  return { rc: r.status, out, before, status: (out.match(/^status: *(\S+)/m) || [])[1] };
}

const cwd = slash(MAIN);
// Rows name the probe wherever their shape allows, so an accepted payload would record a spawn.
const test_args = ["tests/probe.sh"];
// Every row dispatches `test-runner`, whose status vocabulary is pass|fail|timeout|runner-error
// (skills/run-tests/SKILL.md RNT-9), so a validation rejection must arrive as `runner-error`.
// The last row is the control: a valid payload does reach the runner, so the zeros mean something.
const cases = [
  { name: "missing-required-key", body: JSON.stringify({ test_args }), rejected: true },
  { name: "type-mismatch-int", body: JSON.stringify({ cwd, test_args, timeout_seconds: "abc" }), rejected: true },
  { name: "type-mismatch-array", body: JSON.stringify({ cwd, test_args: test_args[0] }), rejected: true },
  { name: "unknown-key", body: JSON.stringify({ cwd, test_args, bogus_key: 1 }), rejected: true },
  { name: "malformed-json", body: '{"cwd": not json', rejected: true },
  { name: "not-an-object", body: '["cwd"]', rejected: true },
  { name: "empty-file", body: "", rejected: true },
  { name: "valid-control", body: JSON.stringify({ cwd, test_args, timeout_seconds: 30 }), rejected: false },
];

caseBegin("payload rejection table", "bin/worker-dispatch/payload.js");
for (const { name, body, rejected } of cases) {
  test(name, () => {
    const r = dispatch(name, body);
    if (!rejected) {
      assert.strictEqual(spawnCount(), 1, `${name}: ${r.out}`);
      return;
    }
    assert.strictEqual(r.status, "runner-error", `${name}: ${r.out}`);
    assert.strictEqual(r.rc, 0, `${name}: ${r.out}`);
    // A launched runner reports its own exit code, even when it dies before the probe.
    assert.match(r.out, /^exit_code: -1$/m, `${name}: ${r.out}`);
    assert.strictEqual(spawnCount(), 0, `${name}: the probe ran`);
    assert.deepStrictEqual(snapshot(), r.before, `${name}: a file changed`);
  });
}
caseEnd();
