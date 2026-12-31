"use strict";
// tests/skills/feature-3275-run-tests-scripts.js
// Tests: skills/run-tests/scripts/next-action.js, skills/run-tests/scripts/calibration-driver.js, skills/run-tests/scripts/diff-scope-driver.js
// Tags: TL2, run-tests, directive-output, run-line, baseline, calibration, diff-scope, accept-sentinel, scope:issue-specific, issue-3275, issue-3115
// #3275 commit 4: RNT-9 / RNT-6a / RNT-3 move into scripts printing the shared directive contract
// (ACTION= / NEXT_HINT='..' / ordered RUN= lines / ask_user). A hook-observed operation is printed
// as a RUN= line for the model's own standalone Bash call, never executed by the script.
// TL3 gap: a live /run-tests session running the RUN= lines (hooks seeing each sentinel), the
// AskUserQuestion dialog, the run_in_background notice. Mitigation: the scripts are pure printers
// and tests/hooks/feature-robust-workflow/workflow-mark.sh pins the hook side unchanged.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Assumed output contract: RUN= repeats in run order; NEXT_HINT / REASON are single-quoted; when the
// model must run RUN= lines, ACTION is none of blocked / abort / ask_user (expected `run`).
const ROOT = path.resolve(__dirname, "..", "..");
const SCRIPTS = path.join(ROOT, "skills", "run-tests", "scripts");
const NEXT_ACTION = path.join(SCRIPTS, "next-action.js");
const CAL_DRIVER = path.join(SCRIPTS, "calibration-driver.js");
const DIFF_DRIVER = path.join(SCRIPTS, "diff-scope-driver.js");
const { acceptSentinelForm } = require(path.join(ROOT, "hooks", "workflow-state", "reentry", "accept-gate.js"));

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3275rt-"));
const NEUTRAL = path.join(TMP, "neutral");
const CACHE = path.join(TMP, "cache");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(CACHE);
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});
const fwd = (p) => String(p).replace(/\\/g, "/");

// run(script, args) -> {status, stdout, stderr} from a neutral cwd, the worktree as AGENTS_MAIN_ROOT.
function run(script, args) {
  const env = Object.assign({}, process.env, {
    AGENTS_MAIN_ROOT: ROOT,
    RUN_ALL_CACHE_DIR: CACHE,
    RUN_ALL_CONFIG_VAR_CMD: path.join(TMP, "no-such-config-var-cmd"),
  });
  for (const n of ["RUN_CALIBRATION", "TEST_MAX_LANES_PER_HOST", "TEST_MAX_LANES_PER_RUN"]) delete env[n];
  const r = spawnSync(process.execPath, [script, ...args], { cwd: NEUTRAL, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
}
// parse(stdout) -> {kv: first value per key, run: RUN= values in order}; one pair of enclosing quotes is dropped.
function parse(stdout) {
  const kv = {};
  const runs = [];
  for (const line of stdout.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") v = v.slice(1, -1);
    if (m[1] === "RUN") runs.push(v);
    else if (!(m[1] in kv)) kv[m[1]] = v;
  }
  return { kv, run: runs };
}
const PENDING = 'echo "<<WORKFLOW_MARK_STEP_run_tests_pending>>"';
const SID = "sid-3275-rt";
const WT = fwd(path.join(TMP, "wt"));
function assertRunAction(o) {
  assert.ok(o.kv.ACTION, "ACTION= line present");
  assert.ok(!["blocked", "abort", "ask_user"].includes(o.kv.ACTION), `ACTION=${o.kv.ACTION} lets the model run the RUN= lines`);
}
// formBody(kind) -> the sentinel text of the accept form, between `<<` and ` <reason>`.
function formBody(kind) {
  const f = acceptSentinelForm(kind, "run_tests");
  return f.slice(f.indexOf("<<") + 2, f.indexOf(" <reason>"));
}

// next-action.js --status <pass|fail|timeout|runner-error|unrunnable|skip> --session <sid> --worktree <p>
//   pass -> RUN next-step --advance --step run_tests --complete --next; fail|timeout|runner-error ->
//   RUN pending sentinel, then RUN bin/run-tests-baseline; skip|unrunnable -> RUN pending sentinel only
//   (unrunnable names acceptSentinelForm("run-tests-unrunnable") in its hint, never as RUN=).
// next-action.js --baseline-exit <n> --session <sid> --worktree <p> [--stderr-file <f>]
//   0 -> RUN next-step --next; 8 -> RUN the baseline again; 1/3/4/5/6/10 -> ACTION=blocked, no RUN
//   (6 names rerun-list, 10 NO_PROGRESS); 1 names the generic unrunnable accept form in the hint
//   (#3093), never as RUN=; the retired baseline-unobserved sentinel is never surfaced. Only the
//   pass RUN= line carries --complete. A BASELINE_REMAINING: line in <f> changes the hint of 1 (#3115).
//   Bad --status, non-numeric exit, unknown flag, shell metacharacters in --session -> exit 2, no RUN.
const na = (args) => run(NEXT_ACTION, args);
const status = (s) => na(["--status", s, "--session", SID, "--worktree", WT]);
const baseline = (n, extra = []) => na(["--baseline-exit", String(n), "--session", SID, "--worktree", WT, ...extra]);

caseBegin("next-action-status-branches", "skills/run-tests/scripts/next-action.js");
test("pass prints one advance RUN line that completes run_tests", () => {
  const r = status("pass");
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assertRunAction(o);
  assert.strictEqual(o.run.length, 1, `RUN lines: ${JSON.stringify(o.run)}`);
  assert.match(o.run[0], /bin\/workflow\/next-step" --advance --step run_tests --complete --next$/);
});
for (const s of ["fail", "timeout", "runner-error"]) {
  test(`${s} prints the pending sentinel, then the baseline command, and never --complete`, () => {
    const r = status(s);
    assert.strictEqual(r.status, 0, r.stderr);
    const o = parse(r.stdout);
    assertRunAction(o);
    assert.strictEqual(o.run.length, 2, `RUN lines: ${JSON.stringify(o.run)}`);
    assert.strictEqual(o.run[0], PENDING);
    assert.match(o.run[1], /^bash "\$AGENTS_MAIN_ROOT\/bin\/run-tests-baseline" --session sid-3275-rt --worktree /);
    assert.ok(o.run.every((l) => !l.includes("--complete")));
  });
}
test("skip prints only the pending sentinel", () => {
  const r = status("skip");
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(parse(r.stdout).run, [PENDING]);
});
test("unrunnable names the unrunnable accept form in the hint, never as a RUN line", () => {
  const r = status("unrunnable");
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.deepStrictEqual(o.run, [PENDING]);
  assert.ok(r.stdout.includes(formBody("run-tests-unrunnable")), r.stdout);
});
caseEnd();

caseBegin("next-action-baseline-exits", "skills/run-tests/scripts/next-action.js");
test("baseline exit 0 runs next-step --next", () => {
  const r = baseline(0);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assertRunAction(o);
  assert.strictEqual(o.run.length, 1);
  assert.match(o.run[0], /bin\/workflow\/next-step" --next$/);
});
test("baseline exit 8 re-runs the same baseline command", () => {
  const r = baseline(8);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assertRunAction(o);
  assert.strictEqual(o.run.length, 1);
  assert.match(o.run[0], /bin\/run-tests-baseline" --session sid-3275-rt --worktree /);
});
for (const [n, word] of [[1, ""], [3, ""], [4, ""], [5, ""], [6, "rerun-list"], [10, "NO_PROGRESS"]]) {
  test(`baseline exit ${n} blocks with no RUN line`, () => {
    const r = baseline(n);
    assert.strictEqual(r.status, 0, r.stderr);
    const o = parse(r.stdout);
    assert.strictEqual(o.kv.ACTION, "blocked");
    assert.deepStrictEqual(o.run, []);
    if (word) assert.ok((o.kv.NEXT_HINT || "").includes(word), `NEXT_HINT names ${word}: ${o.kv.NEXT_HINT}`);
  });
}
// #3093: the dedicated baseline-unobserved sentinel is retired; block rows leave run_tests through the
// generic unrunnable exit, so exit 1 names that form in its hint and never the retired one.
test("baseline exit 1 names the generic run-tests-unrunnable accept form in the hint, never as a RUN line", () => {
  const r = baseline(1);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(formBody("run-tests-unrunnable")), r.stdout);
  assert.ok(parse(r.stdout).run.every((l) => !l.includes("ACCEPTED")), r.stdout);
});
test("a stderr naming the retired baseline-unobserved sentinel no longer surfaces that sentinel", () => {
  const f = path.join(TMP, "baseline.err");
  fs.writeFileSync(f, "baseline unobserved; accept with WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED\n");
  for (const n of [1, 8, 10]) {
    const r = baseline(n, ["--stderr-file", fwd(f)]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes("BASELINE_UNOBSERVED_ACCEPTED"), `exit ${n}: ${r.stdout}`);
    assert.ok(!r.stdout.includes("run-tests-baseline-unobserved"), `exit ${n}: ${r.stdout}`);
    assert.ok(parse(r.stdout).run.every((l) => !l.includes("ACCEPTED")), `exit ${n}`);
  }
});
caseEnd();

caseBegin("next-action-rejects-bad-arguments", "skills/run-tests/scripts/next-action.js");
for (const [label, args] of [
  ["unknown status", ["--status", "green", "--session", SID, "--worktree", WT]],
  ["non-numeric exit", ["--baseline-exit", "x1", "--session", SID, "--worktree", WT]],
  ["session with ;", ["--status", "pass", "--session", "a;b", "--worktree", WT]],
  ["session with $(", ["--status", "pass", "--session", "$(x)", "--worktree", WT]],
  ["unknown flag", ["--status", "pass", "--session", SID, "--worktree", WT, "--bogus"]],
]) {
  test(`${label} -> exit 2 and no RUN line`, () => {
    const r = na(args);
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.deepStrictEqual(parse(r.stdout).run, []);
  });
}
caseEnd();

// calibration-driver.js --cwd <c> --session <s> [--answer calibrate|defer | --phase verify]
//   start: probe none -> ACTION=done; probe ask, first this session -> ACTION=ask_user carrying
//   run-tests.calibrate, QUESTION percent-encoded; again in the same session -> done, notice in hint.
//   --answer calibrate -> RUN PAUSE sentinel, RUN answer-calibration.sh calibrate --cwd --session, RUN
//   RESUME sentinel (hint names run_in_background); --answer defer -> done, no RUN; --phase verify ->
//   done, source= and os_match= in the hint. Bad arguments -> exit 2.
// mkCwd(name, statusLine) -> a fake worktree (the feature-2079 _fixture.sh mk_cwd, in JS); null = no tool.
function mkCwd(name, statusLine) {
  const d = path.join(TMP, name);
  fs.mkdirSync(path.join(d, "bin"), { recursive: true });
  if (statusLine === null) return fwd(d);
  fs.writeFileSync(path.join(d, "bin", "test-lanes-status.sh"), `#!/usr/bin/env bash\necho '${statusLine}'\n`);
  fs.writeFileSync(path.join(d, "bin", "calibrate-test-parallelism.sh"),
    "#!/usr/bin/env bash\nif [ \"${1-}\" = \"--dry-run\" ]; then printf 'plan: estimate_total_s=600\\n'; fi\nexit 0\n");
  return fwd(d);
}
const DEFAULT_LINE = "max_lanes_per_host=4 source=default record=missing";
const cal = (args) => run(CAL_DRIVER, args);

caseBegin("calibration-driver-start", "skills/run-tests/scripts/calibration-driver.js");
test("no lanes-status tool -> done, no RUN line", () => {
  const r = cal(["--cwd", mkCwd("c-none", null), "--session", "sid-cal-none"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "done");
  assert.deepStrictEqual(o.run, []);
});
test("a pinned value -> done, no RUN line", () => {
  const r = cal(["--cwd", mkCwd("c-pin", "max_lanes_per_host=4 source=env"), "--session", "sid-cal-pin"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "done");
  assert.deepStrictEqual(o.run, []);
});
test("first ask of the session -> ask_user run-tests.calibrate; the second -> done with the notice", () => {
  const c = mkCwd("c-ask", DEFAULT_LINE);
  const r1 = cal(["--cwd", c, "--session", "sid-cal-ask"]);
  assert.strictEqual(r1.status, 0, r1.stderr);
  const o1 = parse(r1.stdout);
  assert.strictEqual(o1.kv.ACTION, "ask_user");
  assert.ok(r1.stdout.includes("run-tests.calibrate"), r1.stdout);
  assert.ok(o1.kv.QUESTION && !/\s/.test(o1.kv.QUESTION), `QUESTION is percent-encoded: ${o1.kv.QUESTION}`);
  assert.deepStrictEqual(o1.run, []);
  const o2 = parse(cal(["--cwd", c, "--session", "sid-cal-ask"]).stdout);
  assert.strictEqual(o2.kv.ACTION, "done");
  assert.ok((o2.kv.NEXT_HINT || "").includes("calibrate-test-parallelism"), `notice in hint: ${o2.kv.NEXT_HINT}`);
});
caseEnd();

caseBegin("calibration-driver-answers", "skills/run-tests/scripts/calibration-driver.js");
test("calibrate -> PAUSE, background calibrate, RESUME as three ordered RUN lines", () => {
  const r = cal(["--cwd", mkCwd("c-cal", DEFAULT_LINE), "--session", "sid-cal-go", "--answer", "calibrate"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assertRunAction(o);
  assert.strictEqual(o.run.length, 3, JSON.stringify(o.run));
  assert.strictEqual(o.run[0], 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: [for=run_tests] run-tests calibration>>"');
  assert.ok(o.run[1].includes('skills/run-tests/scripts/answer-calibration.sh" calibrate --cwd '), o.run[1]);
  assert.ok(o.run[1].includes("--session sid-cal-go"), o.run[1]);
  assert.strictEqual(o.run[2], 'echo "<<WORKFLOW_NEXT_STEP_RESUME: run-tests calibration done>>"');
  assert.ok((o.kv.NEXT_HINT || "").includes("run_in_background"), o.kv.NEXT_HINT);
});
test("defer -> done, no RUN line", () => {
  const r = cal(["--cwd", mkCwd("c-def", DEFAULT_LINE), "--session", "sid-cal-def", "--answer", "defer"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "done");
  assert.deepStrictEqual(o.run, []);
});
test("verify re-probes and reports source and os_match", () => {
  const r = cal(["--cwd", mkCwd("c-ver", DEFAULT_LINE), "--session", "sid-cal-ver", "--phase", "verify"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "done");
  assert.ok(/source=default/.test(o.kv.NEXT_HINT || "") && /os_match=/.test(o.kv.NEXT_HINT || ""), o.kv.NEXT_HINT);
});
test("bad arguments -> exit 2", () => {
  const c = mkCwd("c-bad", DEFAULT_LINE);
  for (const args of [["--cwd", c, "--session", "a;b"], ["--cwd", c, "--session", "s", "--answer", "later"], ["--cwd", c, "--session", "s", "--bogus"]]) {
    const r = cal(args);
    assert.strictEqual(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.deepStrictEqual(parse(r.stdout).run, []);
  }
});
caseEnd();

// diff-scope-driver.js exports chooseRange({baseIsHead, baseSha, headSha}) -> {range, reason} with range
// `working-tree` | `committed` (an absent / `-` field compares the shas, never reads as false),
// changedFiles(cwd, {range, base}) -> paths, isCredentialShaped(path) -> bool. CLI: unknown arg -> exit 2.
// git(dir, ...args) -> stdout; a fixed identity so the fixture commits without the developer's config.
function git(dir, ...args) {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", dir, ...args], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

caseBegin("diff-scope-driver-range-choice", "skills/run-tests/scripts/diff-scope-driver.js");
test("chooseRange: the base_is_head field decides; an absent field compares the shas", () => {
  const { chooseRange } = require(DIFF_DRIVER);
  assert.strictEqual(chooseRange({ baseIsHead: "true", baseSha: "a", headSha: "b" }).range, "working-tree");
  assert.strictEqual(chooseRange({ baseIsHead: "false", baseSha: "a", headSha: "a" }).range, "committed");
  assert.strictEqual(chooseRange({ baseIsHead: "-", baseSha: "a", headSha: "a" }).range, "working-tree");
  assert.strictEqual(chooseRange({ baseSha: "a", headSha: "a" }).range, "working-tree", "absence is never read as false");
  assert.strictEqual(chooseRange({ baseSha: "a", headSha: "b" }).range, "committed");
  assert.ok(chooseRange({ baseIsHead: "true", baseSha: "a", headSha: "a" }).reason, "the choice carries its reason");
});
test("changedFiles: working tree includes untracked files; committed range does not", () => {
  const { changedFiles } = require(DIFF_DRIVER);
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
  const { isCredentialShaped } = require(DIFF_DRIVER);
  assert.strictEqual(isCredentialShaped(".env"), true);
  assert.strictEqual(isCredentialShaped("sub/.env.local"), true);
  assert.strictEqual(isCredentialShaped("src/app.js"), false);
});
test("CLI: an unknown argument exits 2", () => {
  assert.strictEqual(run(DIFF_DRIVER, ["--bogus"]).status, 2);
});
caseEnd();

// cliRepo(name) -> a repo on `main` with one commit and no origin: the real resolver falls to its `main` guess.
function cliRepo(name) {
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
// scope(dir) -> {kv, files: CHANGED= / EXCLUDED= lines sorted, body: text after DIFF_BODY:, stdout} of a CLI run that exits 0.
function scope(dir) {
  const r = run(DIFF_DRIVER, ["--cwd", dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  const at = r.stdout.indexOf("\nDIFF_BODY:\n");
  assert.ok(at > 0, r.stdout);
  const head = r.stdout.slice(0, at);
  return { kv: parse(head).kv, files: head.split("\n").filter((l) => /^(CHANGED|EXCLUDED)=/.test(l)).sort(), body: r.stdout.slice(at + 12), stdout: r.stdout };
}

caseBegin("diff-scope-driver-cli-diff-body", "skills/run-tests/scripts/diff-scope-driver.js");
test("CLI working tree: tracked and untracked content reach the diff body, a credential file only its name", () => {
  const d = cliRepo("cli-wt");
  fs.writeFileSync(path.join(d, "a.txt"), "tracked-edit-3275\n");
  fs.writeFileSync(path.join(d, "-dash.txt"), "untracked-dash-3275\n");
  fs.writeFileSync(path.join(d, ".env"), "DEMO=fake-marker-3275\n");
  const o = scope(d);
  assert.strictEqual(o.kv.RANGE, "working-tree");
  assert.strictEqual(o.kv.BASE, git(d, "rev-parse", "HEAD"));
  assert.deepStrictEqual(o.files, ['CHANGED="-dash.txt"', 'CHANGED="a.txt"', 'EXCLUDED=".env"']);
  assert.match(o.body, /^-base-a$/m);
  assert.match(o.body, /^\+tracked-edit-3275$/m);
  assert.match(o.body, /^\+untracked-dash-3275$/m);
  assert.ok(!o.stdout.includes("fake-marker-3275"), o.stdout);
});
test("CLI committed range: only the committed file and its content, nothing from the working tree", () => {
  const d = cliRepo("cli-committed");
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
  assert.match(o.body, /^\+committed-edit-3275$/m);
  assert.ok(!/dirty-edit-3275|untracked-new-3275/.test(o.stdout), o.stdout);
});
caseEnd();

caseBegin("next-action-accepted-but-pending", "skills/run-tests/scripts/next-action.js");
delete process.env.CLAUDE_CODE_SESSION_ID;
const kit = require("./feature-3275-run-tests-scripts/baseline-remaining")({test, after, na, parse, worktree: WT });
caseEnd();

caseBegin("next-action-settled-or-undigested", "skills/run-tests/scripts/next-action.js");
require("./feature-3275-run-tests-scripts/settled-status")({ test, na, parse, worktree: WT, pending: PENDING, ...kit });
caseEnd();
