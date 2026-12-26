"use strict";
// run-evidence-test.sh cases of tests/bin/feature-2708-evidence-recheck.js (#2708). Every case starts
// the real script; the runs of one group start together so that the file stays within its time budget.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { test } = require("node:test");
const { ROOT } = require("./fixtures");

const SCRIPT = path.join(ROOT, "bin", "sweep-issues", "run-evidence-test.sh");
const posix = (p) => p.replace(/\\/g, "/");

function start(args) {
  if (!fs.existsSync(SCRIPT)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = execFile("bash", [posix(SCRIPT), ...args], { encoding: "utf8", timeout: 60000 }, (error, stdout, stderr) => {
      resolve({ status: error ? error.code : 0, stdout: stdout.replace(/\r/g, ""), stderr });
    });
    child.stdin.end();
  });
}
// Starts a whole group at its first case, not at load: earlier cases watch the same fixture files.
function group(list) {
  let runs = null;
  return (i) => {
    runs = runs || list.map(start);
    return runs[i];
  };
}
function finished(run) {
  assert.ok(run, "bin/sweep-issues/run-evidence-test.sh is missing");
  return run;
}
const lastLine = (run) => run.stdout.trimEnd().split("\n").pop();
const argsOf = (F, token, extra = []) => ["--test", token, "--repo-root", posix(F.dir), "--issue", "7", ...extra];

function resultChecks(F) {
  const cases = [
    { name: "PASS lines and exit 0, one of them indented", token: "tests/bin/reported.sh", result: "pass", exit: 0, pass: 2, fail: 0, skip: 0 },
    { name: "a FAIL line and exit 0", token: "tests/bin/some-fail.sh", result: "not-pass", exit: 0, pass: 1, fail: 1, skip: 0 },
    { name: "a not ok line and exit 0", token: "tests/bin/not-ok.sh", result: "not-pass", exit: 0, pass: 1, fail: 1, skip: 0 },
    { name: "a SKIP line", token: "tests/bin/skips.sh", result: "not-pass", exit: 0, pass: 1, fail: 0, skip: 1 },
    { name: "no result line at all", token: "tests/bin/silent.sh", result: "not-pass", exit: 0, pass: 0, fail: 0, skip: 0 },
    { name: "PASS only in the middle of a line", token: "tests/bin/mid-line.sh", result: "not-pass", exit: 0, pass: 0, fail: 0, skip: 0 },
    { name: "PASS lines and exit 1", token: "tests/bin/exit-one.sh", result: "not-pass", exit: 1, pass: 1, fail: 0, skip: 0 },
    { name: "the time limit is reached", token: "tests/bin/slow.sh", extra: ["--timeout-seconds", "1"], result: "not-pass", exit: 124, pass: 1, fail: 0, skip: 0 },
  ];
  const runOf = group(cases.map(({ token, extra }) => argsOf(F, token, extra)));
  for (const [i, { name, token, result, exit, pass, fail, skip }] of cases.entries()) {
    test(`run-evidence-test.sh result: ${name}`, async () => {
      const run = finished(await runOf(i));
      const want = `EVIDENCE-TEST: issue=7 token=${token} result=${result} exit=${exit} pass=${pass} fail=${fail} skip=${skip}`;
      assert.strictEqual(lastLine(run), want, `${name}: last line`);
      assert.strictEqual(run.status, result === "pass" ? 0 : 1, `${name}: exit`);
      assert.match(run.stdout, new RegExp(`^EVIDENCE-RUN: issue=7 token=${token} exit=${exit}$`, "m"), `${name}: run line`);
      assert.match(run.stdout, new RegExp(`^EVIDENCE-ASSERT: issue=7 token=${token} pass=${pass} fail=${fail}$`, "m"), `${name}: assert line`);
    });
  }
}

function refusalChecks(F) {
  const cases = [
    { name: "a path with ..", token: "tests/../bin/app.sh", reason: "invalid-path" },
    { name: "an absolute path", token: "/tests/bin/reported.sh", reason: "invalid-path" },
    { name: "a command after the path", token: "tests/bin/reported.sh; touch injected.txt", reason: "invalid-path" },
    { name: "a command substitution", token: "tests/bin/$(touch injected.txt).sh", reason: "invalid-path" },
    { name: "a file outside tests/", token: "bin/app.sh", reason: "not-under-tests" },
    { name: "a test in another language", token: "tests/bin/unit.js", reason: "not-a-bash-test" },
    { name: "a linked directory that leaves the repo", token: "tests/link/out.sh", reason: "outside-repo-root" },
    { name: "a directory", token: "tests/bin/folder.sh", reason: "not-a-regular-file" },
    { name: "a file that is not there", token: "tests/bin/none.sh", reason: "not-a-regular-file" },
    { name: "an untracked file", token: "tests/bin/untracked.sh", reason: "not-tracked" },
  ];
  const runOf = group(cases.map(({ token }) => argsOf(F, token)));
  for (const [i, { name, reason }] of cases.entries()) {
    test(`run-evidence-test.sh refusal: ${name}`, async () => {
      const run = finished(await runOf(i));
      assert.strictEqual(run.status, 3, `${name}: exit (${run.stderr})`);
      assert.match(run.stdout, new RegExp(`^EVIDENCE-REJECT: issue=7 token=.* reason=${reason}$`, "m"), `${name}: reason`);
      assert.match(lastLine(run), /^EVIDENCE-TEST: issue=7 token=.* result=refused exit=- pass=0 fail=0 skip=0$/, `${name}: last line`);
      assert.doesNotMatch(run.stdout, /^EVIDENCE-RUN:/m, `${name}: nothing is started`);
      for (const at of [F.dir, process.cwd()]) assert.ok(!fs.existsSync(path.join(at, "injected.txt")), `${name}: no command runs`);
    });
  }
}

function optionChecks(F) {
  const ran = path.join(F.dir, "ran.txt");
  test("run-evidence-test.sh --dry-run starts nothing, and a real run does", async () => {
    fs.rmSync(ran, { force: true });
    const token = "tests/bin/reported.sh";
    const dry = finished(await start(argsOf(F, token, ["--dry-run"])));
    assert.strictEqual(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, new RegExp(`^EVIDENCE-RUN: issue=7 token=${token} skipped=dry-run would_run="bash ${token}" timeout=120s$`, "m"));
    assert.strictEqual(lastLine(dry), `EVIDENCE-TEST: issue=7 token=${token} result=dry-run exit=- pass=0 fail=0 skip=0`);
    assert.ok(!fs.existsSync(ran), "the test is not started");
    const real = finished(await start(["--test", token, "--repo-root", posix(F.dir)]));
    assert.match(lastLine(real), /^EVIDENCE-TEST: issue=- token=\S+ result=pass /, "without --issue the field is -");
    assert.ok(fs.existsSync(ran), "the same test leaves its mark when it is started");
  });
  const cases = [
    { name: "no --test", args: ["--repo-root", posix(F.dir)] },
    { name: "no --repo-root", args: ["--test", "tests/bin/reported.sh"] },
    { name: "a time limit that is not a number", args: argsOf(F, "tests/bin/reported.sh", ["--timeout-seconds", "soon"]) },
    { name: "an unknown option", args: argsOf(F, "tests/bin/reported.sh", ["--apply"]) },
  ];
  const runOf = group(cases.map(({ args }) => args));
  for (const [i, { name }] of cases.entries()) {
    test(`run-evidence-test.sh usage error: ${name}`, async () => {
      const run = finished(await runOf(i));
      assert.strictEqual(run.status, 2, `${name}: exit`);
      assert.doesNotMatch(run.stdout, /^EVIDENCE-RUN:/m, `${name}: nothing is started`);
    });
  }
}

module.exports = { resultChecks, refusalChecks, optionChecks };
