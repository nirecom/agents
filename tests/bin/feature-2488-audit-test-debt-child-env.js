#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/audit.js, bin/lib/audit-test-debt/cli.js, bin/lib/audit-test-debt/child-env.js
// Tags: TL2, scope:issue-specific, test-debt, audit, child-env, pwsh-not-required
// #2488: every child the audit starts for a test result (the plan listing, the suite, bin/select-tests.sh, the FAIL
// re-run, heavy.sh) gets the env the audit was launched with, never a .env / .env.local value read during the run.
// RUN_TL3 / RUN_TL4 / TL3_MODEL reach the suite and its FAIL re-run with the same values, read from the settings root
// the audit was launched with.
// TL3 gap: a real Task Scheduler / launchd run (no AGENTS_MAIN_ROOT, a real .env, the real suite) is not observed here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");
const C = require("./feature-2488-audit-test-debt/_child-env");

const restore = isolate();
after(() => { restore(); S.cleanup(); });

// realBash() — an absolute bash path, which can never equal the bare name "bash".
function realBash() {
  if (process.platform !== "win32") return spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
  const exec = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
  return path.resolve(exec, "..", "..", "..", "usr", "bin", "bash.exe");
}
const reached = (run, key) => run.spawns.filter((s) => C.CHILDREN.includes(s.child) && s.env[key] !== undefined).map((s) => s.child);

// One audit serves the leak cases: .env, .env.local, a write during the run, and the launch env each hold one mark.
// The launch env also holds rival values of the keys the audit sets for its run-all starts.
const leakRun = C.once(() => {
  const f = D.deltaRepo({ "tests/a.sh": "#!/usr/bin/env bash\nexit 1\n" });
  fs.writeFileSync(path.join(f.repo, ".env.local"), "ATD_LOCAL_MARK=local\n");
  const root = C.settingsRoot(["ATD_DOTENV_MARK=dotenv", `AGENTS_BASH_PATH=${realBash().replace(/\\/g, "/")}`]);
  const env = { AGENTS_MAIN_ROOT: root, ATD_LAUNCH_MARK: "launch", RUN_ALL_DUR_DIR: S.tmpDir("rival-durations"),
    RUN_ALL_TIMEOUT_SECONDS: "7", TEST_LANES_CLASS: "rival" };
  return Object.assign(C.auditChildren(f, { env }), { f });
});
// injected(run, key) — the audit's own process.env held key while children started, so its absence there means something.
const injected = (run, key) => assert.ok(run.spawns.some((s) => s.own[key] !== undefined), `fixture: ${key} entered the audit's process.env\n${run.ctx}`);

caseBegin("dotenv-value-reaches-no-audit-child", "bin/lib/audit-test-debt/cli.js");
test("audit: a .env / .env.local value the audit loads reaches no child", () => {
  const run = leakRun();
  for (const key of ["ATD_DOTENV_MARK", "ATD_LOCAL_MARK"]) {
    injected(run, key);
    assert.deepEqual(reached(run, key), [], `${key} leaked\n${run.ctx}`);
  }
});
caseEnd();

caseBegin("late-process-env-write-reaches-no-audit-child", "bin/lib/audit-test-debt/audit.js");
test("audit: a value written into process.env in the middle of the run reaches no later child", () => {
  const run = leakRun();
  injected(run, "ATD_LATE_MARK");
  assert.deepEqual(reached(run, "ATD_LATE_MARK"), [], run.ctx);
});
caseEnd();

caseBegin("launch-env-value-reaches-every-audit-child", "bin/lib/audit-test-debt/audit.js");
test("audit: a value of the launch env reaches every child", () => {
  const run = leakRun();
  assert.deepEqual([...new Set(reached(run, "ATD_LAUNCH_MARK"))].sort(), C.CHILDREN.slice().sort(), run.ctx);
});
caseEnd();

caseBegin("run-all-settings-win-over-the-launch-env", "bin/lib/audit-test-debt/audit.js");
test("audit: the plan listing and the suite get the audit's durations dir, file timeout and lane class over rival launch values", () => {
  const run = leakRun();
  for (const s of run.spawns.filter((x) => ["plan", "suite"].includes(x.child))) {
    assert.ok(C.samePath(s.env.RUN_ALL_DUR_DIR, run.f.p.durations), `${s.child}: RUN_ALL_DUR_DIR\n${run.ctx}`);
    assert.equal(s.env.RUN_ALL_TIMEOUT_SECONDS, "900", `${s.child}\n${run.ctx}`);
    assert.equal(s.env.TEST_LANES_CLASS, "maintenance", `${s.child}\n${run.ctx}`);
  }
});
caseEnd();

caseBegin("dotenv-only-bash-path-picks-no-audit-bash", "bin/lib/audit-test-debt/audit.js");
test("audit: an AGENTS_BASH_PATH held only by .env changes the bash of no child and starts no preflight probe", () => {
  const run = leakRun();
  injected(run, "AGENTS_BASH_PATH");
  for (const s of run.spawns) assert.equal(s.cmd, "bash", `${s.child}\n${run.ctx}`);
  assert.ok(!run.spawns.some((s) => s.child === "bash-probe"), `preflight probed the .env value\n${run.ctx}`);
});
caseEnd();

caseBegin("audit-without-launch-env-throws", "bin/lib/audit-test-debt/audit.js");
test("audit: without launchEnv it throws naming launchEnv and starts no child", () => {
  const f = S.auditedRepo();
  const started = [];
  const tan = { runSuite: () => { started.push("suite"); return null; }, runFile: () => { started.push("file"); return 1; } };
  const p = S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
  assert.throws(() => S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: p, dryRun: true, fileTimeout: 30, tan,
    forgeOf: () => assert.fail("a dry run reaches no forge"), out: () => {} }), /launchEnv/);
  assert.deepEqual(started, []);
});
caseEnd();

const TOOL_VALUES = { RUN_TL3: "tl3-of-tool-root", RUN_TL4: "tl4-of-tool-root", TL3_MODEL: "model-of-tool-root" };
const GIVEN_VALUES = { RUN_TL3: "tl3-of-given-root", RUN_TL4: "tl4-of-given-root", TL3_MODEL: "model-of-given-root" };
const rows = (map) => Object.entries(map).map(([k, v]) => `${k}=${v}`);

const fixture = C.once(() => {
  const tools = C.toolCopy();
  const f = C.launcherRepo(tools);
  fs.writeFileSync(path.join(tools, ".env"), rows(TOOL_VALUES).join("\n") + "\n");
  return { tools, f, cli: path.join(tools, "bin", "audit-test-debt") };
});
// One audit serves the given-root cases: the tool's root, the given root and the repo's .env.local all differ.
const givenRootRun = C.once(() => {
  const { f, cli } = fixture();
  const root = C.settingsRoot(rows(GIVEN_VALUES));
  const local = path.join(f.repo, ".env.local");
  fs.writeFileSync(local, C.CARRIED.map((k) => `${k}=of-env-local`).join("\n") + "\n");
  try { return { root, run: C.auditChildren(f, { cli, env: { AGENTS_MAIN_ROOT: root } }) }; } finally { fs.rmSync(local, { force: true }); }
});
const children = (run) => run.spawns.filter((s) => C.CHILDREN.includes(s.child));

caseBegin("carried-keys-reach-suite-and-rerun-without-agents-main-root", "bin/lib/audit-test-debt/cli.js");
test("audit: started without AGENTS_MAIN_ROOT, the suite and the re-run still get RUN_TL3 / RUN_TL4 / TL3_MODEL", () => {
  const { tools, f, cli } = fixture();
  const run = C.auditChildren(f, { cli });
  assert.deepEqual(run.suiteSeen, TOOL_VALUES, `suite\n${run.ctx}`);
  assert.deepEqual(run.rerunSeen, TOOL_VALUES, `re-run\n${run.ctx}`);
  for (const s of children(run)) {
    assert.ok(C.samePath(s.env.AGENTS_MAIN_ROOT, tools), `${s.child}: AGENTS_MAIN_ROOT is the root the audit read its settings from\n${run.ctx}`);
    for (const k of C.CARRIED) assert.equal(s.env[k], undefined, `${s.child}: ${k} comes from the settings, not from the audit's process.env\n${run.ctx}`);
  }
});
caseEnd();

caseBegin("given-agents-main-root-wins-over-the-tool-root", "bin/lib/audit-test-debt/cli.js");
test("audit: a given AGENTS_MAIN_ROOT other than the tool's own root reaches every child, and the suite and the re-run read it", () => {
  const { root, run } = givenRootRun();
  for (const s of children(run)) assert.ok(C.samePath(s.env.AGENTS_MAIN_ROOT, root), `${s.child}\n${run.ctx}`);
  assert.deepEqual(run.suiteSeen, GIVEN_VALUES, `suite\n${run.ctx}`);
  assert.deepEqual(run.rerunSeen, GIVEN_VALUES, `re-run\n${run.ctx}`);
});
caseEnd();

caseBegin("local-overlay-gives-suite-and-rerun-the-same-carried-keys", "bin/lib/audit-test-debt/audit.js");
test("audit: a .env.local that differs reaches no child, and the suite and the re-run get the same values in the same checkout", () => {
  const { run } = givenRootRun();
  for (const s of children(run)) for (const k of C.CARRIED) assert.equal(s.env[k], undefined, `${s.child}: ${k}\n${run.ctx}`);
  assert.deepEqual(Object.keys(run.suiteSeen).sort(), C.CARRIED.slice().sort(), `suite\n${run.ctx}`);
  assert.deepEqual(run.rerunSeen, run.suiteSeen, `the re-run reads what the suite read\n${run.ctx}`);
  const { f } = fixture();
  for (const s of children(run).filter((x) => ["suite", "local-run-file.sh"].includes(x.child))) {
    assert.ok(C.samePath(s.cwd, f.p.checkout), `${s.child} runs in the state checkout\n${run.ctx}`);
  }
});
caseEnd();
