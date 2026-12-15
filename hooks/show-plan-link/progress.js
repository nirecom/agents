"use strict";
// hooks/show-plan-link/progress.js — <sid>-session-progress.md handling of show-plan-link.js (#2594).
// session-progress.md is not a plan to confirm: it is recorded and synced only — no turn marker,
// no plan link, nothing shown to the user or the model. The caller injects its own path, record
// and sync helpers so the hook keeps one definition of each.

const fs = require("fs");
const path = require("path");
const { isEditWriteTool, collectEditWritePaths } = require("../lib/write-tools");

// progressPaths(input, toAbsPath) -> deduplicated <sid>-session-progress.md files (direct children of
// the plans dir) the tool call wrote, as toAbsPath renders them.
function progressPaths(input, toAbsPath) {
  if (!isEditWriteTool(input.tool_name)) return [];
  const { getWorkflowPlansDir } = require("../lib/workflow-plans-dir");
  const { parsePlansEntry } = require("../lib/plans-artifact-registry");
  const { isSyncTarget } = require("../lib/plan-sync/allowlist");
  const plansDir = getWorkflowPlansDir();
  const seen = new Set();
  const out = [];
  for (const p of collectEditWritePaths(input.tool_input)) {
    const parsed = parsePlansEntry(path.basename(p));
    if (!parsed || parsed.kind !== "progress" || !isSyncTarget(plansDir, p)) continue;
    const key = toAbsPath(p);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

// syncProgressQuietly(absPaths, input, {sync, recordHost, now, budgetMs, results}) -> remaining budget.
// A failed record write sends nothing; every failure is swallowed (fail-open). results collects
// {filePath, absPath, result}.
function syncProgressQuietly(absPaths, input, { sync, recordHost, now = Date.now, budgetMs, results } = {}) {
  const deadline = now() + budgetMs;
  for (const absPath of absPaths) {
    try {
      if (!fs.lstatSync(absPath).isFile() || !recordHost(absPath, input || {}).ok) continue;
      const remaining = deadline - now();
      if (remaining <= 0) break;
      const result = sync(absPath, { budgetMs: remaining });
      if (Array.isArray(results)) results.push({ filePath: absPath, absPath, result });
    } catch (_) { /* fail-open */ }
  }
  return Math.max(0, deadline - now());
}

module.exports = { progressPaths, syncProgressQuietly };
