"use strict";
// tests/skills/feature-3275-run-tests-scripts.js
// Tests: skills/run-tests/scripts/run-tests-driver.js, skills/run-tests/scripts/run-tests-driver/scope.js, skills/run-tests/scripts/run-tests-driver/settle.js, skills/run-tests/scripts/run-tests-driver/dispatch.js
// Tags: TL2, run-tests, directive-output, run-line, baseline, calibration, diff-scope, accept-sentinel, scope:issue-specific, issue-3275, issue-3115
// #3275: what the run-tests driver prints beyond the flow that feature-3331-drivers-workflow-run-tests.js
// covers: the accept forms, the baseline hints, the values after a calibration, and the diff the Tier 2
// judgment reads. #3115: what it prints when an earlier run or accept still counts.
// TL3 gap: a live /run-tests session running the RUN= lines (hooks seeing each sentinel), the
// AskUserQuestion dialog, the run_in_background notice. Mitigation: the driver only prints them
// and tests/hooks/feature-robust-workflow/workflow-mark.sh pins the hook side unchanged.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const SCRIPTS = path.join(ROOT, "skills", "run-tests", "scripts");
const DRIVER = path.join(SCRIPTS, "run-tests-driver.js");
const SCOPE = path.join(SCRIPTS, "run-tests-driver", "scope.js");

const restore = isolate();
// Without it the shared driver frame runs the CLIs of its own tree, the one under test.
delete process.env.AGENTS_MAIN_ROOT;
const { acceptSentinelForm } = require(path.join(ROOT, "hooks", "workflow-state", "reentry", "accept-gate.js"));
const { saveState } = require(path.join(ROOT, "bin", "workflow", "lib", "driver-state"));
const frame = require(path.join(ROOT, "bin", "lib", "skill-driver", "frame"));
const { chooseRange, changedFiles, isCredentialShaped, scopeOf } = require(SCOPE);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3275rt-"));
const NEUTRAL = path.join(TMP, "neutral");
const CACHE = path.join(TMP, "cache");
fs.mkdirSync(NEUTRAL);
gitInit(NEUTRAL); // the dispatch paths resolve from the main worktree of the driver's CWD
fs.mkdirSync(CACHE);
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});
const fwd = (p) => String(p).replace(/\\/g, "/");

// at(phase, point, result, cwd, {sid, input}) -> the stdout of one driver call over a session in that phase; sid
// names a session with a workflow state of its own, input is the JSON of --input.
let calls = 0;
function at(phase, point, result, cwd = NEUTRAL, { sid = `sid-3275-rt-${++calls}`, input } = {}) {
  const extra = result === undefined ? [] : ["--result", result];
  if (input !== undefined) {
    const file = path.join(TMP, `input-${++calls}.json`);
    fs.writeFileSync(file, JSON.stringify(input));
    extra.push("--input", fwd(file));
  }
  saveState(sid, "run-tests", { phase, cwd: fwd(cwd), tier1: [], changed: [], tests: ["tests/bin/a.js"] });
  const env = Object.assign({}, process.env, {
    AGENTS_MAIN_ROOT: ROOT,
    RUN_ALL_CACHE_DIR: CACHE,
    RUN_ALL_CONFIG_VAR_CMD: path.join(TMP, "no-such-config-var-cmd"),
  });
  for (const n of ["RUN_CALIBRATION", "TEST_MAX_LANES_PER_HOST", "TEST_MAX_LANES_PER_RUN"]) delete env[n];
  const r = spawnSync(process.execPath, [DRIVER, "--at", point, "--session", sid, ...extra], { cwd: NEUTRAL, env, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return String(r.stdout || "").replace(/\r/g, "");
}
const linesOf = (stdout, key) => stdout.split("\n").filter((l) => l.startsWith(`${key}=`));
const runs = (stdout) => [...linesOf(stdout, "RUN"), ...linesOf(stdout, "RUN_CONTINUE")];
// formBody(kind) -> the sentinel text of the accept form, between `<<` and ` <reason>`.
function formBody(kind) {
  const f = acceptSentinelForm(kind, "run_tests");
  return f.slice(f.indexOf("<<") + 2, f.indexOf(" <reason>"));
}

caseBegin("settle-accept-forms", "skills/run-tests/scripts/run-tests-driver/settle.js");
// #3262: over-limit is named only for a step held at its reentry limit.
test("an unrunnable run names the unrunnable accept form with its ask dialog, never as a RUN line", () => {
  const out = at("dispatched", "settle", "unrunnable");
  assert.ok(out.includes(formBody("run-tests-unrunnable")), out);
  assert.match(out, /ask (dialog|rule)/i);
  assert.match(out, /standalone Bash call/i);
  assert.match(out, /over-limit[^.]*reentry limit/i);
  assert.ok(runs(out).every((l) => !l.includes("ACCEPTED")), out);
});
// #3093: the dedicated baseline-unobserved sentinel is retired; block rows leave through the unrunnable exit.
test("baseline exit 1 names the unrunnable accept form for block rows, never as a RUN line", () => {
  const out = at("settled", "baseline", "1");
  assert.ok(out.includes(formBody("run-tests-unrunnable")), out);
  assert.ok(runs(out).every((l) => !l.includes("ACCEPTED")), out);
});
test("no baseline exit surfaces a retired accept sentinel", () => {
  for (const n of ["0", "1", "3", "4", "5", "6", "8", "10"]) {
    const out = at("settled", "baseline", n);
    assert.doesNotMatch(out, /BASELINE_UNOBSERVED_ACCEPTED|run-tests-baseline-unobserved|WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED/, `exit ${n}`);
  }
});
caseEnd();

caseBegin("settle-baseline-hints", "skills/run-tests/scripts/run-tests-driver/settle.js");
for (const [n, word] of [["1", /same turn|in this turn/], ["4", /merge base/], ["6", /rerun-list/], ["10", /NO_PROGRESS/]]) {
  test(`baseline exit ${n} names ${word.source}`, () => {
    const out = at("settled", "baseline", n);
    assert.deepStrictEqual(linesOf(out, "ACTION"), ["ACTION=blocked"], out);
    assert.match(out, word);
  });
}
test("the baseline call gets its 600000 ms timeout, and its failures are never cleared by an OFF sentinel", () => {
  assert.match(at("dispatched", "settle", "fail"), /timeout 600000/);
  assert.match(at("settled", "baseline", "1"), /Never use an OFF sentinel/);
});
caseEnd();

// mkCwd(name, statusLine) -> a fake worktree whose lanes-status tool prints statusLine.
function mkCwd(name, statusLine) {
  const d = path.join(TMP, name);
  fs.mkdirSync(path.join(d, "bin"), { recursive: true });
  fs.writeFileSync(path.join(d, "bin", "test-lanes-status.sh"), `#!/usr/bin/env bash\necho '${statusLine}'\n`);
  fs.writeFileSync(path.join(d, "bin", "calibrate-test-parallelism.sh"),
    "#!/usr/bin/env bash\nif [ \"${1-}\" = \"--dry-run\" ]; then printf 'plan: estimate_total_s=600\\n'; fi\nexit 0\n");
  return d;
}

caseBegin("calibration-verify", "skills/run-tests/scripts/run-tests-driver/dispatch.js");
test("verify probes again and reports source and os_match", () => {
  const out = at("calibrate", "calibrate", "verify", mkCwd("c-ver", "max_lanes_per_host=4 source=default record=missing"));
  assert.match(out, /source=default/);
  assert.match(out, /os_match=/);
  assert.match(out, /never calibrate again/);
});
test("the calibration itself runs in the background: the step right before its command says so", () => {
  const lines = at("calibrate", "calibrate", "calibrate").split("\n");
  const i = lines.findIndex((l) => l.startsWith("RUN_CONTINUE=") && l.includes("answer-calibration.sh"));
  assert.ok(i > 0, lines.join("\n"));
  assert.match(lines[i - 1], /^STEP=\d+ .*run_in_background: true.*completion notice/);
});
caseEnd();

// git(dir, ...args) -> stdout; a fixed identity so the fixture commits without the developer's config.
function git(dir, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", dir, ...args], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

caseBegin("diff-scope-range-choice", "skills/run-tests/scripts/run-tests-driver/scope.js");
test("chooseRange: the base_is_head field decides; an absent field compares the shas", () => {
  assert.strictEqual(chooseRange({ baseIsHead: "true", baseSha: "a", headSha: "b" }).range, "working-tree");
  assert.strictEqual(chooseRange({ baseIsHead: "false", baseSha: "a", headSha: "a" }).range, "committed");
  assert.strictEqual(chooseRange({ baseIsHead: "-", baseSha: "a", headSha: "a" }).range, "working-tree");
  assert.strictEqual(chooseRange({ baseSha: "a", headSha: "a" }).range, "working-tree", "absence is never read as false");
  assert.strictEqual(chooseRange({ baseSha: "a", headSha: "b" }).range, "committed");
  assert.ok(chooseRange({ baseIsHead: "true", baseSha: "a", headSha: "a" }).reason, "the choice carries its reason");
});
test("changedFiles: working tree includes untracked files; committed range does not", () => {
  const d = path.join(TMP, "repo");
  fs.mkdirSync(d);
  gitInit(d);
  fs.writeFileSync(path.join(d, "a.txt"), "1\n");
  git(d, "add", "a.txt");
  git(d, "commit", "-q", "-m", "base");
  const base = git(d, "rev-parse", "HEAD");
  fs.writeFileSync(path.join(d, "a.txt"), "2\n");
  fs.writeFileSync(path.join(d, "-dash.txt"), "u\n");
  assert.deepStrictEqual(changedFiles(d, { range: "working-tree", base }).map(fwd).sort(), ["-dash.txt", "a.txt"]);
  git(d, "add", "a.txt");
  git(d, "commit", "-q", "-m", "next");
  assert.deepStrictEqual(changedFiles(d, { range: "committed", base }).map(fwd), ["a.txt"]);
});
test("isCredentialShaped flags .env files and passes source files", () => {
  assert.strictEqual(isCredentialShaped(".env"), true);
  assert.strictEqual(isCredentialShaped("sub/.env.local"), true);
  assert.strictEqual(isCredentialShaped("src/app.js"), false);
});
caseEnd();

// scopeRepo(name) -> a repo on `main` with one commit and no origin: the real resolver falls to its `main` guess.
function scopeRepo(name) {
  const d = path.join(TMP, name);
  fs.mkdirSync(d);
  gitInit(d);
  fs.writeFileSync(path.join(d, "a.txt"), "base-a\n");
  fs.writeFileSync(path.join(d, "b.txt"), "base-b\n");
  git(d, "add", "a.txt", "b.txt");
  git(d, "commit", "-q", "-m", "base");
  git(d, "branch", "-M", "main");
  return d;
}
// scope(dir) -> {kv, files: CHANGED= / EXCLUDED= lines sorted, body: the text after DIFF_BODY:, text}.
function scope(dir) {
  const text = frame.renderBody(scopeOf({ cli: frame.cli }, dir).body);
  const at0 = text.indexOf("\nDIFF_BODY:\n");
  assert.ok(at0 > 0, text);
  const head = text.slice(0, at0);
  return { kv: frame.parseKv(head), files: head.split("\n").filter((l) => /^(CHANGED|EXCLUDED)=/.test(l)).sort(), body: text.slice(at0 + 12), text };
}

caseBegin("diff-scope-diff-body", "skills/run-tests/scripts/run-tests-driver/scope.js");
test("working tree: tracked and untracked content reach the diff body, a credential file only its name", () => {
  const d = scopeRepo("scope-wt");
  fs.writeFileSync(path.join(d, "a.txt"), "tracked-edit-3275\n");
  fs.writeFileSync(path.join(d, "-dash.txt"), "untracked-dash-3275\n");
  fs.writeFileSync(path.join(d, ".env"), "DEMO=fake-marker-3275\n");
  const o = scope(d);
  assert.strictEqual(o.kv.RANGE, "working-tree");
  assert.strictEqual(o.kv.BASE, git(d, "rev-parse", "HEAD"));
  assert.deepStrictEqual(o.files, ['CHANGED="-dash.txt"', 'CHANGED="a.txt"', 'EXCLUDED=".env"']);
  assert.match(o.body, /^DIFF: -base-a$/m);
  assert.match(o.body, /^DIFF: \+tracked-edit-3275$/m);
  assert.match(o.body, /^DIFF: \+untracked-dash-3275$/m);
  assert.ok(!o.text.includes("fake-marker-3275"), o.text);
});
test("committed range: only the committed file and its content, nothing from the working tree", () => {
  const d = scopeRepo("scope-committed");
  const base = git(d, "rev-parse", "HEAD");
  git(d, "checkout", "-q", "-b", "feature/x");
  fs.writeFileSync(path.join(d, "a.txt"), "committed-edit-3275\n");
  git(d, "commit", "-q", "-a", "-m", "next");
  fs.writeFileSync(path.join(d, "b.txt"), "dirty-edit-3275\n");
  fs.writeFileSync(path.join(d, "new.txt"), "untracked-new-3275\n");
  const o = scope(d);
  assert.strictEqual(o.kv.RANGE, "committed");
  assert.strictEqual(o.kv.BASE, base);
  assert.deepStrictEqual(o.files, ['CHANGED="a.txt"']);
  assert.match(o.body, /^DIFF: \+committed-edit-3275$/m);
  assert.ok(!/dirty-edit-3275|untracked-new-3275/.test(o.text), o.text);
});
caseEnd();

// The #3115 groups share one fixture: a second kit would number its repos over the first one's.
const X = require("../hooks/feature-3093-block-accept/fixture");
after(() => X.cleanup());
const shared = { test, at, linesOf, X, K: require("../hooks/feature-3115-accept-carry/carry-kit")(X) };

caseBegin("baseline-accepted-but-pending", "skills/run-tests/scripts/run-tests-driver/settle.js");
require("./feature-3275-run-tests-scripts/baseline-remaining")(shared);
caseEnd();

caseBegin("settle-settled-or-undigested", "skills/run-tests/scripts/run-tests-driver/settle.js");
require("./feature-3275-run-tests-scripts/settled-status")(shared);
caseEnd();

caseBegin("partial-rerun-guidance", "skills/run-tests/scripts/run-tests-driver/settle.js");
require("./feature-3275-run-tests-scripts/partial-rerun")(shared);
caseEnd();
