"use strict";
// The forge kind of a checkout's origin (#2942): owner lookup and the overlap check walk sub-issue parents except
// on gitlab, which decides from direct holders alone, before any gh call (#3205).
//   forgeKindOf({origin?, cwd?}) -> "github" | "gitlab" | "unknown"
//   walksSubIssueParents(kind) -> false only for "gitlab"; the one place both owner and the overlap check ask.
// origin is a remote URL; without it the cwd's `git remote get-url origin` is read (a local git call).

const { spawnSync } = require("child_process");
const { buildGitSpawn } = require("../workflow/lib/workflow-init/spawn-env");
const { resolveForgeTarget } = require("../../hooks/lib/parse-remote-url");

const ORIGIN_TIMEOUT_MS = 1000;

function originOf(cwd) {
  const [cmd, args, opts] = buildGitSpawn(["remote", "get-url", "origin"]);
  const r = spawnSync(cmd, args, Object.assign({}, opts, { cwd: cwd || process.cwd(), timeout: ORIGIN_TIMEOUT_MS }));
  return r.status === 0 && r.stdout ? String(r.stdout).split(/\r?\n/)[0].trim() : null;
}

function forgeKindOf(opts) {
  const o = opts || {};
  const url = typeof o.origin === "string" ? o.origin : originOf(o.cwd);
  if (!url) return "unknown";
  try {
    const t = resolveForgeTarget(url, {});
    return t && (t.type === "github" || t.type === "gitlab") ? t.type : "unknown";
  } catch (_) {
    return "unknown";
  }
}

const walksSubIssueParents = (kind) => kind !== "gitlab";

module.exports = { forgeKindOf, originOf, walksSubIssueParents, ORIGIN_TIMEOUT_MS };
