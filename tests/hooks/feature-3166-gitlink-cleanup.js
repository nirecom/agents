"use strict";
// Tests: hooks/lib/repo-ignore/gitlinks.js
// Tags: feature-3166, gitlink, index, cleanup, literal-pathspec, index-lock, timeout, git-failure, security, recheck-unverified, head-type-change, unmerged,scope:issue-specific, TL2, pwsh-not-required, gitmodules
// TL3 gap: fixture repos only; a live main worktree whose index already holds a leaked gitlink from
// a real session is not touched.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: cleanupGitlinks removes from the main index only the mode-160000 entries under
// .claude/worktrees/ that HEAD does not hold and that the ignore rules already cover. Worktree
// files are never touched; a lock, a zero slice or any git failure removes nothing.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166gl-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const MOD = "hooks/lib/repo-ignore/gitlinks.js";
const { createDeadline } = require(F.rel("hooks/lib/hook-deadline.js"));
const roomy = () => createDeadline({ hookTimeoutMs: 600000, uptimeSec: () => 0 });
const SHA = "1234567890123456789012345678901234567890";

let n = 0;
const repo = (name) => F.makeRepo(path.join(SB, `${name}-${++n}`, "main"));
const ignoreBase = (main) => fs.writeFileSync(path.join(main, ".git", "info", "exclude"), ".claude/worktrees/\n");
const cacheGitlink = (main, p) => F.git(["-C", main, "update-index", "--add", "--cacheinfo", `160000,${SHA},${p}`]);
const indexOf = (main) => F.git(["-C", main, "ls-files", "-s"]);
const has = (main, p) => indexOf(main).split(/\r?\n/).some((l) => l.endsWith(`\t${p}`));
const clean = (main, opts) => F.need(MOD, "cleanupGitlinks")(main, opts || { deadline: roomy() });
const ignoredPlain = (main, p) => spawnSync("git", ["-C", main, "check-ignore", "-q", p], { timeout: 30000 }).status === 0;

caseBegin("dirty-nested-worktree-gitlink-is-unstaged-files-kept", "hooks/lib/repo-ignore/gitlinks.js");
test("dirty-nested-worktree-gitlink-is-unstaged-files-kept", () => {
  const main = repo("dirty");
  const wt = F.addWorktree(main, path.join(main, ".claude", "worktrees", "n1"), "feature/n1");
  F.git(["-C", main, "add", "-A"]);
  assert.match(indexOf(main), /^160000 .*\t\.claude\/worktrees\/n1$/m, "fixture: gitlink staged");
  fs.writeFileSync(path.join(wt, "untracked.txt"), "u\n");
  fs.writeFileSync(path.join(wt, "README.md"), "changed\n");
  F.git(["-C", wt, "commit", "-q", "--no-verify", "-am", "move head"]);
  fs.writeFileSync(path.join(wt, "README.md"), "dirty again\n");
  ignoreBase(main);
  clean(main);
  assert.ok(!has(main, ".claude/worktrees/n1"), `gitlink removed: ${indexOf(main)}`);
  assert.ok(fs.existsSync(path.join(wt, "untracked.txt")) && fs.existsSync(path.join(wt, ".git")), "worktree files kept");
  assert.equal(fs.readFileSync(path.join(wt, "README.md"), "utf8"), "dirty again\n");
  assert.ok(ignoredPlain(main, ".claude/worktrees/n1"), "plain check-ignore now reports it ignored");
});
caseEnd();

caseBegin("committed-gitlink-is-kept-without-staged-deletion", "hooks/lib/repo-ignore/gitlinks.js");
test("committed-gitlink-is-kept-without-staged-deletion", () => {
  const main = repo("committed");
  cacheGitlink(main, ".claude/worktrees/c1");
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "commit gitlink"]);
  ignoreBase(main);
  let r;
  assert.doesNotThrow(() => {
    r = clean(main);
  });
  assert.ok(has(main, ".claude/worktrees/c1"), "committed gitlink kept");
  assert.equal(F.git(["-C", main, "diff", "--cached", "--name-status"]).trim(), "", "no staged deletion");
  assert.notEqual(r, undefined, "a result is reported");
});
caseEnd();

caseBegin("unborn-head-index-only-gitlink-is-removed", "hooks/lib/repo-ignore/gitlinks.js");
test("unborn-head-index-only-gitlink-is-removed", () => {
  const main = path.join(SB, `unborn-${++n}`, "main");
  fs.mkdirSync(main, { recursive: true });
  gitInit(main);
  cacheGitlink(main, ".claude/worktrees/u1");
  ignoreBase(main);
  clean(main);
  assert.ok(!has(main, ".claude/worktrees/u1"), `removed: ${indexOf(main)}`);
});
caseEnd();

caseBegin("gitlinks-outside-default-base-and-non-gitlinks-are-kept", "hooks/lib/repo-ignore/gitlinks.js");
test("gitlinks-outside-default-base-and-non-gitlinks-are-kept", () => {
  const main = repo("scope");
  fs.writeFileSync(path.join(main, ".git", "info", "exclude"), ".claude/worktrees/\nvendor/\nwt/\n");
  cacheGitlink(main, "vendor/sub");
  cacheGitlink(main, "wt/x");
  cacheGitlink(main, ".claude/worktrees-other");
  fs.mkdirSync(path.join(main, ".claude", "worktrees"), { recursive: true });
  fs.writeFileSync(path.join(main, ".claude", "worktrees", "plain.txt"), "p\n");
  F.git(["-C", main, "add", "-f", ".claude/worktrees/plain.txt"]);
  cacheGitlink(main, ".claude/worktrees/gone");
  const prev = process.env.WORKTREE_BASE_DIR;
  process.env.WORKTREE_BASE_DIR = path.join(main, "wt").replace(/\\/g, "/");
  try {
    clean(main);
  } finally {
    if (prev === undefined) delete process.env.WORKTREE_BASE_DIR;
    else process.env.WORKTREE_BASE_DIR = prev;
  }
  for (const p of ["vendor/sub", "wt/x", ".claude/worktrees-other", ".claude/worktrees/plain.txt"]) {
    assert.ok(has(main, p), `${p} kept`);
  }
  assert.ok(!has(main, ".claude/worktrees/gone"), "the in-scope gitlink is removed (non-vacuous)");
});
caseEnd();

caseBegin("not-ignored-gitlink-is-kept", "hooks/lib/repo-ignore/gitlinks.js");
test("not-ignored-gitlink-is-kept", () => {
  const main = repo("notignored");
  fs.writeFileSync(path.join(main, ".git", "info", "exclude"), "");
  cacheGitlink(main, ".claude/worktrees/v1");
  let r;
  assert.doesNotThrow(() => {
    r = clean(main);
  });
  assert.ok(has(main, ".claude/worktrees/v1"), "kept: removing it would be re-staged by the next add -A");
  assert.notEqual(r, undefined, "a result is reported");
});
caseEnd();

caseBegin("index-lock-skips-cleanup", "hooks/lib/repo-ignore/gitlinks.js");
test("index-lock-skips-cleanup", () => {
  const main = repo("lock");
  cacheGitlink(main, ".claude/worktrees/l1");
  ignoreBase(main);
  const lock = path.join(main, ".git", "index.lock");
  fs.writeFileSync(lock, "");
  try {
    clean(main);
  } finally {
    fs.rmSync(lock, { force: true });
  }
  assert.ok(has(main, ".claude/worktrees/l1"), "nothing removed while the index is locked");
});
caseEnd();

caseBegin("zero-slice-removes-nothing", "hooks/lib/repo-ignore/gitlinks.js");
test("zero-slice-removes-nothing", () => {
  const main = repo("zero");
  cacheGitlink(main, ".claude/worktrees/z1");
  ignoreBase(main);
  clean(main, { deadline: createDeadline({ hookTimeoutMs: 0, uptimeSec: () => 0 }) });
  assert.ok(has(main, ".claude/worktrees/z1"));
});
caseEnd();

caseBegin("linked-worktree-cwd-changes-only-the-main-index", "hooks/lib/repo-ignore/gitlinks.js");
test("linked-worktree-cwd-changes-only-the-main-index", () => {
  const fn = F.need(MOD, "cleanupGitlinks");
  const main = repo("linked");
  const wt = F.addWorktree(main, path.join(path.dirname(main), "linked"), "feature/linked");
  cacheGitlink(main, ".claude/worktrees/m1");
  cacheGitlink(wt, ".claude/worktrees/w1");
  ignoreBase(main);
  const cwd = process.cwd();
  process.chdir(wt);
  try {
    fn(main, { deadline: roomy() });
  } finally {
    process.chdir(cwd);
  }
  assert.ok(!has(main, ".claude/worktrees/m1"), "main index cleaned");
  assert.ok(has(wt, ".claude/worktrees/w1"), "linked worktree index untouched");
});
caseEnd();

// A repo where cleanup would remove something: a committed gitlink c1, an index-only gitlink u1
// and a real nested worktree n1 staged by `add -A`.
function removableRepo(name) {
  const main = repo(name);
  cacheGitlink(main, ".claude/worktrees/c1");
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "commit gitlink c1"]);
  const wt = F.addWorktree(main, path.join(main, ".claude", "worktrees", "n1"), "feature/n1");
  fs.writeFileSync(path.join(wt, "untracked.txt"), "u\n");
  // Stage n1 by name: `add -A` would also stage the deletion of c1, which has no directory.
  F.git(["-C", main, "add", "--", ".claude/worktrees/n1"]);
  cacheGitlink(main, ".claude/worktrees/u1");
  ignoreBase(main);
  for (const p of ["c1", "u1", "n1"]) assert.ok(has(main, `.claude/worktrees/${p}`), `fixture: ${p} staged: ${indexOf(main)}`);
  assert.equal(F.git(["-C", main, "diff", "--cached", "--name-status", "--", ".claude/worktrees/c1"]).trim(), "", "fixture: no staged deletion of c1");
  return { main, wt };
}
const indexBytes = (main) => fs.readFileSync(path.join(main, ".git", "index"));

caseBegin("ls-tree-failure-removes-nothing", "hooks/lib/repo-ignore/gitlinks.js");
test("ls-tree-failure-removes-nothing", () => {
  const { main } = removableRepo("lstree");
  // Delete HEAD's root tree object: rev-parse HEAD still works, ls-tree HEAD fails.
  const tree = F.git(["-C", main, "rev-parse", "HEAD^{tree}"]).trim();
  fs.rmSync(path.join(main, ".git", "objects", tree.slice(0, 2), tree.slice(2)));
  const st = spawnSync("git", ["-C", main, "ls-tree", "-r", "HEAD"], { timeout: 30000 });
  assert.notEqual(st.status, 0, "fixture: ls-tree HEAD fails");
  const fn = F.need(MOD, "cleanupGitlinks");
  const before = indexBytes(main);
  assert.doesNotThrow(() => fn(main, { deadline: roomy() }));
  assert.ok(indexBytes(main).equals(before), `index unchanged: ${indexOf(main)}`);
  assert.ok(has(main, ".claude/worktrees/c1") && has(main, ".claude/worktrees/u1"), "no entry removed, no staged deletion");
});
caseEnd();

// stubbedClean(main, sub, afterSub) — cleanupGitlinks in a child whose child_process makes every
// `git <sub>` call time out (ETIMEDOUT, no status), only once `git <afterSub>` ran when given;
// other git calls run for real. The child prints the result as JSON.
const STUB = path.join(SB, "timeout-stub.js");
fs.writeFileSync(STUB, [
  "const cp = require('child_process');",
  "const sub = process.env.F3166_TIMEOUT_SUB;",
  "const afterSub = process.env.F3166_TIMEOUT_AFTER;",
  "let armed = !afterSub;",
  "const isGit = (file, args) => /(^|[\\\\/])git(\\.exe)?$/.test(String(file)) && Array.isArray(args);",
  "const hit = (file, args) => armed && isGit(file, args) && args.includes(sub);",
  "const err = () => Object.assign(new Error(`spawnSync git ETIMEDOUT (${sub})`), { code: 'ETIMEDOUT' });",
  "for (const k of ['spawnSync', 'execFileSync']) {",
  "  const orig = cp[k];",
  "  cp[k] = function (file, args, ...rest) {",
  "    if (!hit(file, args)) {",
  "      const r = orig.call(this, file, args, ...rest);",
  "      if (afterSub && isGit(file, args) && args.includes(afterSub)) armed = true;",
  "      return r;",
  "    }",
  "    if (k === 'execFileSync') throw err();",
  "    return { pid: 0, status: null, signal: 'SIGTERM', stdout: '', stderr: '', output: [null, '', ''], error: err() };",
  "  };",
  "}",
  "",
].join("\n"));
function stubbedClean(main, sub, afterSub) {
  const code = `const {createDeadline}=require(${JSON.stringify(F.rel("hooks/lib/hook-deadline.js"))});` +
    `process.stdout.write(JSON.stringify(require(${JSON.stringify(F.rel(MOD))}).cleanupGitlinks(${JSON.stringify(main)},` +
    "{deadline:createDeadline({hookTimeoutMs:600000,uptimeSec:()=>0})})));";
  const env = Object.assign({}, process.env, { F3166_TIMEOUT_SUB: sub });
  if (afterSub) env.F3166_TIMEOUT_AFTER = afterSub;
  delete env.CLAUDE_CODE_SESSION_ID;
  return F.runNode(["-r", STUB, "-e", code], { cwd: main, env });
}
function assertTimeoutRemovesNothing(sub) {
  const { main, wt } = removableRepo(`to-${sub}`);
  const probe = "const r=require('child_process').spawnSync('git',['-C','.','" + sub + "','-h']);" +
    "process.stdout.write(String(r.status)+':'+(r.error&&r.error.code));";
  const env = Object.assign({}, process.env, { F3166_TIMEOUT_SUB: sub });
  assert.equal(F.runNode(["-r", STUB, "-e", probe], { cwd: main, env }).out, "null:ETIMEDOUT", "fixture: stub times out git " + sub);
  F.need(MOD, "cleanupGitlinks");
  const before = indexBytes(main);
  const r = stubbedClean(main, sub);
  assert.equal(r.rc, 0, `${sub} timeout does not throw: rc=${r.rc} err=${r.err}`);
  assert.ok(indexBytes(main).equals(before), `${sub} timeout: index unchanged: ${indexOf(main)}`);
  assert.ok(fs.existsSync(path.join(wt, "untracked.txt")) && fs.existsSync(path.join(wt, ".git")), "worktree files kept");
}

caseBegin("rev-parse-timeout-is-not-unborn-and-removes-nothing", "hooks/lib/repo-ignore/gitlinks.js");
test("rev-parse-timeout-is-not-unborn-and-removes-nothing", () => {
  // Unborn HEAD would read as an empty HEAD set and remove c1 (a staged deletion); a timeout must not.
  assertTimeoutRemovesNothing("rev-parse");
});
caseEnd();

caseBegin("check-ignore-timeout-removes-nothing", "hooks/lib/repo-ignore/gitlinks.js");
test("check-ignore-timeout-removes-nothing", () => {
  assertTimeoutRemovesNothing("check-ignore");
});
caseEnd();

caseBegin("update-index-timeout-keeps-index-and-files", "hooks/lib/repo-ignore/gitlinks.js");
test("update-index-timeout-keeps-index-and-files", () => {
  assertTimeoutRemovesNothing("update-index");
});
caseEnd();

caseBegin("pathspec-magic-and-glob-names-remove-no-other-entry","hooks/lib/repo-ignore/gitlinks.js");
test("pathspec-magic-and-glob-names-remove-no-other-entry", () => {
  const main = repo("magic");
  const hostile = [".claude/worktrees/:(glob)*", ".claude/worktrees/*", ".claude/worktrees/?", ".claude/worktrees/[ab]"];
  // Git for Windows refuses `:*?` in index paths unless NTFS protection is off for this repo.
  F.git(["-C", main, "config", "core.protectNTFS", "false"]);
  cacheGitlink(main, ".claude/worktrees/a");
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "committed gitlink a"]);
  fs.mkdirSync(path.join(main, ".claude", "worktrees"), { recursive: true });
  fs.writeFileSync(path.join(main, ".claude", "worktrees", "b"), "regular\n");
  F.git(["-C", main, "add", "-f", ".claude/worktrees/b"]);
  for (const p of hostile) cacheGitlink(main, p);
  ignoreBase(main);
  clean(main);
  assert.ok(has(main, ".claude/worktrees/a"), "committed gitlink a kept");
  assert.ok(has(main, ".claude/worktrees/b"), "regular file b kept");
  assert.ok(has(main, "README.md"), "unrelated tracked file kept");
  for (const p of hostile) assert.ok(!has(main, p), `${p} itself removed as a literal path`);
});
caseEnd();

// S6: the removal ran but the re-check timed out -> counted as removed, reported unverified.
caseBegin("recheck-timeout-after-removal-reports-unverified", "hooks/lib/repo-ignore/gitlinks.js");
test("recheck-timeout-after-removal-reports-unverified", () => {
  const { main, wt } = removableRepo("recheck");
  F.need(MOD, "cleanupGitlinks");
  const r = stubbedClean(main, "ls-files", "update-index");
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  const res = JSON.parse(r.out);
  assert.equal(res.removed, 2, `u1 and n1 counted as removed: ${r.out}`);
  assert.equal(res.verified, false, r.out);
  assert.equal(res.reason, "re-check did not finish", r.out);
  assert.ok(!has(main, ".claude/worktrees/u1") && !has(main, ".claude/worktrees/n1"), `removed: ${indexOf(main)}`);
  assert.ok(has(main, ".claude/worktrees/c1"), "committed c1 kept");
  assert.ok(fs.existsSync(path.join(wt, "untracked.txt")) && fs.existsSync(path.join(wt, ".git")), "worktree files kept");
});
caseEnd();

// S6: HEAD holds a regular file at the path that is now a gitlink in the index -> kept, no deletion.
caseBegin("head-file-path-turned-gitlink-is-kept-without-staged-deletion", "hooks/lib/repo-ignore/gitlinks.js");
test("head-file-path-turned-gitlink-is-kept-without-staged-deletion", () => {
  const main = repo("headfile");
  fs.mkdirSync(path.join(main, ".claude", "worktrees"), { recursive: true });
  fs.writeFileSync(path.join(main, ".claude", "worktrees", "f1"), "regular\n");
  F.git(["-C", main, "add", "-f", ".claude/worktrees/f1"]);
  F.git(["-C", main, "commit", "-q", "--no-verify", "-m", "regular file f1"]);
  cacheGitlink(main, ".claude/worktrees/f1");
  assert.match(indexOf(main), /^160000 .*\t\.claude\/worktrees\/f1$/m, "fixture: f1 is a gitlink in the index");
  ignoreBase(main);
  const r = clean(main);
  assert.match(indexOf(main), /^160000 .*\t\.claude\/worktrees\/f1$/m, "the gitlink is kept");
  assert.ok(!/^D\t/m.test(F.git(["-C", main, "diff", "--cached", "--name-status"])), "no staged deletion");
  assert.equal(r.committed, 1, JSON.stringify(r));
  assert.equal(r.removed, 0, JSON.stringify(r));
});
caseEnd();

// Review C1: --force-remove drops every stage of a path, so an unmerged gitlink would lose the
// user's conflict state. Only the stage-0 leftover may go.
caseBegin("unmerged-gitlink-conflict-stages-are-kept", "hooks/lib/repo-ignore/gitlinks.js");
test("unmerged-gitlink-conflict-stages-are-kept", () => {
  const main = repo("unmerged");
  const p = ".claude/worktrees/x1";
  const info = [1, 2, 3].map((s) => `160000 ${String(s).repeat(40)} ${s}\t${p}\n`).join("");
  const st = spawnSync("git", ["-C", main, "update-index", "--index-info"], { input: info, encoding: "utf8", timeout: 30000 });
  assert.equal(st.status, 0, `fixture: conflict entries written: ${st.stderr}`);
  cacheGitlink(main, ".claude/worktrees/u0");
  ignoreBase(main);
  const stagesOf = () => indexOf(main).split(/\r?\n/).filter((l) => l.endsWith(`\t${p}`)).map((l) => l.split(" ")[2].split("\t")[0]);
  assert.deepEqual(stagesOf(), ["1", "2", "3"], `fixture: unmerged gitlink: ${indexOf(main)}`);
  assert.match(F.git(["-C", main, "ls-files", "-u"]), /\t\.claude\/worktrees\/x1$/m, "fixture: git reports it unmerged");
  const r = clean(main);
  assert.deepEqual(stagesOf(), ["1", "2", "3"], `conflict stages kept: ${indexOf(main)}`);
  assert.ok(!has(main, ".claude/worktrees/u0"), "the stage-0 leftover is removed (non-vacuous)");
  assert.equal(r.removed, 1, JSON.stringify(r));
  assert.equal(r.verified, true, JSON.stringify(r));
});
caseEnd();

// #3166 reopen: the index's .gitmodules (read by git's own config parser) protects its submodule
// paths under the base, and an unreadable one stops the cleanup before anything is removed.
const stageGitmodules = (main, body) => {
  fs.writeFileSync(path.join(main, ".gitmodules"), body);
  F.git(["-C", main, "add", ".gitmodules"]);
};

caseBegin("gitmodules-submodule-under-the-base-is-kept", "hooks/lib/repo-ignore/gitlinks.js");
test("gitmodules-submodule-under-the-base-is-kept-even-when-ignored", () => {
  const main = repo("gitmodules");
  stageGitmodules(main, '[submodule "s1"]\n\tpath = .claude/worktrees/s1\n\turl = https://example.invalid/s1.git\n');
  cacheGitlink(main, ".claude/worktrees/s1");
  cacheGitlink(main, ".claude/worktrees/u1");
  ignoreBase(main);
  const r = clean(main);
  assert.ok(has(main, ".claude/worktrees/s1"), `the submodule gitlink is kept: ${indexOf(main)}`);
  assert.ok(!has(main, ".claude/worktrees/u1"), "the leftover beside it is removed (non-vacuous)");
  assert.equal(r.removed, 1, JSON.stringify(r));
});
caseEnd();

caseBegin("unreadable-gitmodules-removes-nothing", "hooks/lib/repo-ignore/gitlinks.js");
test("an-unreadable-or-unmerged-gitmodules-removes-nothing-with-reason", () => {
  const broken = repo("gm-broken");
  stageGitmodules(broken, '[submodule "s1"\n\tpath = .claude/worktrees/s1\n');
  const unmerged = repo("gm-unmerged");
  const blob = spawnSync("git", ["-C", unmerged, "hash-object", "-w", "--stdin"], { input: "[core]\n", encoding: "utf8", timeout: 30000 }).stdout.trim();
  const info = [1, 2, 3].map((s) => `100644 ${blob} ${s}\t.gitmodules\n`).join("");
  const st = spawnSync("git", ["-C", unmerged, "update-index", "--index-info"], { input: info, encoding: "utf8", timeout: 30000 });
  assert.equal(st.status, 0, `fixture: unmerged .gitmodules: ${st.stderr}`);
  for (const main of [broken, unmerged]) {
    cacheGitlink(main, ".claude/worktrees/u1");
    ignoreBase(main);
    const r = clean(main);
    assert.ok(has(main, ".claude/worktrees/u1"), `nothing removed: ${indexOf(main)}`);
    assert.equal(r.removed, 0, JSON.stringify(r));
    assert.equal(r.reason, "gitmodules unreadable", JSON.stringify(r));
  }
});
caseEnd();
