"use strict";
// bin/lib/audit-test-debt/checkout.js — the test debt audit's own checkout (#2488): a linked worktree of
// the audited repo at <state>/checkout, detached at origin's default branch and cleaned with
// `git clean -fdx` before each run. The guard runs before every clean: the target must be exactly
// <state>/checkout, share the audited repo's git common dir, and be a linked worktree (never the main
// one), so a mistaken path can never wipe someone's working tree.
const fs = require("node:fs");
const path = require("node:path");

function real(p) {
  const r = fs.realpathSync.native(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

function revParse(git, cwd, flag) {
  const r = git(["rev-parse", flag], { cwd });
  if (r.status !== 0) throw new Error(`audit-test-debt: git rev-parse ${flag} failed`);
  return real(path.resolve(cwd, r.stdout.trim()));
}

// assertOwnCheckout({target, stateCheckout, repoDir, git}) — throws unless target passes the guard.
function assertOwnCheckout({ target, stateCheckout, repoDir, git }) {
  if (!fs.existsSync(target) || !fs.existsSync(stateCheckout)) throw new Error("audit-test-debt: checkout missing");
  if (real(target) !== real(stateCheckout)) throw new Error("audit-test-debt: refusing to clean a path other than the audit checkout");
  const common = revParse(git, target, "--git-common-dir");
  if (common !== revParse(git, repoDir, "--git-common-dir")) {
    throw new Error("audit-test-debt: refusing to clean a worktree of another repository");
  }
  if (revParse(git, target, "--git-dir") === common) throw new Error("audit-test-debt: refusing to clean a main worktree");
}

function cleanCheckout(opts) {
  assertOwnCheckout(opts);
  const r = opts.git(["clean", "-q", "-fdx"], { cwd: opts.target });
  if (r.status !== 0) throw new Error("audit-test-debt: git clean failed in the audit checkout");
}

function must(git, args, cwd) {
  const r = git(args, { cwd });
  if (r.status !== 0) throw new Error(`audit-test-debt: git ${args[0]} failed: ${String(r.stderr).trim().split(/\r?\n/)[0] || ""}`);
  return r.stdout.trim();
}

// prepare({repoDir, stateCheckout, git}) -> {sha, base}: fetch, then detach the audit checkout at
// origin's default branch (created as a linked worktree on the first run) and clean it.
function prepare({ repoDir, stateCheckout, git }) {
  must(git, ["fetch", "-q", "origin"], repoDir);
  const base = must(git, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoDir).replace(/^origin\//, "");
  const sha = must(git, ["rev-parse", "--verify", `refs/remotes/origin/${base}^{commit}`], repoDir);
  if (fs.existsSync(path.join(stateCheckout, ".git"))) {
    assertOwnCheckout({ target: stateCheckout, stateCheckout, repoDir, git });
    must(git, ["checkout", "-q", "-f", "--detach", sha], stateCheckout);
  } else {
    must(git, ["worktree", "prune"], repoDir);
    fs.mkdirSync(path.dirname(stateCheckout), { recursive: true });
    must(git, ["worktree", "add", "-q", "--detach", stateCheckout, sha], repoDir);
  }
  cleanCheckout({ target: stateCheckout, stateCheckout, repoDir, git });
  return { sha, base };
}

module.exports = { cleanCheckout, assertOwnCheckout, prepare };
