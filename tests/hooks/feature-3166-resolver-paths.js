"use strict";
// Tests: hooks/lib/main-worktree.js, hooks/lib/main-worktree/fs-discovery.js
// Tags: feature-3166, main-worktree, resolver, file-path-resolver, separate-git-dir, symlink, scope:issue-specific, TL2, pwsh-not-required, issue-3283
// TL3 gap: fixture repos only; a real Claude session cwd (linked worktree under a live main) is
// not exercised here.
//
// #3166: mainWorktreeOfByFs answers the same main worktree as the git-based mainWorktreeOf without
// spawning git, through the shared acceptMainWorktree rule; every layout it cannot read from the
// file system alone answers null so the caller falls back to git.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166rp-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const MOD = "hooks/lib/main-worktree.js";
const FSD = "hooks/lib/main-worktree/fs-discovery.js";
const byFs = (dir) => F.need(MOD, "mainWorktreeOfByFs")(dir);
const { mainWorktreeOf } = require(F.rel(MOD));
const REPO_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM"];
const SKIP_CODES = new Set(["EPERM", "EACCES", "ENOSYS", "EOPNOTSUPP"]);

const MAIN = F.makeRepo(path.join(SB, "main"));
const SUB = path.join(MAIN, "sub", "deeper");
fs.mkdirSync(SUB, { recursive: true });
const NESTED = F.addWorktree(MAIN, path.join(MAIN, ".claude", "worktrees", "wt-in"), "feature/in");
const SIBLING = F.addWorktree(MAIN, path.join(SB, "wt-out"), "feature/out");

function assertAgree(dir, label) {
  const want = mainWorktreeOf(dir);
  assert.ok(want, `${label}: git path resolves (fixture sanity)`);
  const got = byFs(dir);
  assert.ok(F.samePath(got, want), `${label}: byFs=${got} git=${want}`);
}

caseBegin("by-fs-agrees-with-git-in-a-plain-repo", "hooks/lib/main-worktree/fs-discovery.js");
test("by-fs-agrees-with-git-in-a-plain-repo", () => assertAgree(MAIN, "main"));
caseEnd();

caseBegin("by-fs-agrees-with-git-in-a-subdirectory", "hooks/lib/main-worktree/fs-discovery.js");
test("by-fs-agrees-with-git-in-a-subdirectory", () => assertAgree(SUB, "sub/deeper"));
caseEnd();

caseBegin("by-fs-agrees-with-git-in-linked-worktrees", "hooks/lib/main-worktree/fs-discovery.js");
test("by-fs-agrees-with-git-in-linked-worktrees", () => {
  assertAgree(NESTED, "nested linked worktree");
  assertAgree(SIBLING, "sibling linked worktree");
  assert.ok(F.samePath(byFs(NESTED), MAIN), "the nested worktree resolves to the main, not itself");
});
caseEnd();

caseBegin("separate-git-dir-is-null", "hooks/lib/main-worktree/fs-discovery.js");
test("separate-git-dir-is-null", () => {
  const work = path.join(SB, "sep-work");
  const done = spawnSync("git", ["init", "-q", "--separate-git-dir", path.join(SB, "sep-store"), work], { encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  F.git(["-C", work, "config", "core.hooksPath", "/dev/null"]);
  assert.equal(mainWorktreeOf(work), null, "git path rejects it (fixture sanity)");
  assert.equal(byFs(work), null);
});
caseEnd();

caseBegin("repo-selecting-env-makes-by-fs-null", "hooks/lib/main-worktree/fs-discovery.js");
test("repo-selecting-env-makes-by-fs-null", () => {
  const fn = F.need(MOD, "mainWorktreeOfByFs");
  assert.ok(F.samePath(fn(MAIN), MAIN), "answers without the env (baseline)");
  for (const name of REPO_ENV) {
    const saved = process.env[name];
    process.env[name] = name === "GIT_DISCOVERY_ACROSS_FILESYSTEM" ? "1" : path.join(MAIN, ".git");
    try {
      assert.equal(fn(MAIN), null, `${name} set -> null`);
    } finally {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    }
  }
});
caseEnd();

caseBegin("malformed-dot-git-file-is-null", "hooks/lib/main-worktree/fs-discovery.js");
test("malformed-dot-git-file-is-null", () => {
  const dir = path.join(SB, "malformed");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, ".git"), "not a gitlink\n");
  assert.equal(byFs(dir), null);
  const dangling = path.join(SB, "dangling");
  F.writeGitlink(dangling, path.join(SB, "no-such-admin"));
  assert.equal(byFs(dangling), null, "a gitlink to a missing admin dir is null");
});
caseEnd();

caseBegin("symlinked-dot-git-is-null", "hooks/lib/main-worktree/fs-discovery.js");
test("symlinked-dot-git-is-null", (t) => {
  const fn = F.need(MOD, "mainWorktreeOfByFs");
  const dir = path.join(SB, "linked-dotgit");
  fs.mkdirSync(dir);
  try {
    fs.symlinkSync(path.join(MAIN, ".git"), path.join(dir, ".git"), "junction");
  } catch (e) {
    if (process.platform === "win32" && SKIP_CODES.has(e.code)) return t.skip(`directory junction unavailable here (${e.code})`);
    throw e;
  }
  assert.equal(fn(dir), null);
});
caseEnd();

caseBegin("non-repo-and-bare-are-null", "hooks/lib/main-worktree/fs-discovery.js");
test("non-repo-and-bare-are-null", () => {
  const fn = F.need(MOD, "mainWorktreeOfByFs");
  const plain = path.join(SB, "plain");
  fs.mkdirSync(plain);
  assert.equal(fn(plain), null, "outside any repo");
  const bare = path.join(SB, "bare.git");
  F.git(["init", "-q", "--bare", bare]);
  assert.equal(fn(bare), null, "bare repo");
});
caseEnd();

caseBegin("accept-main-worktree-is-shared-and-exported", "hooks/lib/main-worktree.js");
test("accept-main-worktree-is-shared-and-exported", () => {
  const accept = F.need(MOD, "acceptMainWorktree");
  assert.ok(F.samePath(accept(path.join(MAIN, ".git")), MAIN));
  assert.equal(accept(path.join(SB, "sep-store-missing")), null);
  assert.equal(typeof F.need(MOD, "withoutGitRepoEnv"), "function");
});
caseEnd();

caseBegin("git-path-main-worktree-of-is-unchanged", "hooks/lib/main-worktree.js");
test("git-path-main-worktree-of-is-unchanged", () => {
  assert.ok(F.samePath(mainWorktreeOf(MAIN), MAIN));
  assert.ok(F.samePath(mainWorktreeOf(SUB), MAIN));
  assert.ok(F.samePath(mainWorktreeOf(NESTED), MAIN));
  assert.ok(F.samePath(mainWorktreeOf(SIBLING), MAIN));
  assert.equal(mainWorktreeOf(path.join(SB, "no-such-dir")), null);
});
caseEnd();

// #3283 S8: checkoutAbsentByFs(dir) is true only when no discovery env is set, dir is an existing absolute path, and
// no .git (dir or file) nor a bare marker (HEAD + objects) sits in dir or any parent.
const absent = (dir) => F.need(FSD, "checkoutAbsentByFs")(dir);

caseBegin("checkout-absent-by-fs-true-only-outside-git", "hooks/lib/main-worktree/fs-discovery.js");
test("checkout-absent-by-fs-true-for-a-plain-dir", () => {
  const plain = path.join(SB, "absent-plain", "child");
  fs.mkdirSync(plain, { recursive: true });
  assert.equal(absent(plain), true);
});
test("checkout-absent-by-fs-false-inside-a-checkout", () => {
  assert.equal(absent(MAIN), false, ".git dir");
  assert.equal(absent(SUB), false, "a child of a .git dir");
  assert.equal(absent(NESTED), false, "a linked worktree (.git file)");
  const odd = path.join(SB, "absent-malformed");
  fs.mkdirSync(path.join(odd, "child"), { recursive: true });
  fs.writeFileSync(path.join(odd, ".git"), "not a gitlink\n");
  assert.equal(absent(odd), false, "an unreadable .git file");
  assert.equal(absent(path.join(odd, "child")), false, "a child of an unreadable .git file");
});
test("checkout-absent-by-fs-false-for-a-bare-repo", () => {
  const bare = path.join(SB, "absent-bare.git");
  F.git(["init", "-q", "--bare", bare]);
  assert.equal(absent(bare), false, "HEAD + objects");
  const inner = path.join(bare, "objects", "info");
  fs.mkdirSync(inner, { recursive: true });
  assert.equal(absent(inner), false, "inside a bare repo");
});
test("checkout-absent-by-fs-false-for-missing-or-relative-paths", () => {
  assert.equal(absent(path.join(SB, "absent-no-such-dir")), false, "a missing dir");
  assert.equal(absent("relative/dir"), false, "a relative path");
});
test("checkout-absent-by-fs-false-with-a-discovery-env", () => {
  const plain = path.join(SB, "absent-env");
  fs.mkdirSync(plain, { recursive: true });
  assert.equal(absent(plain), true, "baseline without the env");
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(SB, "no-such-git-dir");
  try {
    assert.equal(absent(plain), false, "GIT_DIR set");
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
  }
});
caseEnd();
