"use strict";
// Tests: bin/compute-review-scope-fingerprint.js, bin/select-review-scope.js, hooks/workflow-mark/review-tests-handler.js, bin/assemble-test-review-input.js
// Tags: TL2, review-tests, review-scope, fingerprint, record-side, unreviewed-marker, warnings-accepted, real-git, cli, scope:issue-specific, issue-3193
// #3193 D1: after a recorded review and a commit, the record side (the fingerprint CLI, the handler,
// the unreviewed marker, the ACCEPTED manifest) diffs from the current HEAD, never from the
// recorded head, so the four agree and WARNINGS_ACCEPTED recovers from the marker. Since #2929 select
// reads a delta and writes no marker; the over-limit assemble (exit 21) writes over-limit:delta.
// TL3 gap (what this test does NOT catch):
// - a real /review-tests run echoing the sentinels; the PostToolUse hook is spawned directly here
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3193rsf-"));
const CFG = path.join(TMP, "cfg");
fs.mkdirSync(CFG);
fs.writeFileSync(path.join(CFG, ".env"), "");
fs.mkdirSync(path.join(TMP, "transcripts"));
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.WORKFLOW_SESSION_ID;
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const STATE = process.env.WORKFLOW_STATE_DIR;
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const A = require("../lib/accept-sentinel-fixture");
const ev = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
const reopen = require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js"));
const WS = require(path.join(ROOT, "hooks", "workflow-state"));

const git = (d, ...a) => {
  const r = spawnSync("git", ["-C", d, ...a], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function put(d, rel, body) {
  fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
  fs.writeFileSync(path.join(d, rel), body);
  git(d, "add", "--", rel);
}
// repo() -> a committed repo with tests/x.sh + its target staged on top.
function repo() {
  const d = path.join(TMP, "repo").replace(/\\/g, "/");
  gitInit(d);
  git(d, "config", "user.email", "t@example.invalid");
  git(d, "config", "user.name", "T");
  git(d, "config", "core.autocrlf", "false");
  put(d, "README.md", "seed\n");
  git(d, "commit", "-qm", "init");
  put(d, "tests/x.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\n");
  put(d, "hooks/impl.js", "impl\n");
  return d;
}
// seed(sid) — every step before review_tests complete; the detail plan is readable (#3143 S6).
function seed(sid) {
  fs.writeFileSync(path.join(PLANS, `${sid}-detail.md`), "# detail\n");
  const steps = {};
  for (const s of ["workflow_init", "clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests", "write_code"]) steps[s] = { status: "complete" };
  steps.review_tests = { status: "in_progress" };
  for (const s of ["run_tests", "review_security", "docs", "review_docs", "user_verification", "cleanup", "pre_final_report_gate", "final_report"]) steps[s] = { status: "pending" };
  fs.writeFileSync(path.join(STATE, `${sid}.json`), JSON.stringify({ version: 1, session_id: sid, steps, closes_issues: [3193] }));
}
// send(sid, d, command) -> stdout+stderr of the real workflow-mark.js hook.
function send(sid, d, command) {
  spawnSync(process.execPath, [path.join(ROOT, "bin", "check-glossary-drift"), "--session", sid, "--step", "review_tests", "--record"],
    { cwd: d, env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: d }), encoding: "utf8", timeout: 60000 });
  const input = JSON.stringify({ session_id: sid, tool_name: "Bash", tool_input: { command }, cwd: d });
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", "workflow-mark.js")], { input, env: process.env, cwd: d, encoding: "utf8", timeout: 60000 });
  assert.ok(!r.error, `hook ran: ${r.error && r.error.message}`);
  return `${r.stdout || ""}${r.stderr || ""}`;
}
// cliFp(sid, d) -> the fingerprint CLI's stdout (exit 0 asserted).
function cliFp(sid, d) {
  const env = Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: sid });
  const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "compute-review-scope-fingerprint.js"), d], { env, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `fingerprint CLI: ${r.stderr}`);
  return r.stdout.trim();
}
const rt = (sid) => WS.readState(sid).steps.review_tests;
const complete = (fp) => `echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint=${fp}>>"`;

caseBegin("record-side-agrees-after-a-commit", "bin/compute-review-scope-fingerprint.js");
test("#3193: record -> commit -> stage; the CLI, the handler, select's marker and ACCEPTED share one fingerprint", () => {
  const d = repo();
  const sid = "f3193rsf1sid";
  seed(sid);
  const out1 = send(sid, d, complete(cliFp(sid, d)));
  assert.strictEqual(rt(sid).status, "complete", `first review recorded: ${out1}`);
  const recordedHead = git(d, "rev-parse", "HEAD");
  assert.strictEqual((rt(sid).review_scope_manifest || {}).head, recordedHead, `v3 head recorded: ${JSON.stringify(rt(sid).review_scope_manifest)}`);
  git(d, "commit", "-qm", "reviewed");
  put(d, "tests/y.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\n");
  // #2929: a changed detail plan no longer forces full (detail-changed is gone); select reads a delta.
  fs.writeFileSync(path.join(PLANS, `${sid}-detail.md`), "# detail\nchanged\n");
  WS.markStep(sid, "review_tests", "in_progress");

  const cli = cliFp(sid, d);
  assert.match(cli, /^[0-9a-f]{16}$/, "the CLI prints a fingerprint");
  const accepted = ev.fingerprintOfScope(reopen.computeAcceptedManifest(sid, d));
  assert.strictEqual(cli, accepted, "the CLI and the ACCEPTED manifest agree (both from the current HEAD)");

  const sel = spawnSync(process.execPath, [path.join(ROOT, "bin", "select-review-scope.js"), "--session", sid, "--worktree", d], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(sel.status, 0, sel.stderr);
  assert.match(sel.stdout, /^SCOPE=delta$/m, sel.stdout);
  assert.match(sel.stdout, /^REVIEW\t.*tests\/y\.sh$/m, `the delta reviews the new test: ${sel.stdout}`);
  assert.doesNotMatch(sel.stdout, /^REVIEW\t.*tests\/x\.sh$/m, `the reviewed test is not reviewed again: ${sel.stdout}`);
  const markerPath = path.join(STATE, `${sid}.control`, "test-review-unreviewed.txt");
  assert.strictEqual(fs.existsSync(markerPath), false, "select writes no unreviewed marker (#2929)");

  // #2929 Step 10: an over-limit assemble is the writer of the unreviewed marker now.
  // #3337: only the length of the list text can cause it, so the assembler runs from a copy with a tiny limit.
  const copy = path.join(TMP, "limited");
  for (const dir of ["bin", "hooks"]) fs.cpSync(path.join(ROOT, dir), path.join(copy, dir), { recursive: true });
  const guard = path.join(copy, "bin", "lib", "cli-exec-guard.sh");
  fs.writeFileSync(guard, fs.readFileSync(guard, "utf8").replace(/^CODEX_INPUT_CHAR_LIMIT=\d+/m, "CODEX_INPUT_CHAR_LIMIT=262145"));
  const asm = spawnSync(process.execPath, [path.join(copy, "bin", "assemble-test-review-input.js"), "--session", sid, "--worktree", d, "--output", path.join(TMP, "asm.txt")],
    { encoding: "utf8", timeout: 60000 });
  assert.strictEqual(asm.status, 21, `the assemble is over the limit (exit 21): ${asm.stdout}${asm.stderr}`);
  const marker = fs.readFileSync(markerPath, "utf8").split(/\r?\n/);
  assert.strictEqual(marker[0], "over-limit:delta", `marker origin: ${marker[0]}`);
  assert.strictEqual(marker[1], cli, "the unreviewed marker is pinned to the record-side fingerprint");

  const out2 = send(sid, d, A.sentinelLine("WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED", "review_tests", "review-tests-warnings", { text: "user accepts the unreviewed scope" }));
  assert.strictEqual(rt(sid).status, "complete", `WARNINGS_ACCEPTED recovers from the marker: ${out2}`);
  assert.ok(out2.includes("unreviewed scope accepted"), out2);
  const rsm = rt(sid).review_scope_manifest || {};
  assert.deepStrictEqual([rsm.v, rsm.head], [3, git(d, "rev-parse", "HEAD")], `the accepted record is v3 at HEAD: ${JSON.stringify(rsm)}`);
  assert.strictEqual(ev.fingerprintOfManifest(rsm.files, rsm.detail), cli, "the accepted record carries the CLI fingerprint");

  WS.markStep(sid, "review_tests", "in_progress");
  const out3 = send(sid, d, complete(cli));
  assert.ok(out3.includes(`review_tests: complete (fingerprint: ${cli})`), `the handler accepts the CLI fingerprint: ${out3}`);
});
caseEnd();
