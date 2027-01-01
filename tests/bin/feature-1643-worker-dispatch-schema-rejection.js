"use strict";
// Tests: bin/worker-dispatch.js, bin/worker-dispatch/payload.js, hooks/lib/worker-dispatch-registry.js
// Tags: TL2, worker-dispatch, dispatcher, payload, schema, scope:issue-specific, child-env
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
const CONTROL = path.join(WF, "schema-rejection.control");
const SPAWN_LOG = path.join(TMP, "spawned");
for (const d of [path.join(MAIN, "tests"), PLANS, CONTROL]) fs.mkdirSync(d, { recursive: true });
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
// The dispatcher's own one-shot marker and outcome record are left out: a refused payload gets them too.
function snapshot() {
  const rows = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === ".git" || /^worker-test-runner-\d+\.(dispatched|outcome\.json)$/.test(e.name)) continue;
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

// The dispatcher drops TEST_LANES_HELD but passes HOME, so with the real HOME the inner runner
// would wait for host lanes that an outer run-all already holds.
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
let seq = 0;

function dispatch(body) {
  const file = path.join(CONTROL, `worker-test-runner-${++seq}.json`);
  fs.writeFileSync(file, body);
  const env = { ...process.env, HOME, USERPROFILE: HOME, WORKFLOW_PLANS_DIR: slash(PLANS), WORKFLOW_STATE_DIR: slash(WF) };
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
  { name: "missing-required-key", body: JSON.stringify({ test_args }), reason: /capability: missing required field .*cwd/ },
  { name: "type-mismatch-int", body: JSON.stringify({ cwd, test_args, timeout_seconds: "abc" }), reason: /capability: field .*timeout_seconds.* must be an integer/ },
  { name: "type-mismatch-array", body: JSON.stringify({ cwd, test_args: test_args[0] }), reason: /capability: field .*test_args.* must be an array/ },
  { name: "unknown-key", body: JSON.stringify({ cwd, test_args, bogus_key: 1 }), reason: /payload: unknown field .*bogus_key/ },
  { name: "malformed-json", body: '{"cwd": not json', reason: /payload: payload file is not valid JSON/ },
  { name: "not-an-object", body: '["cwd"]', reason: /payload: payload must be a JSON object/ },
  { name: "empty-file", body: "", reason: /payload: payload file is not valid JSON/ },
  { name: "valid-control", body: JSON.stringify({ cwd, test_args, timeout_seconds: 30 }), reason: null },
];

caseBegin("payload rejection table", "bin/worker-dispatch/payload.js");
for (const { name, body, reason } of cases) {
  test(name, () => {
    const r = dispatch(body);
    if (reason === null) {
      assert.strictEqual(spawnCount(), 1, `${name}: ${r.out}`);
      return;
    }
    assert.strictEqual(r.status, "runner-error", `${name}: ${r.out}`);
    assert.match(r.out, reason, `${name}: ${r.out}`);
    assert.strictEqual(r.rc, 0, `${name}: ${r.out}`);
    // A launched runner reports its own exit code, even when it dies before the probe.
    assert.match(r.out, /^exit_code: -1$/m, `${name}: ${r.out}`);
    assert.strictEqual(spawnCount(), 0, `${name}: the probe ran`);
    assert.deepStrictEqual(snapshot(), r.before, `${name}: a file changed`);
  });
}
caseEnd();

// #3372: on macOS `claude` is logged out without USER, so only the test-runner's child gets it.
const { buildEnv } = require("../../bin/worker-dispatch/spawn");
const { workers } = require("../../hooks/lib/worker-dispatch-registry");

// childEnvs(user) — the child env of every worker while the parent's USER is `user` (null: unset).
function childEnvs(user) {
  const saved = process.env.USER;
  try {
    if (user === null) delete process.env.USER;
    else process.env.USER = user;
    return Object.fromEntries(Object.entries(workers).map(([name, entry]) => [name, buildEnv(entry, {})]));
  } finally {
    if (saved === undefined) delete process.env.USER;
    else process.env.USER = saved;
  }
}

caseBegin("USER reaches the test-runner child", "hooks/lib/worker-dispatch-registry.js");
test("the test-runner child env carries the parent's USER", () => {
  assert.strictEqual(childEnvs("fixture-user")["test-runner"].USER, "fixture-user");
});
caseEnd();

caseBegin("USER stays out of every other child env", "hooks/lib/worker-dispatch-registry.js");
test("USER is absent when the parent has none", () => {
  assert.ok(!("USER" in childEnvs(null)["test-runner"]));
});
test("no other worker's child env carries USER", () => {
  const others = Object.entries(childEnvs("fixture-user")).filter(([name]) => name !== "test-runner");
  assert.ok(others.length > 0, "the registry lists other workers");
  assert.deepStrictEqual(others.filter(([, env]) => "USER" in env).map(([name]) => name), []);
});
caseEnd();

// #2581: one declared field is validated alone, so no row fails for a missing required field.
const { validate } = require("../../bin/worker-dispatch/capability");
function validateField(worker, key, payload) {
  const field = workers[worker].payloadSpec[key];
  assert.ok(field, `${worker} declares ${key}`);
  return validate(payload, { payloadSpec: { [key]: field } }, {});
}

caseBegin("commit-push refs_issues schema", "hooks/lib/worker-dispatch-registry.js");
test("refs_issues defaults to an empty list and is bounded like closes_issues", () => {
  const { closes_issues: closes, refs_issues: refs } = workers["commit-push"].payloadSpec;
  assert.deepStrictEqual(refs, closes);
  assert.deepStrictEqual(validateField("commit-push", "refs_issues", {}).value.refs_issues, []);
});
test("refs_issues accepts issue refs and refuses every other shape", () => {
  const ROWS = [
    ["bare number", [{ number: 4 }], true],
    ["with a repo", [{ number: 4, repo: "o/r" }], true],
    ["empty list", [], true],
    ["at the limit", Array.from({ length: 32 }, (_, i) => ({ number: i + 1 })), true],
    ["over the limit", Array.from({ length: 33 }, (_, i) => ({ number: i + 1 })), false],
    ["bare integer item", [4], false],
    ["not a list", { number: 4 }, false],
    ["zero", [{ number: 0 }], false],
    ["string number", [{ number: "4" }], false],
    ["no number", [{ repo: "o/r" }], false],
    ["path-like repo", [{ number: 4, repo: "../r" }], false],
    ["unknown item key", [{ number: 4, state: "open" }], false],
  ];
  for (const [name, value, ok] of ROWS) {
    const r = validateField("commit-push", "refs_issues", { refs_issues: value });
    assert.strictEqual(r.ok, ok, `${name}: ${r.errors.join("; ")}`);
  }
});
caseEnd();

caseBegin("doc-append per-issue fields schema", "hooks/lib/worker-dispatch-registry.js");
for (const [key, good] of [
  ["issue", ["#4", "o/r#4"]],
  ["all_issues", ["#4", "#5,o/r#4"]],
  ["prior_prs", [`301:${"a".repeat(40)}`, `301:${"a".repeat(40)},302:${"b".repeat(40)}`]],
]) {
  test(`${key} is optional bounded text without a default`, () => {
    const absent = validateField("doc-append", key, {});
    assert.deepStrictEqual([absent.ok, absent.value], [true, {}], `${key}: absent stays absent`);
    for (const v of good) assert.deepStrictEqual(validateField("doc-append", key, { [key]: v }).value, { [key]: v }, `${key}: ${v}`);
    const { max } = workers["doc-append"].payloadSpec[key];
    assert.ok(Number.isInteger(max), `${key}: has a length limit`);
    for (const bad of [4, true, [good[0]], { number: 4 }, "x".repeat(max + 1)]) {
      assert.strictEqual(validateField("doc-append", key, { [key]: bad }).ok, false, `${key}: refuses ${JSON.stringify(bad).slice(0, 40)}`);
    }
  });
}
test("changelog_only is an optional boolean without a default", () => {
  const field = (payload) => validateField("doc-append", "changelog_only", payload);
  assert.deepStrictEqual([field({}).ok, field({}).value], [true, {}], "absent stays absent");
  for (const v of [true, false]) assert.deepStrictEqual(field({ changelog_only: v }).value, { changelog_only: v });
  for (const bad of ["true", "", 1, 0, [true], {}]) {
    assert.strictEqual(field({ changelog_only: bad }).ok, false, `refuses ${JSON.stringify(bad)}`);
  }
});
caseEnd();
