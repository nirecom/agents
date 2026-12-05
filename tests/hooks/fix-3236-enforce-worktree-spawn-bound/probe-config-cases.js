"use strict";
// Tests: hooks/enforce-worktree/subdir-repo-probe.js
// Tags: fix-3236, enforce-worktree, additional-repos, real-git, TL2, scope:common
// Config-layout cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js. Each row names the
// probe branch that decides it; every row first proves the layout would read "repo" without that
// branch (a sibling baseline), so dropping the branch flips the row. A security boundary: a layout
// the fs cannot read the way git does must stay undecidable, never "none" or a fs-derived "repo".

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

const Q = path.join(C.BASE, "probe-config");
fs.mkdirSync(Q);
const { kindOf } = C;
const probe = (d) => kindOf(F.need(C.PROBE, "probeSubdir")(d));
const resolveRepoRoot = (d) => require(F.rel("hooks/enforce-worktree/git-repo-detection.js")).resolveRepoRoot(d);
const realDir = (d) => fs.realpathSync.native(d);
const repoAt = (name) => F.makeRepo(path.join(Q, name));
function incFile(name) {
  const p = path.join(Q, `${name}.inc`);
  fs.writeFileSync(p, `[core]\n\tworktree = ${H.fwd(C.SCRATCH)}\n`);
  return H.fwd(p);
}
// The registered gitdir a linked worktree's .git file names.
const gitdirOf = (wt) => path.resolve(wt, F.gitlinkTarget(wt));

// (a) include.path / includeIf: the probe does not follow includes, so it leaves them to git.
// (Measured: git's discovery ignores a core.worktree reached through an include, so this is the
// conservative side, not a layout git moves.)
function includeIsUndecidable() {
  const wrong = [];
  for (const [name, key] of [["include-path", "include.path"], ["include-if", "includeIf.gitdir/i:**/include-if/.path"]]) {
    const dir = repoAt(name);
    if (probe(dir) !== "repo") wrong.push(`${name}: baseline ${probe(dir)}, want repo`);
    F.git(["-C", dir, "config", key, incFile(name)]);
    if (probe(dir) !== "undecidable") wrong.push(`${key}: probe ${probe(dir)}, want undecidable`);
  }
  assert.deepEqual(wrong, []);
}

// (b) commondir moves objects and refs out of .git: a .git with HEAD but no objects / refs of its
// own is still a repo to git, so the probe must not read it as "none".
function commondirIsUndecidable() {
  const store = repoAt("commondir-store");
  const dir = path.join(Q, "commondir");
  const dotGit = path.join(dir, ".git");
  fs.mkdirSync(dotGit, { recursive: true });
  fs.copyFileSync(path.join(store, ".git", "HEAD"), path.join(dotGit, "HEAD"));
  fs.writeFileSync(path.join(dotGit, "config"), "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\thooksPath = /dev/null\n");
  fs.writeFileSync(path.join(dotGit, "commondir"), `${H.fwd(path.join(store, ".git"))}\n`);
  assert.ok(F.samePath(resolveRepoRoot(dir) || "", realDir(dir)), `fixture: git finds a repo at ${dir}`);
  assert.equal(probe(dir), "undecidable", "commondir with no local objects / refs");
}

// (c) a config.worktree without extensions.worktreeConfig is still left to git.
function configWorktreeAloneIsUndecidable() {
  const dir = repoAt("config-worktree-alone");
  assert.equal(probe(dir), "repo", "baseline");
  fs.writeFileSync(path.join(dir, ".git", "config.worktree"), `[core]\n\tworktree = ${H.fwd(C.SCRATCH)}\n`);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, ".git", "config"), "utf8"), /worktreeconfig/i);
  assert.equal(probe(dir), "undecidable");
}

// (d) a linked worktree whose only per-worktree config is <common>/worktrees/<name>/config.worktree.
function linkedGitdirConfigWorktreeIsUndecidable() {
  const host = repoAt("gitdir-cfg-host");
  const wt = F.addWorktree(host, path.join(Q, "gitdir-cfg-wt"), "feature/gitdir-cfg");
  assert.equal(probe(wt), "repo", "baseline");
  fs.writeFileSync(path.join(gitdirOf(wt), "config.worktree"), `[core]\n\tworktree = ${H.fwd(C.SCRATCH)}\n`);
  assert.ok(!fs.existsSync(path.join(host, ".git", "config.worktree")), "fixture: no common config.worktree");
  assert.doesNotMatch(fs.readFileSync(path.join(host, ".git", "config"), "utf8"), /worktreeconfig/i);
  assert.equal(probe(wt), "undecidable");
}

// (e) core.bare false spellings are a work tree; a valueless `bare` is true to git.
function bareValues() {
  const wrong = [];
  for (const v of ["false", "no", "off", "0"]) {
    const dir = repoAt(`bare-${v}`);
    F.git(["-C", dir, "config", "core.bare", v]);
    if (probe(dir) !== "repo") wrong.push(`core.bare=${v}: probe ${probe(dir)}, want repo`);
    if (!F.samePath(resolveRepoRoot(dir) || "", realDir(dir))) wrong.push(`core.bare=${v}: git root ${resolveRepoRoot(dir)}`);
  }
  const valueless = repoAt("bare-valueless");
  const cfg = path.join(valueless, ".git", "config");
  fs.writeFileSync(cfg, fs.readFileSync(cfg, "utf8").replace(/^(\s*)bare\s*=.*$/m, "$1bare"));
  assert.match(fs.readFileSync(cfg, "utf8"), /^\s*bare\s*$/m, "fixture: valueless bare");
  if (resolveRepoRoot(valueless) !== null) wrong.push(`valueless bare: git still finds a work tree (${resolveRepoRoot(valueless)})`);
  if (probe(valueless) !== "undecidable") wrong.push(`valueless bare: probe ${probe(valueless)}, want undecidable`);
  assert.deepEqual(wrong, []);
}

// (f) a read / lstat failure other than ENOENT proves nothing. TL3 gap: EACCES is injected by
// replacing fs methods in-process; a real ACL-denied config on a live host is not exercised.
function readFailuresAreUndecidable() {
  const dir = repoAt("fault-main");
  const host = repoAt("fault-host");
  const wt = F.addWorktree(host, path.join(Q, "fault-wt"), "feature/fault");
  const common = realDir(path.join(host, ".git"));
  const rows = [
    ["read .git/config", dir, "readFileSync", path.join(dir, ".git", "config")],
    ["lstat .git/config.worktree", dir, "lstatSync", path.join(dir, ".git", "config.worktree")],
    ["lstat .git/HEAD", dir, "lstatSync", path.join(dir, ".git", "HEAD")],
    ["read <common>/config", wt, "readFileSync", path.join(common, "config")],
    ["lstat <common>/config.worktree", wt, "lstatSync", path.join(common, "config.worktree")],
    ["lstat <gitdir>/config.worktree", wt, "lstatSync", path.join(realDir(gitdirOf(wt)), "config.worktree")],
  ];
  const wrong = [];
  for (const [label, target, method, faulted] of rows) {
    if (probe(target) !== "repo") wrong.push(`${label}: baseline ${probe(target)}, want repo`);
    const got = C.withFsFault(method, [faulted], () => probe(target));
    if (got !== "undecidable") wrong.push(`${label}: EACCES gives ${got}, want undecidable`);
  }
  assert.deepEqual(wrong, []);
}

module.exports = {
  includeIsUndecidable, commondirIsUndecidable, configWorktreeAloneIsUndecidable,
  linkedGitdirConfigWorktreeIsUndecidable, bareValues, readFailuresAreUndecidable,
};
