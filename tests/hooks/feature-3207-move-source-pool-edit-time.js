"use strict";
// Tests: hooks/block-case-markers.js, hooks/lib/block-case-markers/run-checker.js, bin/check-test-language-match/cli.js, bin/check-case-markers/cli.js, bin/check-self-impl/cli.js
// Tags: TL2, hooks, edit-time, test-language-match, scope:issue-specific
// #3207 (e): at edit time the checker CLIs take `--source-pool worktree` and match a new test
// against the working tree's move sources (D/M rows against HEAD). A Write before the source is
// trimmed blocks with the ordering guidance; after the trim or a git mv it is approved; what other
// new files already took from the pool is subtracted first. A Write with no violation reads no git.
// TL3 gap (what this test does NOT catch):
// - a live Claude Code session writing through the real PreToolUse wiring
// Mitigation: the hook is spawned with the PreToolUse JSON the harness sends.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3207-et-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const C = require("./feature-3207-move-source-pool/common");
const { CHECKOUT, sh, MM_HDR, git, writeRel, once } = C;
const { mkRepo, runHook } = C.make({ ROOT, NEUTRAL, gitInit });

const SRC = "tests/bin/old.sh";
const OLD = sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"]]);
const DEST = "tests/bin/renamed.sh";
const write = (repo, rel, content) => runHook({
  tool_name: "Write", cwd: repo, tool_input: { file_path: path.join(repo, ...rel.split("/")), content },
});
const showH = (h) => `hook decision=${h.decision} reason=[${h.reason}] ${h.raw}`;
const approve = (h) => assert.strictEqual(h.decision, "approve", showH(h));
const block = (h) => assert.strictEqual(h.decision, "block", showH(h));

const CLI = {
  lm: path.join(CHECKOUT, "bin", "check-test-language-match.sh"),
  cm: path.join(CHECKOUT, "bin", "check-case-markers.sh"),
  si: path.join(CHECKOUT, "bin", "check-self-impl.sh"),
};
// cli(name, repo, args, env) — one checker CLI run from repo's top.
function cli(name, repo, args, env = {}) {
  const r = spawnSync("bash", [C.posix(CLI[name]), ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, ...env }, timeout: 60000 });
  return { rc: r.status, stdout: r.stdout || "", stderr: r.stderr || "", show: `${name} rc=${r.status} stdout=[${r.stdout}] stderr=[${r.stderr}]` };
}
const errLines = (r) => r.stderr.split(/\r?\n/).filter((l) => l.trim() !== "");

const intact = once(() => write(mkRepo({ [SRC]: OLD }), DEST, OLD));

caseBegin("source-intact-blocks", "hooks/block-case-markers.js");
test("a Write of a moved test while its source is still intact blocks", () => {
  block(intact());
});
caseEnd();

caseBegin("source-intact-reason-carries-guidance", "hooks/block-case-markers.js");
test("the block reason for a new file carries the ordering guidance, the constant run-checker re-exports", () => {
  const h = intact();
  C.carriesGuidance(h.reason, showH(h));
  let rc = {};
  try { rc = require(path.join(CHECKOUT, "hooks", "lib", "block-case-markers", "run-checker.js")); } catch (_e) { rc = {}; }
  const reExported = Object.values(rc).filter((v) => typeof v === "string");
  assert.ok(C.guidanceStrings().some((g) => reExported.includes(g)), `run-checker.js re-exports the guidance: ${Object.keys(rc)}`);
});
caseEnd();

caseBegin("source-trimmed-approves", "hooks/lib/block-case-markers/run-checker.js");
test("after the source is deleted from the working tree, the Write of the moved test is approved", () => {
  const repo = mkRepo({ [SRC]: OLD });
  fs.rmSync(path.join(repo, ...SRC.split("/")));
  approve(write(repo, DEST, OLD));
});
caseEnd();

caseBegin("after-git-mv-approves", "hooks/lib/block-case-markers/run-checker.js");
test("after a git mv, rewriting the moved test is approved", () => {
  const repo = mkRepo({ [SRC]: OLD });
  git(repo, "mv", SRC, DEST);
  approve(write(repo, DEST, OLD));
});
caseEnd();

// One source case written to two destinations in turn; the first lands on disk before the second.
const twoDest = once(() => {
  const repo = mkRepo({ [SRC]: OLD });
  fs.rmSync(path.join(repo, ...SRC.split("/")));
  const body = sh("bin/foo.sh, bin/bar.sh", [["j", "bin/foo.js"]]);
  const first = write(repo, "tests/bin/dest-a.sh", body);
  writeRel(repo, "tests/bin/dest-a.sh", body);
  const second = write(repo, "tests/bin/dest-b.sh", body);
  const rewrite = write(repo, "tests/bin/dest-a.sh", body);
  return { first, second, rewrite };
});

caseBegin("two-destinations-first-approved", "bin/check-test-language-match/cli.js");
test("one moved case written to a first destination is approved", () => {
  approve(twoDest().first);
});
caseEnd();

caseBegin("two-destinations-second-blocked", "bin/check-test-language-match/cli.js");
test("the same case written to a second destination blocks: the first already took it", () => {
  block(twoDest().second);
});
caseEnd();

caseBegin("rewrite-own-destination-not-counted", "bin/check-test-language-match/cli.js");
test("rewriting the first destination does not count its own on-disk copy as another destination", () => {
  approve(twoDest().rewrite);
});
caseEnd();

// The count-carrying kinds of the other two CLIs, run as the hook runs them (--rel plus a tmp copy).
// A source with one such violation is deleted; dest-b is judged before and after dest-a exists.
const COUNTED = {
  cm: {
    code: "MALFORMED_CASE_MARKER",
    body: sh("bin/foo.sh, bin/bar.sh", [["a", "bin/foo.sh"]], { post: [`${C.MB} "z" "bin/bar.sh"`, "echo z"] }),
  },
  // Only the counter line, so the source holds exactly one key.
  si: { code: "SELF_IMPLEMENTED_HARNESS", body: sh("bin/foo.sh", [["a", "bin/foo.sh"]], { pre: ["PASS=0"] }) },
};
let copySeq = 0;
function shared(name) {
  const { code, body } = COUNTED[name];
  const repo = mkRepo({ [SRC]: body });
  fs.rmSync(path.join(repo, ...SRC.split("/")));
  const copy = path.join(NEUTRAL, `copy-${++copySeq}.sh`);
  fs.writeFileSync(copy, body);
  const check = (rel, pooled = true) => cli(name, repo,
    ["--rel", rel, ...(pooled ? ["--source-pool", "worktree"] : []), C.posix(copy)]);
  const a = "tests/bin/dest-a.sh";
  const b = "tests/bin/dest-b.sh";
  const unpooled = check(a, false);
  const first = check(a);
  const secondAlone = check(b);
  writeRel(repo, a, body);
  const second = check(b);
  const rewrite = check(a);
  assert.strictEqual(unpooled.rc, 1, unpooled.show);
  assert.strictEqual(first.rc, 0, first.show);
  assert.strictEqual(secondAlone.rc, 0, secondAlone.show);
  assert.strictEqual(second.rc, 1, second.show);
  assert.ok(second.stdout.split(/\r?\n/).some((l) => l.startsWith(`HIGH: ${b} `) && l.includes(`code=${code}`)), second.show);
  assert.strictEqual(rewrite.rc, 0, rewrite.show);
}

caseBegin("two-destinations-case-marker-shares-count", "bin/check-case-markers/cli.js");
test("check-case-markers: one moved malformed marker covers the first destination only", () => {
  shared("cm");
});
caseEnd();

caseBegin("two-destinations-self-impl-shares-count", "bin/check-self-impl/cli.js");
test("check-self-impl: one moved self-made harness key covers the first destination only", () => {
  shared("si");
});
caseEnd();

// gitSeen(name, body) — one pooled CLI run over body with GIT_TRACE on: git appends to the trace
// file whenever it is started, so a silent call is seen too.
let traceSeq = 0;
function gitSeen(name, body) {
  const rel = "tests/bin/dest.sh";
  const repo = mkRepo({});
  writeRel(repo, rel, body);
  const trace = path.join(ROOT, `git-trace-${++traceSeq}.log`);
  const r = cli(name, repo, ["--rel", rel, "--source-pool", "worktree", rel], { GIT_TRACE: C.posix(trace) });
  return { ...r, trace: fs.existsSync(trace) ? fs.readFileSync(trace, "utf8") : null };
}
const CLEAN = sh("bin/foo.sh, bin/bar.sh", [["a", "bin/foo.sh"], ["b", "bin/bar.sh"]]);
function noGitOnClean(name) {
  const bad = gitSeen(name, COUNTED[name].body);
  assert.strictEqual(bad.rc, 1, bad.show);
  assert.ok(bad.trace && bad.trace.includes("rev-parse"), `the trace observes git: ${bad.trace} ${bad.show}`);
  const clean = gitSeen(name, CLEAN);
  assert.strictEqual(clean.rc, 0, clean.show);
  assert.strictEqual(clean.trace, null, `git ran on a clean file: ${clean.trace}`);
}

caseBegin("no-violation-runs-no-git-case-markers", "bin/check-case-markers/cli.js");
test("check-case-markers --source-pool worktree starts no git on a clean file, and does on a violating one", () => {
  noGitOnClean("cm");
});
caseEnd();

caseBegin("no-violation-runs-no-git-self-impl", "bin/check-self-impl/cli.js");
test("check-self-impl --source-pool worktree starts no git on a clean file, and does on a violating one", () => {
  noGitOnClean("si");
});
caseEnd();

// A repo with no commit: any git read of HEAD fails, so a pool build is visible on stderr.
const noCommit = once(() => {
  const repo = path.join(ROOT, "no-commit");
  fs.mkdirSync(repo);
  gitInit(repo);
  for (const f of ["bin/foo.js", "bin/foo.sh", "bin/bar.sh", "tests/lib/harness.sh"]) writeRel(repo, f, "\n");
  writeRel(repo, "tests/bin/clean.sh", sh("bin/foo.sh, bin/bar.sh", [["a", "bin/foo.sh"], ["b", "bin/bar.sh"]]));
  writeRel(repo, "tests/bin/bad.sh", sh("bin/foo.sh, bin/bar.sh", [["j", "bin/foo.js"]]));
  return repo;
});

caseBegin("no-violation-skips-pool", "bin/check-test-language-match/cli.js");
test("--source-pool worktree on a clean file: every CLI exits 0 without reading git (no stderr)", () => {
  const repo = noCommit();
  for (const name of ["lm", "cm", "si"]) {
    const r = cli(name, repo, ["--rel", "tests/bin/clean.sh", "--source-pool", "worktree", "tests/bin/clean.sh"]);
    assert.strictEqual(r.rc, 0, r.show);
    assert.deepStrictEqual(errLines(r), [], r.show);
  }
});
caseEnd();

caseBegin("violation-builds-pool-once", "bin/check-test-language-match/cli.js");
test("--source-pool worktree on a violating file builds the pool: git fails, one stderr line, still a block", () => {
  const r = cli("lm", noCommit(), ["--rel", "tests/bin/bad.sh", "--source-pool", "worktree", "tests/bin/bad.sh"]);
  assert.strictEqual(r.rc, 1, r.show);
  assert.ok(/^HIGH: .*code=TEST_LANGUAGE_MISMATCH/m.test(r.stdout), r.show);
  assert.strictEqual(errLines(r).length, 1, r.show);
});
caseEnd();

caseBegin("source-pool-with-head-usage-error", "bin/check-self-impl/cli.js");
test("--source-pool worktree with --head is a usage error naming both options", () => {
  const repo = noCommit();
  for (const name of ["lm", "si"]) {
    const r = cli(name, repo, ["--rel", "tests/bin/clean.sh", "--source-pool", "worktree", "--head", "tests/bin/bad.sh", "tests/bin/clean.sh"]);
    assert.strictEqual(r.rc, 2, r.show);
    assert.ok(r.stderr.includes("--source-pool") && r.stderr.includes("--head"), r.show);
    assert.ok(!r.stderr.includes("unknown option"), r.show);
  }
});
caseEnd();

caseBegin("source-pool-bad-value-usage-error", "bin/check-self-impl/cli.js");
test("--source-pool with a value other than worktree is a usage error", () => {
  const repo = noCommit();
  for (const name of ["lm", "si"]) {
    const r = cli(name, repo, ["--rel", "tests/bin/clean.sh", "--source-pool", "bogus", "tests/bin/clean.sh"]);
    assert.strictEqual(r.rc, 2, r.show);
  }
});
caseEnd();
