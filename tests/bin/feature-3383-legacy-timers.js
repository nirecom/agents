"use strict";
// Tests: bin/cron-jobs, bin/nightly-jobs, bin/audit-test-debt, bin/lib/cron-jobs/legacy-entry.js, hooks/lib/cron-jobs/job-log.js
// Tags: TL2, scope:issue-specific, cron-jobs, issue-3383, migration, legacy, timer, job-log
// TL3 gap (what this test does NOT catch):
// - whether an old timer already registered on a real host starts the new entry after the checkout is updated
// - whether the OS stops the process that deletes the timer it was started by
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("./feature-3383-reconcile/fixture");

const { timer, STALE } = F;
const LIMIT = { timeout: 90000 };
const NEW_ONLY = ["cron-jobs:loaded"];

// A copy of the real entries in a temp tree, over fake modules that record how they were called.
const TREE = F.at("tree");
const SEEN = F.at("seen.jsonl");
const FAKE_HEAD = `"use strict";\nconst rec = (o) => require("node:fs").appendFileSync(${JSON.stringify(SEEN)}, JSON.stringify(o) + "\\n");\n`;
function entry(bin, args, o = {}) {
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(TREE, rel)), { recursive: true }); fs.writeFileSync(path.join(TREE, rel), text); };
  fs.rmSync(TREE, { recursive: true, force: true });
  fs.rmSync(SEEN, { force: true });
  const real = path.join(F.ROOT, "bin", bin);
  assert.ok(fs.existsSync(real), `bin/${bin} does not exist`);
  put(`bin/${bin}`, fs.readFileSync(real, "utf8"));
  put("bin/lib/cron-jobs/cli.js", `${FAKE_HEAD}exports.main = async (argv) => { rec({ cli: argv }); return ${o.exit || 0}; };\n`);
  put("bin/lib/audit-test-debt/cli.js", `${FAKE_HEAD}exports.main = (argv) => { rec({ audit: argv }); return ${o.exit || 0}; };\n`);
  put("bin/lib/cron-jobs/legacy-entry.js", `${FAKE_HEAD}exports.afterAudit = () => { rec({ after: true }); return ${JSON.stringify(o.after || { called: false, line: null })}; };\n`);
  const r = spawnSync(process.execPath, [path.join(TREE, "bin", bin), ...args], { cwd: F.TMP, encoding: "utf8", timeout: 30000, windowsHide: true });
  const seen = fs.existsSync(SEEN) ? fs.readFileSync(SEEN, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { status: r.status, text: `${r.stdout}${r.stderr}`, seen };
}

caseBegin("bin cron-jobs hands its arguments to the CLI", "bin/cron-jobs");
for (const exit of [0, 1, 2, 3]) {
  test(`exit ${exit} of the CLI is the exit code`, LIMIT, () => {
    const r = entry("cron-jobs", ["reconcile", "--from", "pm"], { exit });
    assert.deepStrictEqual([r.status, r.seen], [exit, [{ cli: ["reconcile", "--from", "pm"] }]], r.text);
  });
}
caseEnd();

caseBegin("bin nightly-jobs only starts the new runner", "bin/nightly-jobs");
for (const [label, args, exit, want] of [
  ["as the old timers call it", ["--bash", "/fx/my bash"], 0, ["run", "--timer", "nightly-jobs", "--bash", "/fx/my bash"]],
  ["without --bash", [], 0, ["run", "--timer", "nightly-jobs"]],
  ["a failing run", ["--bash", "/fx/bash"], 1, ["run", "--timer", "nightly-jobs", "--bash", "/fx/bash"]],
]) {
  test(`${label}: exit ${exit}`, LIMIT, () => {
    const r = entry("nightly-jobs", args, { exit });
    assert.deepStrictEqual([r.status, r.seen], [exit, [{ cli: want }]], `${label}: ${r.text}`);
  });
}
caseEnd();

caseBegin("bin audit-test-debt keeps the exit code of the audit", "bin/audit-test-debt");
for (const [label, after] of [
  ["nothing to migrate", { called: false, line: null }],
  ["the reconcile failed", { called: true, line: "fixture: reconcile failed" }],
  ["the reconcile was cut off", { called: true, line: "fixture: reconcile timed out" }],
]) {
  for (const exit of [0, 1, 3]) {
    test(`${label}, audit exit ${exit}: the audit runs first and its exit code stays`, LIMIT, () => {
      const r = entry("audit-test-debt", ["--dry-run"], { exit, after });
      assert.deepStrictEqual([r.status, r.seen], [exit, [{ audit: ["--dry-run"] }, { after: true }]], `${label}: ${r.text}`);
      if (after.line) assert.ok(r.text.includes(after.line), `${label}: the line is not shown: ${r.text}`);
    });
  }
}
caseEnd();

const OK = { ok: true, status: 0, signal: null, stdout: "", stderr: "" };
const FAILED = { ok: false, status: 1, signal: null, stdout: "", stderr: "fixture", error: "fixture: exit 1" };
const CUT = { ok: false, status: null, signal: "SIGTERM", stdout: "", stderr: "", error: Object.assign(new Error("fixture"), { code: "ETIMEDOUT" }) };
async function afterAudit(timers, o = {}) {
  F.reset();
  F.seedTimers(...timers);
  const spawned = [];
  const scheduler = F.fakeScheduler(o.scheduler);
  const got = await F.load("bin/lib/cron-jobs/legacy-entry.js").afterAudit({
    scheduler, env: o.env || {}, timeoutMs: o.timeoutMs, spawnReconcile: (...a) => { spawned.push(JSON.stringify(a)); return o.reply || OK; },
  });
  return { got, spawned, lists: F.calls("list").length };
}

caseBegin("when the end of an audit starts a reconcile", "bin/lib/cron-jobs/legacy-entry.js");
for (const [label, timers, o, called] of [
  ["the old audit timer is loaded", [timer("audit-test-debt")], {}, true],
  ["the old audit timer is disabled", [timer("audit-test-debt", { state: "disabled" })], {}, true],
  ["only a definition file of it is left", [timer("audit-test-debt", { state: "file-only" })], {}, true],
  ["it stands beside the other names", [timer("cron-jobs"), timer("nightly-jobs"), timer("audit-test-debt")], {}, true],
  ["only the old nightly-jobs timer is there", [timer("nightly-jobs")], {}, false],
  ["only the new timer is there", [timer("cron-jobs")], {}, false],
  ["there is no timer", [], {}, false],
  ["the list cannot be read", [timer("audit-test-debt")], { scheduler: { listFails: true } }, false],
]) {
  test(`${label}: ${called ? "one reconcile from legacy-audit" : "nothing is started"}`, LIMIT, async () => {
    const r = await afterAudit(timers, o);
    assert.deepStrictEqual([r.got.called, r.spawned.length, F.calls()], [called, called ? 1 : 0, []], label);
    if (called) assert.match(r.spawned[0], /legacy-audit/, label);
  });
}
test("under a runner (CRON_JOBS_RUN_ID) not even the list is read", LIMIT, async () => {
  const r = await afterAudit([timer("audit-test-debt")], { env: { CRON_JOBS_RUN_ID: "fixture-run" } });
  assert.deepStrictEqual([r.got.called, r.spawned, r.lists], [false, [], 0]);
});
for (const [label, reply] of [["a failed reconcile", FAILED], ["a reconcile that was cut off", CUT]]) {
  test(`${label} is told in one line and does not throw`, LIMIT, async () => {
    const { got } = await afterAudit([timer("audit-test-debt")], { reply });
    assert.strictEqual(got.called, true, label);
    assert.match(String(got.line), /^[^\n]*\S[^\n]*$/, label);
    assert.notStrictEqual(got.line, null, label);
  });
}
for (const [label, timeoutMs, want] of [["6 minutes by default", undefined, 360000], ["the given limit", 1234, 1234]]) {
  test(`the reconcile gets a time limit: ${label}`, LIMIT, async () => {
    const { spawned } = await afterAudit([timer("audit-test-debt")], { timeoutMs });
    assert.ok(String(spawned[0]).includes(String(want)), `${label}: ${spawned[0]}`);
  });
}
caseEnd();

// How each old timer reaches reconcile(): through the runner it starts, or through the end of an audit.
const ENTRIES = [
  { bin: "nightly-jobs", own: "nightly-jobs", spec: { from: "runner", timer: "nightly-jobs", holdsRunner: true } },
  { bin: "audit-test-debt", own: "audit-test-debt", spec: { from: "legacy-audit" } },
];
function migrate(e, timers, action) {
  F.reset();
  F.seedTimers(...timers);
  F.writeJson(F.OLD_MARKER, { ts: "2026-12-01T00:00:00.000Z", scheduler: "task-scheduler", node: "/fx/node" });
  const r = F.runChild({ ...e.spec, action });
  assert.strictEqual(r.status, 0, r.stderr);
  return { code: r.result.code, releases: F.calls("release").map((c) => c.args.timer), registers: F.calls("register").length };
}
const OLD_TWO = (over) => [timer("nightly-jobs", over), timer("audit-test-debt", over)];

caseBegin("the old names leave with the starting timer last", "bin/lib/cron-jobs/legacy-entry.js");
for (const e of ENTRIES) {
  for (const [label, timers, registers] of [
    ["both old timers and a wanted new one", [...OLD_TWO(), timer("cron-jobs")], 0],
    ["both old timers and a new one with old times", [...OLD_TWO(), timer("cron-jobs", STALE)], 1],
    ["both old timers alone", OLD_TWO(), 1],
    ["both old timers disabled", OLD_TWO({ state: "disabled" }), 1],
    ["both old timers as definition files", OLD_TWO({ state: "file-only" }), 1],
    ["old timers loaded, the new one only a definition file", [...OLD_TWO(), timer("cron-jobs", { state: "file-only" })], 1],
  ]) {
    test(`from ${e.bin}, ${label}: migrated`, LIMIT, () => {
      const r = migrate(e, timers, "run");
      assert.deepStrictEqual(r, { code: 0, releases: [e.own], registers }, label);
      assert.deepStrictEqual([F.nameState(), (F.readJson(F.MARKER) || {}).name, fs.existsSync(F.OLD_MARKER)], [NEW_ONLY, "cron-jobs", false], label);
    });
    test(`from ${e.bin}, ${label}, not the primary host: all released, nothing registered`, LIMIT, () => {
      assert.deepStrictEqual(migrate(e, timers, "release"), { code: 0, releases: [e.own], registers: 0 }, label);
      assert.deepStrictEqual([F.timers(), fs.existsSync(F.MARKER), fs.existsSync(F.OLD_MARKER)], [[], false, false], label);
    });
  }
  test(`from ${e.bin}, old timers loaded and the new one disabled by hand: nothing is lost`, LIMIT, () => {
    const timers = [...OLD_TWO(), timer("cron-jobs", { state: "disabled" })];
    assert.deepStrictEqual(migrate(e, timers, "run"), { code: 3, releases: [], registers: 0 });
    assert.deepStrictEqual(F.nameState(), ["audit-test-debt:loaded", "cron-jobs:disabled", "nightly-jobs:loaded"]);
  });
}
test("the installer registers over a disabled new name and then removes the old ones", LIMIT, () => {
  const r = migrate({ spec: { from: "installer" } }, [...OLD_TWO(), timer("cron-jobs", { state: "disabled" })], "run");
  assert.deepStrictEqual([r.code, r.registers, F.nameState()], [0, 1, NEW_ONLY]);
});
caseEnd();

const GENERATIONS = [".3", ".2", ".1", ""];
const OLD_LOG = path.join(F.LOGS, "nightly-jobs.jsonl");
const oldRow = (g) => ({ ts: "2026-12-01T03:00:00.000Z", name: `old${g}`, exit_code: 0, duration_ms: 1000 });
const NEW_ROW = { ts: "2026-12-10T03:00:00.000Z", event: "start", run_id: "fixture-run", name: "new", targets: [] };
function seedLogs(only = GENERATIONS) {
  F.reset();
  for (const g of only) F.writeJson(OLD_LOG + g, `${JSON.stringify(oldRow(g))}\n`);
}
const names = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).name) : null);
const logState = () => GENERATIONS.map((g) => [names(F.JOB_LOG + g), names(OLD_LOG + g)]);
const MIGRATED = [[["old.3"], null], [["old.2"], null], [["old.1"], null], [["old", "new"], null]];
const jobLog = () => F.load("hooks/lib/cron-jobs/job-log.js");
const write = () => { const r = jobLog().appendStart(NEW_ROW); assert.strictEqual(r.ok, true, String(r.error)); };

caseBegin("the old job log moves to the new name before the first row", "hooks/lib/cron-jobs/job-log.js");
test("every generation keeps its place, and a second write moves nothing", LIMIT, () => {
  seedLogs();
  write();
  assert.deepStrictEqual(logState(), MIGRATED);
  assert.deepStrictEqual(jobLog().readRows().map((r) => r.name).sort(), ["new", "old", "old.1", "old.2", "old.3"]);
  write();
  assert.deepStrictEqual(logState()[3], [["old", "new", "new"], null]);
});
for (const [label, only] of [["no old log", []], ["only the live old log", [""]], ["a missing generation", [".2", ""]]]) {
  test(`${label}: what exists is moved and the row is written`, LIMIT, () => {
    seedLogs(only);
    write();
    assert.deepStrictEqual(logState(), GENERATIONS.map((g) => [[...(only.includes(g) ? [`old${g}`] : []), ...(g === "" ? ["new"] : [])], null]).map(([n, o]) => [n.length ? n : null, o]));
  });
}
test("a generation that already has the new name is not overwritten", LIMIT, () => {
  seedLogs([".1", ""]);
  F.writeJson(`${F.JOB_LOG}.1`, `${JSON.stringify({ ...oldRow(""), name: "kept" })}\n`);
  write();
  assert.deepStrictEqual([names(`${F.JOB_LOG}.1`), names(`${OLD_LOG}.1`), names(F.JOB_LOG)], [["kept"], ["old.1"], ["old", "new"]]);
});
const STOPPER = `const F = require(process.argv[1]); const fs = require("node:fs"); let n = 0;
F.load("hooks/lib/cron-jobs/job-log.js").migrateLegacyLog({ rename: (a, b) => { fs.renameSync(a, b); n += 1; if (n === Number(process.argv[2])) process.exit(41); } });`;
GENERATIONS.forEach((g, i) => {
  test(`stopped right after renaming generation ${g || "live"}: the next write finishes the rest`, LIMIT, () => {
    seedLogs();
    const r = spawnSync(process.execPath, ["-e", STOPPER, require.resolve("./feature-3383-reconcile/fixture"), String(i + 1)], { cwd: F.TMP, encoding: "utf8", timeout: 30000, windowsHide: true });
    assert.strictEqual(r.status, 41, r.stderr);
    assert.deepStrictEqual(logState(), GENERATIONS.map((x, k) => (k <= i ? [[`old${x}`], null] : [null, [`old${x}`]])), "the generations are not renamed oldest first");
    write();
    assert.deepStrictEqual(logState(), MIGRATED);
  });
});
test("a generation that cannot be renamed is still read under its old name", LIMIT, () => {
  seedLogs();
  jobLog().migrateLegacyLog({
    rename: (a, b) => {
      if (String(a).endsWith(".2")) throw Object.assign(new Error("fixture"), { code: "EPERM" });
      fs.renameSync(a, b);
    },
  });
  assert.deepStrictEqual(names(`${OLD_LOG}.2`), ["old.2"]);
  assert.ok(jobLog().readRows().some((r) => r.name === "old.2"), "the rows of the failed generation are lost");
});
caseEnd();
