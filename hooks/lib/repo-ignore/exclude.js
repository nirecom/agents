"use strict";
// Repository exclude registration of the in-repo worktree base (#3166). preRegister writes the
// default base line (unless that base is redirected) and, when WORKTREE_BASE_DIR is inside the
// repo, the explicit base line, before a worktree is created; reconcile picks up worktrees made by
// hand from <common>/worktrees/*/gitdir. Only the default base and an explicit in-repo base count.

const fs = require("fs");
const path = require("path");

const { writeAtomic } = require("./managed-block");
const { mainWorktreeOf, mainWorktreeOfByFs } = require("../main-worktree");
const wb = require("../worktree-base");

// -> { status: "added"|"present"|"error", excludePath, detail }
function ensureExcludeLineDetailed(commonDir, line) {
  const excludePath = path.join(commonDir, "info", "exclude");
  try {
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    let target = excludePath;
    let existing = "";
    let mode;
    let st = null;
    try {
      st = fs.lstatSync(excludePath);
    } catch (e) {
      if (!e || e.code !== "ENOENT") throw e;
    }
    if (st !== null) {
      // A link is written through (a dangling one throws), so the rename never replaces the link.
      if (st.isSymbolicLink()) {
        target = fs.realpathSync(excludePath);
        st = fs.statSync(target);
      }
      if (!st.isFile()) return { status: "error", excludePath, detail: `not a regular file: ${target}` };
      mode = st.mode & 0o7777;
      existing = fs.readFileSync(target, "utf8");
    }
    if (existing.split(/\r?\n/).some((l) => l.trim() === line)) return { status: "present", excludePath, detail: null };
    const eol = existing.includes("\r\n") ? "\r\n" : "\n";
    const sep = existing.length > 0 && !existing.endsWith("\n") ? eol : "";
    writeAtomic(target, existing + sep + line + eol, mode);
    return { status: "added", excludePath, detail: null };
  } catch (e) {
    return { status: "error", excludePath, detail: (e && e.message) || String(e) };
  }
}

function ensureExcludeLine(commonDir, line) {
  return ensureExcludeLineDetailed(commonDir, line).status;
}

const DEFAULT_LINE = `${wb.IN_REPO_BASE_REL}/`;

function defaultLine(main) {
  return wb.inRepoRelative(path.join(main, ...wb.IN_REPO_BASE_REL.split("/")), main) === wb.IN_REPO_BASE_REL ? DEFAULT_LINE : null;
}

function explicitLine(main) {
  const explicit = wb.explicitWorktreeBase();
  const rel = explicit === null ? null : wb.inRepoRelative(explicit, main);
  return wb.inRepoBaseExcludePattern(rel);
}

// -> [{ line, status }]
function ensureLines(commonDir, lines) {
  return [...new Set(lines.filter(Boolean))].map((line) => ({ line, status: ensureExcludeLine(commonDir, line) }));
}

function preRegister(main, commonDir) {
  return ensureLines(commonDir, [defaultLine(main), explicitLine(main)]);
}

function linkedWorktreePaths(commonDir) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(commonDir, "worktrees"));
  } catch (_e) {
    return [];
  }
  const out = [];
  for (const name of names) {
    try {
      const gitdir = fs.readFileSync(path.join(commonDir, "worktrees", name, "gitdir"), "utf8").trim();
      const wt = gitdir === "" ? null : path.dirname(path.resolve(commonDir, gitdir));
      if (wt !== null && fs.existsSync(wt)) out.push(wt);
    } catch (_e) { /* not a worktree admin dir */ }
  }
  return out;
}

function reconcile(main, commonDir) {
  const lines = [];
  for (const wt of linkedWorktreePaths(commonDir)) {
    if (wb.isInRepoBase(wt, main)) lines.push(defaultLine(main));
    else if (wb.isUnderConfiguredInRepoBase(wt, main)) lines.push(explicitLine(main));
  }
  return ensureLines(commonDir, lines);
}

// The common dir whose info/exclude <root> uses: <root>/.git itself, or for a linked worktree
// root (`.git` file) the main worktree's `.git`. Throws when neither resolves.
function commonDirOf(root) {
  const gitPath = path.join(root, ".git");
  let gitStat;
  try {
    gitStat = fs.lstatSync(gitPath);
  } catch (e) {
    if (e.code === "ENOENT") throw new Error(`no .git directory at ${root}`, { cause: e });
    throw e;
  }
  if (gitStat.isDirectory()) return gitPath;
  const kind = gitStat.isSymbolicLink() ? "a symlink" : "a file";
  const main = gitStat.isFile() ? mainWorktreeOfByFs(root) || mainWorktreeOf(root) : null;
  if (main) return path.join(main, ".git");
  throw new Error(`unexpected: ${gitPath} is ${kind}, expected main repo root or a linked worktree root (its main worktree did not resolve)`);
}

// -> { main, results } (main null when <dir> resolves to no main worktree)
function ensureRepo(dir, { allowGit = false, gitTimeoutMs } = {}) {
  let main = mainWorktreeOfByFs(dir);
  if (main === null && allowGit) main = mainWorktreeOf(dir, gitTimeoutMs === undefined ? {} : { timeoutMs: gitTimeoutMs });
  if (main === null) return { main: null, results: [] };
  const commonDir = path.join(main, ".git");
  return { main, results: [...preRegister(main, commonDir), ...reconcile(main, commonDir)] };
}

module.exports = { ensureExcludeLine, ensureExcludeLineDetailed, preRegister, reconcile, ensureRepo, commonDirOf };
