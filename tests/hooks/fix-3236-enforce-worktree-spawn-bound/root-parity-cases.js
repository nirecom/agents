"use strict";
// Tests: hooks/enforce-worktree/session-scope.js, hooks/enforce-worktree/subdir-repo-probe.js, hooks/enforce-worktree.js
// Tags: fix-3236, enforce-worktree, additional-repos, real-git, junction, TL2, scope:common
// Root-parity cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js. Session scope is the
// strict Set.has of isInSessionScope (bash-write-scope/scope-checks.js) over normalizeForCompare
// output, so a fs-derived scan root that differs by one character from git's turns a block into an
// allow. BASE_ROOTS replays the 411c09f2 scan (one git per directory entry) as the base oracle.
// TL3 gap: a mapped / subst drive and a case-insensitive POSIX volume (macOS) are not exercised.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

const R = path.join(C.BASE, "parity");
const detection = () => require(F.rel("hooks/enforce-worktree/git-repo-detection.js"));
const sorted = (set) => [...set].sort();

let FX = null;
let FX_LINK_ERR = "";
function link(target, at) {
  try {
    fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
    return at;
  } catch (e) {
    FX_LINK_ERR = e.code || e.message;
    return null;
  }
}
// parent: plain/, zmain (main checkout on main), zwt (linked, feature/parity); jparent links to
// parent; sub-parent holds jmain, a directory link to zmain.
function fixture() {
  if (FX) return FX;
  const parent = path.join(R, "parent");
  fs.mkdirSync(path.join(parent, "plain"), { recursive: true });
  const main = F.makeRepo(path.join(parent, "zmain"));
  F.git(["-C", main, "branch", "-M", "main"]);
  const wt = F.addWorktree(main, path.join(parent, "zwt"), "feature/parity");
  const subParent = path.join(R, "sub-parent");
  fs.mkdirSync(subParent);
  FX = { parent, main, wt, jparent: link(parent, path.join(R, "jparent")), subParent, jmain: link(main, path.join(subParent, "jmain")) };
  return FX;
}

// 411c09f2 addAdditionalRepoRoots for one entry: every directory entry goes to git.
function baseRoots(extra) {
  const { resolveRepoRoot } = detection();
  const roots = new Set();
  const resolved = path.resolve(extra);
  const root = resolveRepoRoot(resolved);
  if (root) return roots.add(root);
  for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const sub = resolveRepoRoot(path.join(resolved, entry.name));
    if (sub) roots.add(sub);
  }
  return roots;
}

caseBegin("scan-root-equals-git-root-as-set-has-consumes-it-body", "hooks/enforce-worktree/session-scope.js");
// (a) the scan root equals git's root string for string, as Set.has consumes it.
function scanRootEqualsGitRoot(t) {
  const fx = fixture();
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  const addAdditionalRepoRoots = F.need(C.SCOPE, "addAdditionalRepoRoots");
  const { resolveRepoRoot, findRepoRoot } = detection();
  const { isInSessionScope } = require(F.rel("hooks/enforce-worktree/bash-write-scope"));
  const diverged = [];
  const parents = [["native", fx.parent], ["forward-slash", H.fwd(fx.parent)]];
  if (fx.jparent) parents.push(["junction", fx.jparent]);
  for (const [label, spelled] of parents) {
    for (const sub of ["zmain", "zwt"]) {
      const dir = path.join(path.resolve(spelled), sub);
      const p = probeSubdir(dir);
      const git = resolveRepoRoot(dir);
      if (C.kindOf(p) !== "repo") {
        diverged.push(`${label}/${sub}: probe ${C.kindOf(p)}, want repo`);
        continue;
      }
      if (p.root !== git) diverged.push(`${label}/${sub}: scan root ${JSON.stringify(p.root)} !== git root ${JSON.stringify(git)}`);
      for (const fileDir of [dir, path.join(fx.parent, sub)]) {
        const found = findRepoRoot(path.join(fileDir, "README.md"));
        const viaScan = isInSessionScope(found, new Set([p.root]));
        const viaGit = isInSessionScope(found, new Set([git]));
        if (viaScan !== viaGit) diverged.push(`${label}/${sub} file under ${fileDir}: in scope via scan root ${viaScan}, via git root ${viaGit} (findRepoRoot ${found})`);
      }
    }
  }
  const extras = [["native", fx.parent], ["forward-slash", H.fwd(fx.parent)]];
  if (fx.jparent) extras.push(["junction", fx.jparent], ["linked entry", fx.subParent]);
  for (const [label, extra] of extras) {
    C.withScanEnv(extra, () => {
      const trusted = new Set();
      addAdditionalRepoRoots(trusted, resolveRepoRoot, { trustFs: true });
      const narrowed = new Set();
      addAdditionalRepoRoots(narrowed, resolveRepoRoot, { trustFs: false });
      const base = sorted(baseRoots(extra));
      if (JSON.stringify(sorted(trusted)) !== JSON.stringify(base)) diverged.push(`${label}: trustFs:true roots ${JSON.stringify(sorted(trusted))} vs base ${JSON.stringify(base)}`);
      if (JSON.stringify(sorted(narrowed)) !== JSON.stringify(base)) diverged.push(`${label}: trustFs:false roots ${JSON.stringify(sorted(narrowed))} vs base ${JSON.stringify(base)}`);
    });
  }
  assert.deepEqual(diverged, []);
  if (!fx.jparent) t.skip(`junction rows not run: ${FX_LINK_ERR}`);
}
caseEnd();

const edit = (file, env) => H.runHook("Edit", { file_path: H.fwd(file), old_string: "fixture", new_string: "x" }, {
  cwd: C.SCRATCH, env: H.hookEnv(C.BASE, env),
});

caseBegin("edit-of-scanned-main-checkout-through-a-junction-is-blocked-body", "hooks/enforce-worktree.js");
// (b) a scanned main checkout reached through a junction stays blocked, whichever spelling names
// the ADDITIONAL_REPOS entry or the Edit target. Control: without the entry it is out of scope.
function junctionMainCheckoutBlocked(t) {
  const fx = fixture();
  if (!fx.jparent) return t.skip(`cannot create a directory link here: ${FX_LINK_ERR}`);
  const wrong = [];
  for (const extra of [fx.parent, fx.jparent]) {
    for (const top of [fx.parent, fx.jparent]) {
      const r = edit(path.join(top, "zmain", "README.md"), { ENFORCE_WORKTREE_ADDITIONAL_REPOS: extra });
      if (r.verdict !== "block" || !/main worktree/.test(r.reason)) wrong.push(`extra=${extra} target under ${top}: ${r.verdict} ${r.reason.split("\n")[0]}`);
    }
  }
  const control = edit(path.join(fx.jparent, "zmain", "README.md"), {});
  if (control.verdict !== "allow") wrong.push(`control (no ADDITIONAL_REPOS): ${control.verdict}`);
  // A directory link as the entry's subdirectory: the verdict must match the base scan's scope.
  const { findRepoRoot, normalizeForCompare } = detection();
  const file = path.join(fx.jmain, "README.md");
  const baseInScope = baseRoots(fx.subParent).has(normalizeForCompare(findRepoRoot(file)));
  const viaLink = edit(file, { ENFORCE_WORKTREE_ADDITIONAL_REPOS: fx.subParent });
  if (viaLink.verdict !== (baseInScope ? "block" : "allow")) wrong.push(`linked entry: ${viaLink.verdict}, base scope ${baseInScope}`);
  assert.deepEqual(wrong, []);
}
caseEnd();

caseBegin("scanned-linked-worktree-is-in-session-scope-body", "hooks/enforce-worktree.js");
// (c) a scanned linked worktree is in session scope: with its branch protected, Edit blocks on the
// protected-branch rule; without the entry it is out of scope and allowed.
function scannedLinkedWorktreeInScope() {
  const fx = fixture();
  const wrong = [];
  const extras = fx.jparent ? [fx.parent, fx.jparent] : [fx.parent];
  for (const extra of extras) {
    for (const top of extras) {
      const env = { ENFORCE_WORKTREE_ADDITIONAL_REPOS: extra, DEFAULT_BRANCHES: "main,feature/parity" };
      const r = edit(path.join(top, "zwt", "README.md"), env);
      if (r.verdict !== "block" || !/protected branch 'feature\/parity'/.test(r.reason)) wrong.push(`extra=${extra} target under ${top}: ${r.verdict} ${r.reason.split("\n")[0]}`);
    }
  }
  const control = edit(path.join(fx.parent, "zwt", "README.md"), { DEFAULT_BRANCHES: "main,feature/parity" });
  if (control.verdict !== "allow") wrong.push(`control (no ADDITIONAL_REPOS): ${control.verdict}`);
  const feature = edit(path.join(fx.parent, "zwt", "README.md"), { ENFORCE_WORKTREE_ADDITIONAL_REPOS: fx.parent });
  if (feature.verdict !== "allow") wrong.push(`unprotected feature branch in scope: ${feature.verdict}`);
  assert.deepEqual(wrong, []);
}
caseEnd();

module.exports = { scanRootEqualsGitRoot, junctionMainCheckoutBlocked, scannedLinkedWorktreeInScope };
