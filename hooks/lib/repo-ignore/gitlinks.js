"use strict";
// Leftover gitlink cleanup (#3166): removes from the main worktree's index only the stage-0 mode-160000
// entries under .claude/worktrees/ that HEAD does not hold, that the index's .gitmodules does not
// name and that the ignore rules already cover. Worktree files are never touched; a lock, a zero
// slice, an unreadable .gitmodules or any git failure removes nothing.

const fs = require("fs");
const path = require("path");
const childProcess = require("child_process");

const { acceptMainWorktree, withoutGitRepoEnv } = require("../main-worktree");
const { WORKTREE_BASE_PREFIX: PREFIX, selectLeftoverGitlinks, readSubmodulePaths } = require("./gitlink-select");

const GIT_CAP_MS = 5000;

// -> { status, stdout } where status is the exit code, or null when git could not run in time.
// check-ignore rejects the literal magic, and takes its stdin paths without glob expansion anyway.
function git(main, args, deadline, input) {
  const timeout = deadline.sliceMs(GIT_CAP_MS);
  if (timeout === 0) return { status: null, stdout: "" };
  const env = args[0] === "check-ignore" ? { drop: ["GIT_LITERAL_PATHSPECS"] } : { set: { GIT_LITERAL_PATHSPECS: "1" } };
  const r = withoutGitRepoEnv(() => childProcess.spawnSync("git", ["-C", main, ...args], {
    encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024, input,
  }), env);
  if (r.error || typeof r.status !== "number") return { status: null, stdout: "" };
  return { status: r.status, stdout: String(r.stdout || "") };
}

const splitZ = (s) => s.split("\0").filter((x) => x !== "");
const zInput = (paths) => paths.map((p) => `${p}\0`).join("");

function indexGitlinks(main, deadline) {
  const r = git(main, ["ls-files", "-s", "-z", "--", PREFIX], deadline);
  if (r.status !== 0) return null;
  const out = new Set();
  for (const rec of splitZ(r.stdout)) {
    const tab = rec.indexOf("\t");
    const p = tab === -1 ? "" : rec.slice(tab + 1);
    const meta = tab === -1 ? [] : rec.slice(0, tab).split(" ");
    if (meta[0] === "160000" && meta[2] === "0" && p.startsWith(PREFIX) && p.length > PREFIX.length) out.add(p);
  }
  return out;
}

function headPaths(main, deadline) {
  const head = git(main, ["rev-parse", "--verify", "-q", "HEAD"], deadline);
  if (head.status === 1) return new Set();
  if (head.status !== 0) return null;
  const tree = git(main, ["ls-tree", "-r", "-z", "--full-tree", "HEAD", "--", PREFIX], deadline);
  if (tree.status !== 0) return null;
  return new Set(splitZ(tree.stdout).map((rec) => rec.slice(rec.indexOf("\t") + 1)));
}

function ignoredOf(main, paths, deadline, noIndex) {
  const args = ["check-ignore", ...(noIndex ? ["--no-index"] : []), "-z", "--stdin"];
  const r = git(main, args, deadline, zInput(paths));
  if (r.status === 1) return new Set();
  if (r.status !== 0) return null;
  return new Set(splitZ(r.stdout));
}

// -> { removed, verified, reason, locked, committed, notIgnored }
function cleanupGitlinks(main, { deadline } = {}) {
  const res = { removed: 0, verified: true, reason: null, locked: false, committed: 0, notIgnored: 0 };
  const stop = (reason, extra) => Object.assign(res, { reason }, extra);
  if (!deadline || typeof main !== "string" || acceptMainWorktree(path.join(main, ".git")) === null) return stop("no main worktree");
  const lock = path.join(main, ".git", "index.lock");
  if (fs.existsSync(lock)) return stop("index locked", { locked: true });
  const links = indexGitlinks(main, deadline);
  if (links === null) return stop("ls-files did not finish");
  if (links.size === 0) return stop("no gitlink under the base");
  const head = headPaths(main, deadline);
  if (head === null) return stop("HEAD tree did not read");
  const entries = [...links].map((p) => ({ path: p, mode: "160000" }));
  const unheld = selectLeftoverGitlinks(entries, { inHead: head });
  res.committed = links.size - unheld.length;
  if (unheld.length === 0) return stop("every gitlink is committed");
  const subs = readSubmodulePaths((args, input) => {
    const r = git(main, args, deadline, input);
    return { ok: r.status === 0, status: r.status, stdout: r.stdout };
  });
  if (!subs.ok) return stop("gitmodules unreadable");
  const candidates = selectLeftoverGitlinks(entries, { inHead: head, submodulePaths: subs.paths });
  if (candidates.length === 0) return stop("every gitlink is a submodule");
  const ignored = ignoredOf(main, candidates, deadline, true);
  if (ignored === null) return stop("check-ignore did not finish");
  const targets = candidates.filter((p) => ignored.has(p));
  res.notIgnored = candidates.length - targets.length;
  if (targets.length === 0) return stop("no gitlink is ignored");
  if (fs.existsSync(lock)) return stop("index locked", { locked: true });
  const rm = git(main, ["update-index", "--force-remove", "-z", "--stdin"], deadline, zInput(targets));
  if (rm.status !== 0) return stop("update-index did not finish");
  const after = indexGitlinks(main, deadline);
  const plain = after === null ? null : ignoredOf(main, targets, deadline, false);
  if (after === null || plain === null) return stop("re-check did not finish", { removed: targets.length, verified: false });
  const left = targets.filter((p) => after.has(p)).length;
  const unignored = targets.filter((p) => !plain.has(p)).length;
  const issues = [left ? `${left} entry(s) still in the index` : "", unignored ? `${unignored} path(s) not ignored by plain check-ignore` : ""].filter(Boolean);
  return stop(issues.length === 0 ? null : issues.join("; "), { removed: targets.length - left, verified: issues.length === 0 });
}

module.exports = { cleanupGitlinks };
