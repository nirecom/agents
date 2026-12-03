"use strict";
// worktree-gitlink-unstage check (#3166): removes from the index being committed the gitlinks of
// in-repo worktrees (selection: hooks/lib/repo-ignore/gitlink-select.js). It runs in the hook's own
// git environment, so a -a / -i / only-mode commit changes its temporary index; the real index then
// keeps the gitlink, and the message names the `git rm --cached` that removes it there.

const fs = require("fs");
const path = require("path");
const { out } = require("../output");
const support = require("../lib/support");
const { toWindowsPath } = require("../../lib/branch-diff");
const { selectLeftoverGitlinks, readSubmodulePaths } = require("../../lib/repo-ignore/gitlink-select");

const PASS = { verdict: "pass", messages: [] };

const zInput = (paths) => paths.map((p) => `${p}\0`).join("");
const shellWord = (p) => (/^[\w./-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);
const rmCommand = (paths) => `git rm --cached -q -- ${paths.map(shellWord).join(" ")}`;

function canonical(p) {
  let v = path.resolve(p);
  try {
    v = fs.realpathSync(v);
  } catch { /* missing: compare the lexical form */ }
  return process.platform === "win32" ? v.toLowerCase() : v;
}

// -> the targets the real index still holds when the hook's index is another one.
function leftInRealIndex(context, targets) {
  const top = toWindowsPath(context.repoTop);
  const idx = context.env && context.env.GIT_INDEX_FILE;
  if (!idx) return [];
  const gd = support.git(context.repoTop, ["rev-parse", "--absolute-git-dir"], { env: context.env });
  if (!gd.ok) return targets;
  const real = path.join(toWindowsPath(gd.stdout.trim()), "index");
  if (canonical(path.resolve(top, toWindowsPath(idx))) === canonical(real)) return [];
  const env = Object.assign({}, context.env, { GIT_INDEX_FILE: real, GIT_LITERAL_PATHSPECS: "1" });
  const ls = support.git(context.repoTop, ["ls-files", "-s", "-z", "--", ...targets], { env });
  if (!ls.ok) return targets;
  const held = new Set(ls.stdout.split("\0").filter(Boolean).map((rec) => rec.slice(rec.indexOf("\t") + 1)));
  return targets.filter((p) => held.has(p));
}

async function run({ context, snapshot }) {
  const rows = snapshot.rows();
  const entries = rows.filter((r) => r.status !== "D").map((r) => ({ path: r.path, mode: r.newMode }));
  const added = new Set(rows.filter((r) => r.oldMode === "000000").map((r) => r.path));
  const inHead = (p) => !added.has(p);
  const candidates = selectLeftoverGitlinks(entries, { inHead });
  if (candidates.length === 0) return PASS;
  const subs = readSubmodulePaths((args, input) => support.git(context.repoTop, args, { env: context.env, input }));
  if (!subs.ok) {
    return { verdict: "pass", messages: [out(`pre-commit: kept worktree gitlink(s) under .claude/worktrees/ because .gitmodules could not be read (${subs.reason}): ${candidates.join(", ")}`)] };
  }
  const targets = selectLeftoverGitlinks(entries, { inHead, submodulePaths: subs.paths });
  if (targets.length === 0) return PASS;
  const targetSet = new Set(targets);
  const others = rows.filter((r) => !targetSet.has(r.path)).length;
  const rm = support.git(context.repoTop, ["update-index", "--force-remove", "-z", "--stdin"], { env: context.env, input: zInput(targets) });
  if (!rm.ok) throw new Error(`git update-index --force-remove failed (rc=${rm.status}): ${String(rm.stderr).trim()}`);
  const left = leftInRealIndex(context, targets);
  const leftLine = left.length === 0 ? [] : [out(`pre-commit: the real index still holds ${left.join(", ")}; remove it there with: ${rmCommand(left)}`)];
  if (others > 0) {
    return { verdict: "pass", messages: [out(`pre-commit: auto-unstaged worktree gitlink(s) under .claude/worktrees/: ${targets.join(", ")}`), ...leftLine], indexChanged: true };
  }
  return {
    verdict: "block",
    messages: [
      out(`pre-commit: blocked: the commit held only worktree gitlink(s) under .claude/worktrees/, now unstaged: ${targets.join(", ")}`),
      ...leftLine,
      out("pre-commit: to commit the gitlink(s) anyway: git commit --no-verify"),
    ],
    indexChanged: true,
  };
}

module.exports = { run };
