"use strict";
// Tests: bin/assemble-test-review-input.js
// Tags: TL2, review-tests, review-input, test-review-input-contract, fail-closed, scope:issue-specific
// #1993 S5 — the RT-2 input assembler: writes the 3-section contract file from the index, refuses
// unstaged/untracked tests (22), empty input (20), over-limit input (21) and a failed scope
// selection (23), and leaves no stale output behind whenever it stops.
// TL3 gap: a live /review-tests run reading the assembled file through codex.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "assemble-test-review-input.js");
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1993-atri-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const H_TARGETS = "## Review targets";
const H_DELETED = "## Deleted tests (paths only, do not Read)";
const H_INVENTORY = "## Test inventory (paths only)";

function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `fixture: git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}
function write(repo, rel, body) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), body);
}
let seq = 0;
// repo(files) — main holds README.md plus <files> (rel -> body); HEAD is feature/x, no own commits.
function repo(files = {}) {
  seq += 1;
  const dir = path.join(TMP, `r${seq}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "checkout", "-q", "-b", "main");
  write(dir, "README.md", "readme\n");
  for (const [rel, body] of Object.entries(files)) write(dir, rel, body);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial");
  git(dir, "checkout", "-q", "-b", "feature/x");
  return dir;
}
// run(dir, env) — a fresh session id and output path; a stale output is planted first so every
// stop can be checked for "no old input left behind".
function run(dir, env = {}, sid = `f1993-atri-${seq}`) {
  assert.ok(fs.existsSync(CLI), `bin/assemble-test-review-input.js is not implemented yet (${CLI})`);
  const out = path.join(TMP, `${sid}-test-review.md`);
  fs.writeFileSync(out, "STALE INPUT\n");
  const res = spawnSync(process.execPath, [CLI, "--session", sid, "--worktree", dir, "--output", out], {
    cwd: dir, encoding: "utf8", timeout: 60000,
    env: { ...process.env, DEFAULT_BRANCHES: "main", REVIEW_TESTS_FULL_SCAN: "", ...env },
  });
  const text = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : null;
  return { res, out, text };
}
// section(text, heading) — the body between <heading> and the next "## " heading.
function section(text, heading) {
  const i = text.indexOf(heading);
  assert.ok(i >= 0, `missing section ${heading}`);
  const rest = text.slice(i + heading.length);
  const j = rest.search(/^## /m);
  return j < 0 ? rest : rest.slice(0, j);
}
function assertStopped(r, rc) {
  assert.strictEqual(r.res.status, rc, `rc ${r.res.status}, want ${rc}: ${r.res.stderr}`);
  assert.strictEqual(r.text, null, "the output file must not exist after a stop (stale input removed)");
}

caseBegin("writes-contract-from-index", "bin/assemble-test-review-input.js");
test("one staged test -> exit 0, the three sections in order, body equals the index blob", () => {
  const dir = repo();
  write(dir, "tests/a.sh", "echo ATRI-STAGED-BODY\n");
  git(dir, "add", "tests/a.sh");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  const t = r.text;
  assert.ok(t !== null, "output written");
  const order = [H_TARGETS, H_DELETED, H_INVENTORY].map((h) => t.indexOf(h));
  assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], `section order: ${order}`);
  const targets = section(t, H_TARGETS);
  assert.ok(targets.includes("tests/a.sh"), "the staged test is a review target");
  assert.ok(targets.includes(git(dir, "show", ":tests/a.sh").trim()), "the target body is the index blob");
  assert.ok(/^SCOPE=full$/m.test(r.res.stdout), `SCOPE is passed through on stdout: ${r.res.stdout}`);
});
caseEnd();

caseBegin("committed-added-and-empty-worktree", "bin/assemble-test-review-input.js");
test("first review (full) after a committed added test, nothing staged -> it is a review target", () => {
  const dir = repo();
  write(dir, "tests/c.sh", "echo ATRI-COMMITTED-BODY\n");
  git(dir, "add", "tests/c.sh");
  git(dir, "commit", "-q", "-m", "add c");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  const targets = section(r.text, H_TARGETS);
  assert.ok(targets.includes("tests/c.sh") && targets.includes("ATRI-COMMITTED-BODY"), "a committed added test reaches Review targets");
});
test("an empty --worktree resolves the repository of the current directory", () => {
  const dir = repo();
  write(dir, "tests/a.sh", "echo ATRI-EMPTY-WT\n");
  git(dir, "add", "tests/a.sh");
  const out = path.join(TMP, "f1993-atri-emptywt-test-review.md");
  const res = spawnSync(process.execPath, [CLI, "--session", "f1993-atri-emptywt", "--worktree", "", "--output", out], {
    cwd: dir, encoding: "utf8", timeout: 60000,
    env: { ...process.env, DEFAULT_BRANCHES: "main", REVIEW_TESTS_FULL_SCAN: "" },
  });
  assert.strictEqual(res.status, 0, `rc ${res.status}: ${res.stderr}`);
  assert.ok(fs.readFileSync(out, "utf8").includes("ATRI-EMPTY-WT"), "the staged test of the cwd repo is the target");
});
caseEnd();

caseBegin("refuses-unstaged-or-untracked-tests", "bin/assemble-test-review-input.js");
test("a staged test edited again in the worktree only -> exit 22 naming the path, no output", () => {
  const dir = repo();
  write(dir, "tests/a.sh", "echo staged\n");
  git(dir, "add", "tests/a.sh");
  write(dir, "tests/a.sh", "echo edited after staging\n");
  const r = run(dir);
  assertStopped(r, 22);
  assert.ok(r.res.stderr.includes("tests/a.sh"), `stderr names the path: ${r.res.stderr}`);
});
test("an untracked test -> exit 22, no output", () => {
  const dir = repo();
  write(dir, "tests/new.sh", "echo new\n");
  const r = run(dir);
  assertStopped(r, 22);
  assert.ok(r.res.stderr.includes("tests/new.sh"), `stderr names the path: ${r.res.stderr}`);
});
caseEnd();

caseBegin("deleted-tests-section", "bin/assemble-test-review-input.js");
test("a staged deletion only -> exit 0, no review target, the path under Deleted", () => {
  const dir = repo({ "tests/old.sh": "echo old\n" });
  git(dir, "rm", "-q", "tests/old.sh");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  assert.ok(!section(r.text, H_TARGETS).includes("tests/"), "Review targets is empty");
  assert.ok(section(r.text, H_DELETED).includes("tests/old.sh"), "Deleted lists tests/old.sh");
});
test("first review (full) after a committed deletion, nothing staged -> Deleted holds the path", () => {
  const dir = repo({ "tests/old.sh": "echo old\n" });
  git(dir, "rm", "-q", "tests/old.sh");
  git(dir, "commit", "-q", "-m", "drop old test");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  assert.ok(section(r.text, H_DELETED).includes("tests/old.sh"), "a committed deletion reaches Deleted (C2)");
});
test("a test deleted on the merged-in side is not listed under Deleted", () => {
  const dir = repo({ "tests/gone.sh": "echo gone\n" });
  write(dir, "tests/own.sh", "echo own\n");
  git(dir, "add", "tests/own.sh");
  git(dir, "commit", "-q", "-m", "own");
  git(dir, "checkout", "-q", "main");
  git(dir, "rm", "-q", "tests/gone.sh");
  git(dir, "commit", "-q", "-m", "main drops gone");
  git(dir, "checkout", "-q", "feature/x");
  spawnSync("git", ["-C", dir, "merge", "-q", "--no-ff", "--no-commit", "main"], { encoding: "utf8" });
  assert.ok(fs.existsSync(path.join(dir, ".git", "MERGE_HEAD")), "fixture: mid-merge");
  assert.ok(!fs.existsSync(path.join(dir, "tests", "gone.sh")), "fixture: the merge removed tests/gone.sh");
  // Our own staged change keeps the input non-empty, so exit 20 (both sections empty) cannot mask the check.
  write(dir, "tests/own.sh", "echo own edited mid-merge\n");
  git(dir, "add", "tests/own.sh");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  assert.ok(section(r.text, H_TARGETS).includes("tests/own.sh"), "our own staged test is a review target");
  assert.ok(!section(r.text, H_DELETED).includes("tests/gone.sh"), "merge-incoming deletion dropped");
});
caseEnd();

caseBegin("refuses-empty-input", "bin/assemble-test-review-input.js");
test("no change at all -> exit 20, no output", () => {
  assertStopped(run(repo()), 20);
});
test("REVIEW_TESTS_FULL_SCAN=1 does not turn an empty input into a review -> exit 20", () => {
  assertStopped(run(repo(), { REVIEW_TESTS_FULL_SCAN: "1" }), 20);
});
caseEnd();

caseBegin("refuses-over-limit-input", "bin/assemble-test-review-input.js");
test("a line limit below the input size -> exit 21, no output, never truncated", () => {
  const dir = repo();
  write(dir, "tests/big.sh", Array.from({ length: 40 }, (_, i) => `echo line-${i}`).join("\n") + "\n");
  git(dir, "add", "tests/big.sh");
  const r = run(dir, { CODEX_REVIEW_MAX_PLAN_LINES: "5" });
  assertStopped(r, 21);
});
// D2: the code-point limit is CODEX_INPUT_CHAR_LIMIT (read from cli-exec-guard.sh, not copied
// here) minus a 262144 code-point margin; the line limit stays at its default for these cases.
const guardSrc = fs.readFileSync(path.join(ROOT, "bin", "lib", "cli-exec-guard.sh"), "utf8");
const CHAR_LIMIT = Number((guardSrc.match(/^CODEX_INPUT_CHAR_LIMIT=(\d+)\s*$/m) || [])[1]) - 262144;
test("a few long lines over the code-point limit -> exit 21 naming the limit, no output, never truncated", () => {
  assert.ok(CHAR_LIMIT > 0, "fixture: CODEX_INPUT_CHAR_LIMIT read from bin/lib/cli-exec-guard.sh");
  const dir = repo();
  const line = "x".repeat(Math.ceil(CHAR_LIMIT / 3) + 1000);
  write(dir, "tests/wide.sh", `${line}\n${line}\n${line}\n`);
  git(dir, "add", "tests/wide.sh");
  const r = run(dir);
  assertStopped(r, 21);
  assert.ok(r.res.stderr.includes(String(CHAR_LIMIT)), `stderr names the code-point limit ${CHAR_LIMIT}: ${r.res.stderr}`);
});
test("multi-byte text over the limit in bytes but under it in code points -> exit 0, written whole", () => {
  const dir = repo();
  const n = Math.floor(CHAR_LIMIT / 2);
  const body = `${String.fromCodePoint(0x3042).repeat(n)}\n`;
  assert.ok(Buffer.byteLength(body, "utf8") > CHAR_LIMIT, "fixture: the byte length exceeds the limit");
  write(dir, "tests/kana.sh", body);
  git(dir, "add", "tests/kana.sh");
  const r = run(dir);
  assert.strictEqual(r.res.status, 0, `code points, not bytes, are counted: rc ${r.res.status}: ${r.res.stderr}`);
  assert.ok(section(r.text, H_TARGETS).includes(body.trimEnd()), "the body is written untruncated");
});
caseEnd();

caseBegin("delta-sections-place-paths-and-bodies", "bin/assemble-test-review-input.js");
test("a re-review with one changed test -> its path and body under Review targets, the others paths-only under Test inventory", () => {
  const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
  const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
  const { computeReviewScopeManifest } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence.js"));
  const dir = repo();
  const sid = "f1993-atri-delta";
  for (const n of ["a", "b", "c"]) write(dir, `tests/${n}.sh`, `echo BODY-${n.toUpperCase()}-V1\n`);
  git(dir, "add", "tests");
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  const m = computeReviewScopeManifest(dir, { sessionId: sid });
  assert.strictEqual(m.ok, true, `fixture: manifest ${JSON.stringify(m)}`);
  appendEvents(sid, [{
    kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
    value: require("../lib/review-scope-fixture").manifestOf(m), provenance: "observed", origin: "review-tests-complete",
  }]);
  write(dir, "tests/a.sh", "echo BODY-A-V2\n");
  git(dir, "add", "tests/a.sh");
  const r = run(dir, {}, sid);
  assert.strictEqual(r.res.status, 0, `rc ${r.res.status}: ${r.res.stderr}`);
  assert.ok(/^SCOPE=delta$/m.test(r.res.stdout), `fixture: a delta re-review: ${r.res.stdout}`);
  const targets = section(r.text, H_TARGETS);
  const inventory = section(r.text, H_INVENTORY);
  const deleted = section(r.text, H_DELETED);
  assert.ok(targets.includes("tests/a.sh"), "the changed test is a review target");
  const at = targets.indexOf("tests/a.sh");
  const bodyAt = targets.indexOf("echo BODY-A-V2");
  assert.ok(bodyAt > at, `the changed test's index body follows its path in Review targets (${at}, ${bodyAt})`);
  assert.ok(!targets.includes("BODY-A-V1"), "the recorded old body is not carried");
  for (const n of ["b", "c"]) {
    assert.ok(!targets.includes(`tests/${n}.sh`), `tests/${n}.sh is not a review target`);
    assert.ok(inventory.includes(`tests/${n}.sh`), `tests/${n}.sh is listed under Test inventory`);
  }
  assert.ok(!inventory.includes("tests/a.sh"), "the review target is not repeated in the inventory");
  assert.ok(!/BODY-/.test(inventory), "the inventory holds paths only, no body");
  assert.ok(!deleted.includes("tests/"), "nothing is listed under Deleted");
  assert.ok(!/BODY-[BC]/.test(r.text), "no inventory body anywhere in the file");
});
caseEnd();

caseBegin("forwards-select-failure", "bin/assemble-test-review-input.js");
test("select-review-scope exit 4 (detail complete, plan file missing) -> exit 23 with its stderr", () => {
  const stateIo = require(path.join(ROOT, "hooks", "workflow-state", "state-io.js"));
  const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events.js"));
  const sid = "f1993-atri-select4";
  stateIo.writeState(sid, stateIo.createInitialState(sid, { cwd: "." }));
  const o = { origin: "session-inherit", provenance: "backfilled" };
  appendEvents(sid, [
    { kind: "plan_approval", step: "detail", source: "session-inherit", reason: "fixture", artifact_sha256: null,
      artifact_session_id: null, artifact_hash_status: "not-applicable", ...o },
    { kind: "step_status", step: "detail", status: "complete", ...o },
  ], o);
  assert.strictEqual(stateIo.readState(sid).steps.detail.status, "complete", "fixture: detail complete");
  const dir = repo();
  write(dir, "tests/a.sh", "echo a\n");
  git(dir, "add", "tests/a.sh");
  const r = run(dir, {}, sid);
  assertStopped(r, 23);
  assert.ok(r.res.stderr.includes("select-review-scope"), `select's stderr is forwarded: ${r.res.stderr}`);
});
caseEnd();
