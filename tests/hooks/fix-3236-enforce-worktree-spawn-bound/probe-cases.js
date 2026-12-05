"use strict";
// Tests: hooks/enforce-worktree/subdir-repo-probe.js
// Tags: fix-3236, enforce-worktree, additional-repos, real-git, TL2, scope:common
// probeSubdir layout cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js. The return
// value may be the kind string or an object carrying .kind.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

const P = path.join(C.BASE, "probe");
fs.mkdirSync(P);
const { kindOf } = C;
const resolveRepoRoot = (d) => require(F.rel("hooks/enforce-worktree/git-repo-detection.js")).resolveRepoRoot(d);

function gitDirWithout(name, leaf) {
  const d = path.join(P, name);
  fs.mkdirSync(d);
  gitInit(d);
  fs.rmSync(path.join(d, ".git", leaf), { recursive: true, force: true });
  return d;
}
function layouts() {
  const plain = path.join(P, "plain");
  fs.mkdirSync(plain);
  const repo = F.makeRepo(path.join(P, "repo"));
  const wt = F.addWorktree(repo, path.join(P, "wt"), "feature/probe");
  const wtcfg = F.makeRepo(path.join(P, "core-worktree"));
  F.git(["-C", wtcfg, "config", "core.worktree", H.fwd(C.SCRATCH)]);
  const bare = F.makeRepo(path.join(P, "core-bare"));
  F.git(["-C", bare, "config", "core.bare", "true"]);
  const gitlink = path.join(P, "gitlink");
  F.git(["init", "-q", "--separate-git-dir", path.join(P, "gitlink-store.git"), gitlink]);
  F.git(["-C", gitlink, "config", "core.hooksPath", "/dev/null"]);
  const dangling = path.join(P, "dangling");
  F.writeGitlink(dangling, H.fwd(path.join(P, "no-such-gitdir")));
  return [
    ["no .git", plain, "none"], ["complete .git dir", repo, "repo"],
    ["no HEAD", gitDirWithout("no-head", "HEAD"), "none"], ["no objects", gitDirWithout("no-objects", "objects"), "none"],
    ["no refs", gitDirWithout("no-refs", "refs"), "none"], ["core.worktree", wtcfg, "undecidable"],
    ["core.bare=true", bare, "undecidable"], ["linked-worktree .git file", wt, "repo"],
    ["gitlink", gitlink, "undecidable"], ["dangling .git file", dangling, "undecidable"],
  ];
}
let LAYOUTS = null;
const getLayouts = () => (LAYOUTS = LAYOUTS || layouts());

function classifiesEachLayout() {
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  for (const [label, dir, want] of getLayouts()) assert.equal(kindOf(probeSubdir(dir)), want, label);
}

// Parity: wherever the probe decides (none / repo), git itself gives the same answer.
function agreesWithGit() {
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  for (const [label, dir] of getLayouts()) {
    const r = probeSubdir(dir);
    const git = resolveRepoRoot(dir);
    if (kindOf(r) === "none") assert.equal(git, null, `${label}: git finds no repo either`);
    if (kindOf(r) === "repo") {
      assert.ok(git && F.samePath(git, fs.realpathSync.native(dir)), `${label}: git root ${git}`);
      if (r && typeof r === "object" && r.root) assert.ok(F.samePath(r.root, git), `${label}: probe root ${r.root} vs ${git}`);
    }
  }
}

// extensions.worktreeConfig: core.worktree lives in a per-worktree config.worktree, not in config.
// The fs probe must not decide such a layout; git (which moves the work tree) decides instead.
function worktreeConfigIsUndecidable() {
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  const main = F.makeRepo(path.join(P, "wtconfig-main"));
  F.git(["-C", main, "config", "extensions.worktreeConfig", "true"]);
  F.git(["-C", main, "config", "--worktree", "core.worktree", H.fwd(C.SCRATCH)]);
  const host = F.makeRepo(path.join(P, "wtconfig-host"));
  const linked = F.addWorktree(host, path.join(P, "wtconfig-linked"), "feature/wtconfig");
  F.git(["-C", host, "config", "extensions.worktreeConfig", "true"]);
  F.git(["-C", linked, "config", "--worktree", "core.worktree", H.fwd(C.SCRATCH)]);
  for (const [label, dir, cfg] of [["main .git dir", main, path.join(main, ".git")], ["linked .git file", linked, null]]) {
    if (cfg) assert.ok(fs.existsSync(path.join(cfg, "config.worktree")), `${label}: fixture wrote config.worktree`);
    const git = resolveRepoRoot(dir);
    assert.ok(!git || !F.samePath(git, fs.realpathSync.native(dir)), `${label}: git moves the work tree (${git})`);
    assert.equal(kindOf(probeSubdir(dir)), "undecidable", `${label}: left to git`);
  }
}

function symlinkedGitIsUndecidable(t) {
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  const real = F.makeRepo(path.join(P, "link-target"));
  const link = path.join(P, "linked-git");
  fs.mkdirSync(link);
  try {
    fs.symlinkSync(path.join(real, ".git"), path.join(link, ".git"), process.platform === "win32" ? "junction" : "dir");
  } catch (e) {
    t.skip(`cannot create a .git link here: ${e.code || e.message}`);
    return;
  }
  assert.equal(kindOf(probeSubdir(link)), "undecidable");
}

// The probe may skip git only when it PROVES a subdirectory is not a repo. An lstat failure other
// than ENOENT proves nothing, so the subdirectory is undecidable and the resolver must still see it.
// TL3 gap: the failure is injected by replacing fs.lstatSync in-process (EACCES on one .git); a
// real ACL-denied .git on a live host is not exercised.
const DENIED_PARENT = path.join(C.BASE, "denied-parent");
let DENIED = null;
function withDeniedGit(fn) {
  DENIED = DENIED || F.makeRepo(path.join(DENIED_PARENT, "denied"));
  return C.withFsFault("lstatSync", [path.join(DENIED, ".git")], () => C.withScanEnv(DENIED_PARENT, fn));
}

function lstatFailureIsUndecidable() {
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  withDeniedGit(() => assert.equal(kindOf(probeSubdir(DENIED)), "undecidable"));
}

// trustFs:true (getSessionRepoRoots) and trustFs:false (getNarrowedSessionRoots) alike.
function lstatFailureReachesTheResolver() {
  const { getNarrowedSessionRoots, addAdditionalRepoRoots } = require(F.rel(C.SCOPE));
  withDeniedGit(() => {
    const trusted = C.recordingResolver();
    addAdditionalRepoRoots(new Set(), trusted, { trustFs: true });
    assert.ok(trusted.calls.includes("denied"), `trustFs:true resolver calls: ${trusted.calls.join(", ")}`);
    const narrowed = C.recordingResolver();
    getNarrowedSessionRoots(narrowed);
    assert.ok(narrowed.calls.includes("denied"), `trustFs:false resolver calls: ${narrowed.calls.join(", ")}`);
  });
}

module.exports = {
  classifiesEachLayout, agreesWithGit, worktreeConfigIsUndecidable, symlinkedGitIsUndecidable,
  lstatFailureIsUndecidable, lstatFailureReachesTheResolver,
};
