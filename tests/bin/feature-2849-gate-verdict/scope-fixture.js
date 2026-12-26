"use strict";
// Fixture for the #3353 commit-scope cases of tests/bin/feature-2849-gate-verdict.js. Not a test on
// its own. The caller runs harness isolate() BEFORE requiring this file, so the begun-workflow state
// is written to the caller's temp state dir.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const { buildSessionState } = require("../../lib/session-state-fixture");

const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const { decideCommitScope } = require(path.join(HOOKS, "workflow-gate", "commit-scope.js"));
const { enumerateCommitTargets } = require(path.join(HOOKS, "lib", "commit-targets.js"));
const { readWfTargetRepos } = require(path.join(HOOKS, "lib", "wf-target-repos.js"));
const { readState } = require(path.join(HOOKS, "workflow-state"));

const norm = (p) => (typeof p === "string" ? p.replace(/\\/g, "/") : p);

function git(dir, ...args) {
  const done = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(done.status, 0, `git ${args.join(" ")}: ${done.stderr || done.error}`);
}

function stageChange(dir) {
  fs.writeFileSync(path.join(dir, "a.txt"), "staged\n");
  git(dir, "add", "a.txt");
}

// repoPair(base, name) -> { main, linked } — a repo and its linked worktree, a change staged in each.
function repoPair(base, name) {
  const main = path.join(base, name);
  const linked = path.join(base, `${name}-linked`);
  gitInit(main);
  git(main, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false",
    "commit", "-q", "--no-verify", "--allow-empty", "-m", "fixture");
  git(main, "worktree", "add", "-q", "-b", `feature/${name}`, linked);
  stageChange(main);
  stageChange(linked);
  return { main, linked };
}

// seedBegunWorkflow(sid, cwd) — a begun workflow whose target set is exactly the repo at `cwd`.
function seedBegunWorkflow(sid, cwd) {
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`), JSON.stringify(buildSessionState({ sid, cwd })));
  const targets = readWfTargetRepos(sid, readState(sid));
  assert.strictEqual(targets.ok, true, `target set unreadable: ${targets.reason}`);
  assert.deepStrictEqual(targets.members.map((m) => norm(m.declaredPath)), [norm(cwd)]);
}

// scopeOf(gateOpts) — the real scoping verdict for the stdin and CLAUDE_PROJECT_DIR runGate handed over.
function scopeOf(gateOpts) {
  const input = JSON.parse(gateOpts.input);
  const { command } = input.tool_input;
  const saved = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = gateOpts.extraEnv.CLAUDE_PROJECT_DIR;
  try {
    const scope = decideCommitScope({
      sessionId: input.session_id, commitTargets: enumerateCommitTargets([command]), commitDetected: true, command, input,
    });
    return { action: scope.action, repoDir: norm(scope.repoDir) };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = saved;
  }
}

module.exports = { norm, repoPair, scopeOf, seedBegunWorkflow };
