"use strict";
// tests/bin/feature-3198-placement.js
// Tests: bin/github-issues/placement-check.js
// Tags: TL2, github-issues, cli, subprocess, placement, meta-parent, fail-closed, input-validation, security, follow-up-consultation, issue-3198, scope:issue-specific
// #3198 Step E: `placement-check.js --into N | --parent N` prints ELIGIBLE=yes|no and REASON=; gh is
// a scripted stub, so the meta judgment runs through the real lib/require-meta-parent.sh.
// The run-placement.sh routes: tests/skills/feature-3198-run-placement.sh.
// TL3 gap (no risk category of bin/check-verification-gate.sh applies): the real gh JSON shape of a transferred issue.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { makeStubGh } = require("../lib/gh-scripted-stub");

const restore = isolate();
for (const n of ["CLAUDE_CODE_SESSION_ID","GIT_DIR", "GIT_WORK_TREE"]) delete process.env[n];
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t3198-place-")));
process.on("exit", () => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
const ROOT = path.resolve(__dirname, "..", "..");
const BIN = path.join(ROOT, "bin", "github-issues", "placement-check.js");
const REPO = path.join(TMP, "repo");
fs.mkdirSync(REPO);
gitInit(REPO);
spawnSync("git", ["-C", REPO, "remote", "add", "origin", "https://github.com/example/repo.git"]);

const URL = "https://github.com/example/repo";
const iss = (n, state, url) => JSON.stringify({ number: n, state, url: url || `${URL}/issues/${n}` });
const SPEC = { rules: [
  { match: "^repo view.*--jq", stdout: "example/repo" },
  { match: "^repo view", stdout: { nameWithOwner: "example/repo", url: URL } },
  { match: "^issue view 24 .*labels", stdout: "false\ntrue" },
  { match: "^issue view 25 .*labels", stdout: "true\ntrue" },
  { match: "^issue view 27 .*labels", stderr: "HTTP 502", exit: 1 },
  { match: "^issue view (21|24|25|27)( |$)", stdout: "__OPEN__" },
  { match: "^issue view 22( |$)", stdout: iss(22, "CLOSED") },
  { match: "^issue view 23( |$)", stdout: iss(23, "OPEN", "https://github.com/other/elsewhere/issues/23") },
  { match: "^issue view 26( |$)", stderr: "HTTP 502: Bad Gateway", exit: 1 },
  { match: "^issue view 28( |$)", stdout: "not json" },
  { match: "^issue view 29( |$)", stdout: { number: 29, url: `${URL}/issues/29` } },
], fallback: { stderr: "GraphQL: Could not resolve to an issue or pull request with the number of 404.", exit: 1 } };
// One OPEN answer per number: the stub cannot template, so expand the shared rule.
SPEC.rules = SPEC.rules.flatMap((r) => (r.stdout === "__OPEN__"
  ? [21, 24, 25, 27].map((n) => ({ match: `^issue view ${n}( |$)`, stdout: iss(n, "OPEN") })) : [r]));
const gh = makeStubGh(path.join(TMP, "gh"), SPEC);
// `gh repo view` fails here; #30's URL does not parse, so a dropped null-slug guard would match null.
const ghNoRepo = makeStubGh(path.join(TMP, "gh-norepo"), { rules: [
  { match: "^repo view", stderr: "HTTP 502: Bad Gateway", exit: 1 },
  { match: "^issue view 30( |$)", stdout: iss(30, "OPEN", "not-a-url") },
  { match: "^issue view 21( |$)", stdout: iss(21, "OPEN") },
  { match: "^issue view 25 .*labels", stdout: "true\ntrue" },
  { match: "^issue view 25( |$)", stdout: iss(25, "OPEN") },
], fallback: { stderr: "not found", exit: 1 } });

function check(args, stub = gh) {
  const env = Object.assign({}, process.env, stub.env);
  const r = spawnSync(process.execPath, [BIN].concat(args), { cwd: REPO, encoding: "utf8", timeout: 60000, env });
  const out = r.stdout || "";
  const get = (k) => ((new RegExp(`^${k}=(.*)$`, "m").exec(out) || [])[1]);
  return { status: r.status, out, all: `${out}${r.stderr || ""}`, eligible: get("ELIGIBLE"), reason: get("REASON") };
}

caseBegin("placement-check-eligible-targets", "bin/github-issues/placement-check.js");
test("placement-check-eligible-targets: an OPEN same-repo issue, a meta parent", () => {
  for (const args of [["--into", "21"], ["--parent", "25"]]) {
    const r = check(args);
    assert.strictEqual(r.eligible, "yes", `${args.join(" ")}: ELIGIBLE=yes (${r.all})`);
    assert.ok(r.reason !== undefined, `${args.join(" ")}: REASON= line present`);
    assert.strictEqual(r.out.trim().split(/\r?\n/).length, 2, `${args.join(" ")}: exactly two lines: ${r.out}`);
  }
});
caseEnd();

caseBegin("placement-check-each-ineligible-reason", "bin/github-issues/placement-check.js");
test("placement-check-each-ineligible-reason: missing, closed, other repo, non-meta parent", () => {
  const CASES = [
    ["missing", ["--into", "404"], /not.?found|exist|resolve/i],
    ["closed", ["--into", "22"], /closed|open/i],
    ["other repo", ["--into", "23"], /repo/i],
    ["non-meta parent", ["--parent", "24"], /meta/i],
    ["closed parent", ["--parent", "22"], /closed|open/i],
  ];
  const reasons = new Set();
  for (const [name, args, re] of CASES) {
    const r = check(args);
    assert.strictEqual(r.eligible, "no", `${name}: ELIGIBLE=no (${r.all})`);
    assert.ok(r.reason && re.test(r.reason), `${name}: REASON names it: ${r.reason}`);
    assert.ok(!/[\r\n]/.test(r.reason) && r.reason.length <= 80, `${name}: REASON is short: ${r.reason}`);
    reasons.add(r.reason);
  }
  assert.ok(reasons.size >= 4, `the reasons are told apart: ${[...reasons].join(" | ")}`);
  assert.notStrictEqual(check(["--into", "24"]).eligible, "no", "--into never applies the meta rule");
});
caseEnd();

caseBegin("placement-check-gh-failure-is-fail-closed", "bin/github-issues/placement-check.js");
test("placement-check-gh-failure-is-fail-closed: a failed lookup prints ELIGIBLE=no", () => {
  for (const args of [["--into", "26"], ["--parent", "26"], ["--parent", "27"]]) {
    const r = check(args);
    assert.strictEqual(r.eligible, "no", `${args.join(" ")}: gh failure -> ELIGIBLE=no (${r.all})`);
    assert.ok(r.reason, "REASON present");
  }
});
caseEnd();

caseBegin("placement-check-unreadable-lookup-and-repo-failure-are-fail-closed", "bin/github-issues/placement-check.js");
test("placement-check-unreadable-lookup-and-repo-failure-are-fail-closed: ELIGIBLE=no", () => {
  const CASES = [
    ["issue view not JSON", ["--into", "28"], gh, /unreadable/i],
    ["issue view without state", ["--into", "29"], gh, /unreadable/i],
    ["repo view fails", ["--into", "21"], ghNoRepo, /repo/i],
    ["repo view fails, parent", ["--parent", "25"], ghNoRepo, /repo/i],
    ["repo view fails, URL unparsable", ["--into", "30"], ghNoRepo, /repo/i],
  ];
  for (const [name, args, stub, re] of CASES) {
    const r = check(args, stub);
    assert.strictEqual(r.eligible, "no", `${name}: ELIGIBLE=no (${r.all})`);
    assert.ok(r.reason && re.test(r.reason), `${name}: REASON names it: ${r.reason}`);
  }
});
caseEnd();

caseBegin("placement-check-rejects-bad-input-before-gh", "bin/github-issues/placement-check.js");
test("placement-check-rejects-bad-input-before-gh: digits only, exactly one of --into / --parent", () => {
  const BAD = [["--into", "21;rm"], ["--into", "-1"], ["--into", "#21"], ["--into", "0x15"], ["--parent", "2 1"],
    ["--into", "21", "--parent", "25"], [], ["--into"], ["--other", "21"],
    ["--into", "0"], ["--into", "021"], ["--into", ""], ["--parent", "12345678901"]];
  for (const args of BAD) {
    gh.resetCalls();
    const r = check(args);
    assert.notStrictEqual(r.eligible, "yes", `${JSON.stringify(args)}: never eligible (${r.all})`);
    assert.ok(r.status !== 0 || r.eligible === "no", `${JSON.stringify(args)}: refused`);
    assert.deepStrictEqual(gh.calls(), [], `${JSON.stringify(args)}: gh is not called`);
  }
});
caseEnd();
