"use strict";
// The edit-time input of the move-source pool (#3207): the working tree against HEAD. The checker
// CLIs take it through `--source-pool worktree` and judge the other new same-language test files
// first, so what they already took from the pool is subtracted before the file being written.

const fs = require("fs");
const path = require("path");
const R = require("../registry");
const G = require("../git-blobs");
const { toWindowsPath } = require("../../branch-diff");
const { readMergeState, MERGE_STATE } = require("../../merge-state");
const { createPool } = require("./pool");

const EXCLUDED = /^tests\/(_archive|lib)\//;
const TIMEOUT_MS = 60000;
const MAX_BUFFER = 1024 * 1024 * 1024;

function git(root, env, args) {
  const cp = require("node:child_process");
  const r = cp.spawnSync("git", args, { cwd: toWindowsPath(String(root)), env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true });
  if (r.error) throw new Error(`git ${args[0]}: ${r.error.code || r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args[0]} rc=${r.status}: ${String(r.stderr || "").trim()}`);
  return r.stdout.toString("utf8");
}

// worktreeRows(root, env) -> { rows: [{ path, status }], added: [rel] }: the working tree's rows
// against HEAD under tests/, and the new paths (A rows and untracked files). A git failure throws.
function worktreeRows(root, env) {
  const parts = git(root, env, ["diff", "HEAD", "--raw", "-z", "--no-renames", "--", "tests/"]).split("\0");
  const rows = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!parts[i].startsWith(":")) break;
    rows.push({ path: parts[i + 1].replace(/\\/g, "/"), status: parts[i].slice(1).split(" ")[4].charAt(0) });
  }
  const untracked = git(root, env, ["ls-files", "--others", "--exclude-standard", "-z", "--", "tests/"]).split("\0").filter(Boolean);
  const added = [...rows.filter((r) => r.status === "A").map((r) => r.path), ...untracked.map((p) => p.replace(/\\/g, "/"))]
    .filter((p) => !EXCLUDED.test(p));
  return { rows, added: [...new Set(added)] };
}

const langOf = (rel) => {
  try {
    const m = R.match(rel);
    return m ? m.id : null;
  } catch {
    return null;
  }
};

// worktreePool(root, env, rel) -> { pool, others: [abs path, rel] }: the pool over the working tree,
// and the other new test files of rel's language in path order. Empty while merging; a git failure
// gives an empty pool and one stderr line.
function worktreePool(root, env, rel) {
  const empty = { pool: createPool({ root, rows: [], merging: true }), others: [] };
  const merge = readMergeState(toWindowsPath(String(root)));
  if (merge.state === MERGE_STATE.MERGING) return empty;
  let w;
  try {
    if (merge.state !== MERGE_STATE.NOT_MERGING) throw new Error(`merge state ${merge.state}`);
    w = worktreeRows(root, env);
  } catch (e) {
    process.stderr.write(`move-source-pool: working tree not read — no move source (${e.message})\n`);
    return empty;
  }
  let heads = null;
  const headOf = (p) => {
    if (!heads) heads = G.blobs(root, env, w.rows.filter((r) => r.status !== "A").map((r) => `HEAD:${r.path}`));
    return heads.get(`HEAD:${p}`) || null;
  };
  const afterOf = (p) => fs.readFileSync(path.join(toWindowsPath(String(root)), ...p.split("/")));
  const lang = langOf(rel);
  const others = w.added.filter((p) => p !== rel && lang !== null && langOf(p) === lang).sort()
    .map((p) => ({ rel: p, abs: path.join(toWindowsPath(String(root)), ...p.split("/")) }))
    .filter((o) => fs.existsSync(o.abs));
  return { pool: createPool({ root, rows: w.rows, headOf, afterOf, merging: false }), others };
}

// judgeWithWorktreePool({ env, locate() -> { root, rel }, judge(other, pool, rel), violated(result) })
// — the edit-time order: the file being written alone (judge(null, null)); on a violation, locate()
// and every other new same-language file in path order against one pool (results dropped), then
// the file again with its pool-relative rel.
function judgeWithWorktreePool({ env, locate, judge, violated }) {
  const first = judge(null, null);
  if (!violated(first)) return first;
  const { root, rel } = locate();
  const { pool, others } = worktreePool(root, env, rel);
  for (const o of others) judge(o, pool);
  return judge(null, pool, rel);
}

module.exports = { worktreeRows, worktreePool, judgeWithWorktreePool };
