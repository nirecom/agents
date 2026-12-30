"use strict";
// Tests: hooks/lib/main-worktree.js, hooks/lib/main-worktree/fs-discovery.js, hooks/lib/main-worktree/fs-head.js, hooks/lib/home-repo.js
// Tags: scope:issue-specific, TL2, hooks, main-worktree, load-order, regression
// main-worktree.js and fs-discovery.js require each other (#3380): with fs-discovery loaded first, a load-time copy of
// mainWorktreeOfByFs was undefined and the SessionStart repo-ignore repair ended without writing. Each row loads the
// modules in its own order in a fresh process, since the module cache of one process fixes one order.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

const LIB = path.resolve(__dirname, "..", "..", "hooks", "lib");
const restore = isolate();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "f3380-load-order-")));
const repo = path.join(root, "repo");
const linked = path.join(root, "linked");
after(() => {
  restore();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function git(args) {
  const done = spawnSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(done.status, 0, `git ${args.join(" ")}: ${done.stderr || done.error}`);
}

before(() => {
  fs.mkdirSync(repo);
  gitInit(repo);
  git(["commit", "-q", "--allow-empty", "-m", "init"]);
  git(["worktree", "add", "-q", "-b", "feature/example", linked]);
});

// home-repo.js requires fs-discovery inside gitConfigState, so its row calls that before main-worktree is loaded.
const CHILD = `
const path = require("path");
const [lib, first, linked] = process.argv.slice(1);
const loaded = require(path.join(lib, first));
if (first === "home-repo") loaded.gitConfigState(linked);
const main = require(path.join(lib, "main-worktree"));
process.stdout.write(JSON.stringify({ type: typeof main.mainWorktreeOfByFs, root: main.mainWorktreeOfByFs(linked) }));
`;

// The modules answer null on purpose while git's repository-selecting variables are set, so the child gets none.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));

function rootWithFirst(first) {
  const done = spawnSync(process.execPath, ["-e", CHILD, LIB, first, linked], { cwd: root, env: childEnv, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(done.status, 0, `${first} first: ${done.stderr || done.error}`);
  return JSON.parse(done.stdout);
}

function checkFirst(first) {
  assert.deepStrictEqual(rootWithFirst(first), { type: "function", root: repo });
}

caseBegin("main-worktree-alone", "hooks/lib/main-worktree.js");
test("main-worktree alone: a linked worktree resolves to the main worktree", () => checkFirst("main-worktree"));
caseEnd();

caseBegin("fs-discovery-first", "hooks/lib/main-worktree/fs-discovery.js");
test("fs-discovery first: a linked worktree resolves to the main worktree", () => checkFirst("main-worktree/fs-discovery"));
caseEnd();

caseBegin("fs-head-first", "hooks/lib/main-worktree/fs-head.js");
test("fs-head first: a linked worktree resolves to the main worktree", () => checkFirst("main-worktree/fs-head"));
caseEnd();

caseBegin("home-repo-first", "hooks/lib/home-repo.js");
test("home-repo first: a linked worktree resolves to the main worktree", () => checkFirst("home-repo"));
caseEnd();
