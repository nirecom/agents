"use strict";
// bin/lib/audit-test-debt/cli.js — bin/audit-test-debt's argument handling and run lock (#2488).
// Usage: audit-test-debt [--node <name>] [--dry-run] [--force] [--full] [--file-timeout <s>] | --release-lock [--node <name>]
// --full starts a new full generation (#3291) without the test selection; --force only disables the skip.
// Exit: 0 audited, origin's HEAD already audited completely (without --force / --full), or a live run already
// holds the lock; 1 a stale lock, an invalid run, a failed test selection, a publish that did not land, or a
// failure; 2 usage.
const path = require("node:path");
const { statePaths, defaultCacheDir } = require("./state");
const lock = require("./lock");

const USAGE = "usage: audit-test-debt [--node <name>] [--dry-run] [--force] [--full] [--file-timeout <s>] | --release-lock [--node <name>]";
// A maintenance-class run-all waits at most file timeout + 60 s for a lane; that must stay strictly under
// the lane wait's 1800 s limit (past it run-all exits 4), so 1739 + 60 = 1799 is the largest file timeout.
const MAX_FILE_TIMEOUT = 1739;

function parseArgs(argv) {
  const o = { node: null, dryRun: false, force: false, full: false, releaseLock: false, fileTimeout: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--force") o.force = true;
    else if (a === "--full") o.full = true;
    else if (a === "--release-lock") o.releaseLock = true;
    else if ((a === "--node" || a === "--file-timeout") && i + 1 < argv.length) {
      const v = argv[++i];
      if (a === "--node") o.node = v;
      else if (/^[1-9]\d*$/.test(v) && Number(v) <= MAX_FILE_TIMEOUT) o.fileTimeout = Number(v);
      else return null;
    } else return null;
  }
  return o;
}

function forgeOf(repoDir, git) {
  const url = git(["remote", "get-url", "origin"], { cwd: repoDir });
  const fr = require("../../../hooks/lib/forge-router");
  const ch = fr.resolveCodehostDescriptor(url.status === 0 ? url.stdout.trim() : "", repoDir);
  const opts = { projectRoot: repoDir };
  return {
    openPullRequestForBranch: (dir, branch) => ch.openPullRequestForBranch(dir, branch, opts),
    createPullRequest: (dir, req) => ch.createPullRequest(dir, req, opts),
  };
}

function main(argv, { out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`) } = {}) {
  const o = parseArgs(argv);
  if (!o) { err(USAGE); return 2; }
  // First: everything below may load .env into process.env.
  const launchEnv = require("./child-env").snapshotLaunchEnv();
  const { audit, git, redact } = require("./audit");
  const top = git(["rev-parse", "--show-toplevel"], { cwd: process.cwd() });
  if (top.status !== 0) { err("audit-test-debt: run it from inside the audited repository"); return 2; }
  const repoDir = path.resolve(top.stdout.trim());
  const tan = require("../test-abstract-node");
  let node;
  try { node = tan.resolveNode(repoDir).NAME; } catch (e) { err(`audit-test-debt: ${e.message}`); return 2; }
  if (o.node && o.node !== node) {
    err(`audit-test-debt: --node ${o.node} is not this host's test compute node (${node})`);
    return 2;
  }
  const p = statePaths({ cacheDir: defaultCacheDir(), node });
  if (o.releaseLock) {
    try {
      out(lock.release(p.lock) ? "stale lock released" : "no lock to release");
      return 0;
    } catch (e) { err(`audit-test-debt: ${e.message}`); return 1; }
  }
  const got = lock.acquire(p.lock);
  if (!got.acquired && got.reason === "running") {
    out(`previous run in progress (pid ${got.holder.pid}, since ${got.holder.startedAt || "?"}); nothing to do`);
    return 0;
  }
  if (!got.acquired) {
    err(`audit-test-debt: stale lock (pid ${got.holder.pid} is gone); check that run, then audit-test-debt --release-lock`);
    return 1;
  }
  try {
    const { resolveOriginAccess, withOriginAccess } = require("./origin-access");
    const access = resolveOriginAccess({ repoDir, git });
    const originGit = withOriginAccess(git, access);
    const pre = require("./preflight").preflight({ git: originGit, access, env: launchEnv, cwd: repoDir });
    if (!pre.ok) { for (const l of pre.lines) err(redact(l, [repoDir, p.root])); return 1; }
    return audit({ repoDir, node, paths: p, dryRun: o.dryRun, force: o.force, full: o.full, fileTimeout: o.fileTimeout, tan,
      forgeOf: (dir) => forgeOf(dir, git), out, git: originGit, launchEnv });
  } catch (e) {
    err(`audit-test-debt: ${redact(e && e.message ? e.message : String(e), [repoDir, p.root])}`);
    return 1;
  } finally {
    lock.releaseOwn(p.lock);
  }
}

module.exports = { main, parseArgs, MAX_FILE_TIMEOUT };
