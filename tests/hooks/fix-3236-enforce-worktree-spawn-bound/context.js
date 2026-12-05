"use strict";
// Tests: hooks/enforce-worktree/session-scope.js
// Tags: fix-3236, enforce-worktree, additional-repos, real-git, TL2, scope:common
// Shared fixture state of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js: the temp base, the
// non-repo scratch dir, a recording resolver that stands in for git, and env / fs fault scopes.
// The dispatcher calls isolate() before requiring this module.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/worktree-leftover-fixture");

const SCOPE = "hooks/enforce-worktree/session-scope.js";
const PROBE = "hooks/enforce-worktree/subdir-repo-probe.js";
const BASE = F.makeBase("f3236sb-");
const SCRATCH = path.join(BASE, "scratch");
fs.mkdirSync(SCRATCH);
const ORIG_CWD = process.cwd();

const kindOf = (r) => (typeof r === "string" ? r : r && r.kind);

// withEnv({NAME: value|undefined}, fn): sets (or deletes) each variable around fn and restores it.
function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (k, v) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
  for (const [k, v] of Object.entries(vars)) put(k, v);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) put(k, v);
  }
}

// Runs fn from the non-repo scratch dir with ADDITIONAL_REPOS = extra and no ceiling variable.
function withScanEnv(extra, fn) {
  process.chdir(SCRATCH);
  try {
    return withEnv({ ENFORCE_WORKTREE_ADDITIONAL_REPOS: extra, GIT_CEILING_DIRECTORIES: undefined }, fn);
  } finally {
    process.chdir(ORIG_CWD);
  }
}

// In-process scope parent: two plain dirs, a main checkout, its linked worktree, a core.bare repo.
const U = path.join(BASE, "scope-parent");
const SCOPE_SUBDIRS = ["none-a", "none-b", "repo", "wt", "undec"];
function scopeParent() {
  if (fs.existsSync(U)) return U;
  for (const d of ["none-a", "none-b"]) fs.mkdirSync(path.join(U, d), { recursive: true });
  const repo = F.makeRepo(path.join(U, "repo"));
  F.addWorktree(repo, path.join(U, "wt"), "feature/scope");
  F.git(["-C", F.makeRepo(path.join(U, "undec")), "config", "core.bare", "true"]);
  return U;
}
const withScopeEnv = (fn) => withScanEnv(scopeParent(), fn);

// answers: basename -> the root the resolver returns for it; every other path resolves to null.
function recordingResolver(answers = {}) {
  const calls = [];
  const fn = (p) => {
    const b = path.basename(p);
    calls.push(b);
    return Object.prototype.hasOwnProperty.call(answers, b) ? answers[b] : null;
  };
  fn.calls = calls;
  return fn;
}

// withFsFault(method, targets, fn): fs[method] throws EACCES for each target path around fn.
function withFsFault(method, targets, fn) {
  const orig = fs[method];
  const hit = new Set(targets.map((t) => path.resolve(t).toLowerCase()));
  fs[method] = function faulty(p, ...rest) {
    if (typeof p === "string" && hit.has(path.resolve(p).toLowerCase())) {
      throw Object.assign(new Error(`EACCES: permission denied, ${method} '${p}'`), { code: "EACCES", path: p });
    }
    return orig.call(this, p, ...rest);
  };
  try {
    return fn();
  } finally {
    fs[method] = orig;
  }
}

function cleanup() {
  process.chdir(ORIG_CWD);
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

module.exports = {
  SCOPE, PROBE, BASE, SCRATCH, U, SCOPE_SUBDIRS, kindOf, withEnv, withScanEnv, scopeParent,
  withScopeEnv, recordingResolver, withFsFault, cleanup,
};
