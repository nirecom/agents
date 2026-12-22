"use strict";
// Tests: hooks/enforce-worktree/handle-bash-write.js, hooks/enforce-worktree/gh-repo-target.js
// Tags: TL2, scope:issue-specific, issue-2831, issue-1978, enforce-worktree, gh, issue-create, cross-repo, session-scope, pwsh-not-required
// TL3 gap: the PreToolUse chain is driven with a synthetic payload; tests/hooks/TL3-hook-enforce-issue-create.js
// covers the registration of the new hook, not enforce-worktree.
//
// #2831 / #1978: enforce-worktree no longer judges issue filing (enforce-issue-create owns it). A command
// whose gh writes are all `gh issue create|new` is allowed from the main worktree and from a non-checkout
// cwd, whatever repo --repo / -R / GH_REPO names. Every other Group B gh write keeps the session-scope
// check, and a command mixing a create with another write is judged on the other write.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");
const { hookEnv, runHook } = require("./helpers/ew-hook");
const { issueCreateShape } = require("../../hooks/enforce-worktree/gh-repo-target");
const { parse } = require("../../hooks/lib/command-ir");

const restore = isolate();
const SB = F.makeBase("f2831ew-");
const MAIN = F.makeRepo(path.join(SB, "main"));
F.git(["-C", MAIN, "branch", "-M", "main"]);
F.git(["-C", MAIN, "remote", "add", "origin", "https://github.com/example-owner/session-repo.git"]);
const PLAIN = path.join(SB, "plain");
fs.mkdirSync(PLAIN, { recursive: true });
const ENV = hookEnv(SB, { ENFORCE_WORKTREE_ADDITIONAL_REPOS: undefined, GH_REPO: undefined });

after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const verdictOf = (cwd, command) => runHook("Bash", { command }, { cwd, env: ENV });
function expectVerdict(cwd, command, want) {
  const r = verdictOf(cwd, command);
  assert.equal(r.verdict, want, `${want} expected for [${command}] from ${path.basename(cwd)}: ${r.verdict} ${r.reason}`);
  return r;
}

const CREATES = [
  "gh issue create -t title -b body",
  "gh issue new -t title -b body",
  "gh issue create --repo example-owner/unmanaged -t title -b body",
  "gh issue create -R example-owner/unmanaged -t title -b body",
  "gh issue create --repo=example-owner/unmanaged -t title -b body",
  "GH_REPO=example-owner/unmanaged gh issue create -t title -b body",
  "gh issue new --repo example-owner/unmanaged -t title -b body",
  "gh issue create --repo example-owner/session-repo -t title -b body",
];

caseBegin("issue-create-from-main-worktree-not-stopped", "hooks/enforce-worktree/handle-bash-write.js");
test("issue-create-from-main-worktree-not-stopped", () => {
  for (const c of CREATES) expectVerdict(MAIN, c, "allow");
});
caseEnd();

caseBegin("issue-create-from-non-checkout-cwd-not-stopped", "hooks/enforce-worktree/handle-bash-write.js");
test("issue-create-from-non-checkout-cwd-not-stopped", () => {
  // #1978: filing into a github.com repo from a cwd that is no checkout at all.
  for (const c of CREATES.filter((x) => /unmanaged/.test(x))) expectVerdict(PLAIN, c, "allow");
});
caseEnd();

caseBegin("issue-create-chained-creates-not-stopped", "hooks/enforce-worktree/gh-repo-target.js");
test("issue-create-chained-creates-not-stopped", () => {
  expectVerdict(PLAIN, "gh issue create -R example-owner/a -t x -b y && gh issue new --repo example-owner/b -t x -b y", "allow");
  expectVerdict(MAIN, "gh issue create -t x -b y && gh issue create -R example-owner/unmanaged -t x -b y", "allow");
});
caseEnd();

caseBegin("other-cross-repo-gh-write-still-stopped", "hooks/enforce-worktree/handle-bash-write.js");
test("other-cross-repo-gh-write-still-stopped", () => {
  // The session-scope check covers the Group B gh writes (isGhWriteArgv): merge, delete, release, api.
  for (const c of [
    "gh pr merge 1 --repo example-owner/unmanaged --squash",
    "gh issue delete 1 -R example-owner/unmanaged --yes",
    "gh release create v1 --repo example-owner/unmanaged",
    "gh repo delete example-owner/unmanaged --yes",
  ]) {
    const r = expectVerdict(PLAIN, c, "block");
    assert.match(r.reason, /gh write blocked/, `session-scope reason for [${c}]`);
  }
});
caseEnd();

caseBegin("issue-create-mixed-with-another-write-stopped", "hooks/enforce-worktree/gh-repo-target.js");
test("issue-create-mixed-with-another-write-stopped", () => {
  expectVerdict(PLAIN, "gh issue create --repo example-owner/a -t x -b y && gh pr merge 1 --repo example-owner/a --squash", "block");
  expectVerdict(PLAIN, "gh issue create --repo example-owner/a -t x -b y; gh issue delete 1 --repo example-owner/a --yes", "block");
  expectVerdict(MAIN, "gh issue create -t x -b y && echo z > README.md", "block");
});
caseEnd();

caseBegin("issue-create-text-in-a-value-does-not-exempt", "hooks/enforce-worktree/gh-repo-target.js");
test("issue-create-text-in-a-value-does-not-exempt", () => {
  // The create must be the gh argv itself, not a string inside another write's value.
  expectVerdict(PLAIN, "gh release create v1 --repo example-owner/a --notes \"gh issue create -t x\"", "block");
  expectVerdict(PLAIN, "gh pr merge 1 --repo example-owner/a --subject \"gh issue new\"", "block");
});
caseEnd();

const REDIRECT_SHAPES = [
  [" 2>&1", "creates-only"],
  [" >&2", "creates-only"],
  [" 2>&-", "creates-only"],
  [" > /dev/null 2>&1", "creates-only"],
  [" >& README.md", "creates-and-other"],
  [" >&README.md", "creates-and-other"],
  [" >&1file", "creates-and-other"],
  [" &> README.md", "creates-and-other"],
  [" > README.md", "creates-and-other"],
];

caseBegin("issue-create-redirect-shape", "hooks/enforce-worktree/gh-repo-target.js");
test("issue-create-redirect-shape", () => {
  for (const [suffix, want] of REDIRECT_SHAPES) {
    const command = `gh issue create --title t --body b${suffix}`;
    assert.equal(issueCreateShape(parse(command)), want, `shape of [${command}]`);
  }
});
caseEnd();
