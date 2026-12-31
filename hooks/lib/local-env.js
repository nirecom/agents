#!/usr/bin/env node
// Project-local config overlay: the 2-layer resolver behind the global .env and
// a reviewed project's own .env.local.
// Trust model: every key a project sets in .env.local applies, except the ones
// the blocklist below refuses. That list names the settings whose per-repo
// divergence breaks the agents repo's own contract — either a 1-PC-1-policy
// value, or one whose consumer reads the global .env directly and would leave a
// local override half-applied. Per-key rationale: issue #2223.
// Pure module: no filesystem reads beyond the .git probe, no process.env reads
// beyond CLAUDE_PROJECT_DIR (path resolution only).

const fs = require("fs");
const path = require("path");

const LOCAL_ENV_BASENAME = ".env.local";

// ENFORCE_WORKTREE, ENFORCE_WORKTREE_EXCLUDE, ENFORCE_WORKTREE_ADDITIONAL_REPOS
// and DEFAULT_BRANCHES are here for the half-applied reason: hooks/pre-commit
// reads them through loadEnv of load-env.js, with no .env.local layer, so a local
// override would silence the Node guard while the pre-commit one still fires.
// CODE_FILE_EXTENSIONS and CLAUDE_CODE_AUTO_COMPACT_WINDOW never reach a local
// value at all — their readers bypass process.env. Per-repo ENFORCE_WORKTREE
// belongs in the global .env's ENFORCE_WORKTREE_EXCLUDE instead.
const ENV_ENTRY_BLOCKLIST_EXACT = new Set([
  // PLAN_SYNC_REMOTE_URL names the one remote every plan is pushed to; a project
  // pointing it elsewhere would publish plans to a repo the user never chose.
  "PLAN_SYNC_REMOTE_URL",
  // WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR are one class — load-env.js names
  // them together as ISOLATION_ENV_KEYS — and a local value for either relocates
  // the workflow-state root holding gate state and off-clearance tokens.
  // AGENTS_STATE_DIR is their sibling: the state/log root retention deletes under.
  // AGENTS_MAIN_ROOT names the very directory this layer resolves the global
  // .env from, so a local value would redirect the layer that reads it.
  "WORKFLOW_STATE_DIR",
  "WORKFLOW_PLANS_DIR",
  "AGENTS_STATE_DIR",
  "AGENTS_MAIN_ROOT",
  "WORKTREE_BASE_DIR",
  "ENFORCE_WORKTREE",
  "ENFORCE_WORKTREE_EXCLUDE",
  "ENFORCE_WORKTREE_ADDITIONAL_REPOS",
  "SWEEP_AGE_DAYS",
  "CODE_LANG_EXCLUDE",
  "CODE_FILE_EXTENSIONS",
  "VERBOSE_PROMPT_MODELS",
  "ISSUE_VERDICT_WEB_SEARCH",
  "MCP_FS_DEBUG",
  "MERGE_BASE_MAX_DIFF_LINES",
  "MERGE_BASE_MAX_DIFF_FILES",
  "CLAUDE_CODE_AUTO_COMPACT_WINDOW",
  "DEFAULT_BRANCHES",
  "AUTO_APPROVE_TOOLS",
  // JEV sends plan artifacts to an external US-hosted service and TYPESAFE_API_KEY
  // picks who is billed: both are one-per-machine policy, never a repo's choice.
  "JEV",
  "TYPESAFE_API_KEY",
  // Node reads these itself: they switch off TLS verification, add a trusted CA,
  // route fetch through an env proxy, or preload code — in the hook making the
  // credentialed Jev call and in every child it spawns. Exact entries, not a
  // NODE_ prefix: NODE_ENV stays a project's own choice.
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_ENV_PROXY",
  // The plan-stage CONFIRM keys are read from the global .env only (#2729): a project
  // value would let a repo waive the user's plan approval. Exact entries, not a CONFIRM_
  // prefix: CONFIRM_TESTS / CODE / DOCS / WORKTREE keep their local override.
  "CONFIRM_INTENT",
  "CONFIRM_OUTLINE",
  "CONFIRM_DETAIL",
  // The commit-push worker reads it from the checkout .env only, never process.env.
  "COMMIT_TIMEOUT_SECS",
  // One session max per host: its reservations file is shared by every repo, so a repo may not raise it.
  "MAX_SESSIONS_PER_HOST",
  // The session launcher reads these from the global .env only (#3380): a repo may not pick the model, the effort or
  // the gateway of a session the user starts.
  "PM_SESSION_MODEL",
  "PM_SESSION_EFFORT",
  "WORKFLOW_SESSION_MODEL",
  "WORKFLOW_SESSION_EFFORT",
  "LOCAL_LLM_SETTINGS_FILE",
]);

// SESSION_ also covers the harness-supplied SESSION_ID; PROPAGATE_ covers the
// PROPAGATE_LABELS_PAT credential; CODEX_ covers CODEX_NFR_MAX_*, the caps on
// the very PROJECT_NFR text the project itself supplies; COMMENT_BLOCK_ reaches
// only a pre-commit reader that deliberately bypasses process.env; JEV_ covers
// the Jev test overrides and future Jev tuning knobs (defence in depth).
const ENV_ENTRY_BLOCKLIST_PREFIX = ["SESSION_", "PROPAGATE_", "CODEX_", "COMMENT_BLOCK_", "JEV_"];

// isBlocklisted answers the deny list. Case-folded to upper-case: Windows
// environment variables are case-insensitive (process.env.enforce_worktree and
// process.env.ENFORCE_WORKTREE name the same slot there), so a lower-case key
// in .env.local must not slip past a same-cased check.
function isBlocklisted(key) {
  if (typeof key !== "string" || key.length === 0) return true;
  const upper = key.toUpperCase();
  if (ENV_ENTRY_BLOCKLIST_EXACT.has(upper)) return true;
  return ENV_ENTRY_BLOCKLIST_PREFIX.some((p) => upper.startsWith(p));
}

// hasGitEntry answers whether `dir` carries a .git entry. A linked worktree's
// .git is a file (`gitdir: <path>`), so presence — not kind — is the test.
function hasGitEntry(dir) {
  try {
    return fs.existsSync(path.join(dir, ".git"));
  } catch {
    return false;
  }
}

// resolveProjectRoot: explicit argument > CLAUDE_PROJECT_DIR > upward .git
// search from startDir > null. Never spawns git.
function resolveProjectRoot(explicitRoot, startDir) {
  if (explicitRoot) return path.resolve(String(explicitRoot));
  if (process.env.CLAUDE_PROJECT_DIR) return path.resolve(process.env.CLAUDE_PROJECT_DIR);

  let dir;
  try {
    dir = path.resolve(startDir || process.cwd());
  } catch {
    return null;
  }
  for (;;) {
    if (hasGitEntry(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function localEnvPathFor(root) {
  if (!root) return null;
  return path.join(String(root), LOCAL_ENV_BASENAME);
}

// overlay merges localMap onto globalMap for every non-blocklisted key.
// Pure: neither input is mutated. Returns {map, applied, ignored}, where
// `ignored` names the keys the blocklist refused.
function overlay(globalMap, localMap) {
  const result = Object.assign({}, globalMap || {});
  const applied = [];
  const ignored = [];

  for (const key of Object.keys(localMap || {})) {
    if (isBlocklisted(key)) {
      ignored.push(key);
      continue;
    }
    result[key] = localMap[key];
    applied.push(key);
  }
  return { map: result, applied, ignored };
}

module.exports = {
  LOCAL_ENV_BASENAME,
  ENV_ENTRY_BLOCKLIST_EXACT,
  ENV_ENTRY_BLOCKLIST_PREFIX,
  isBlocklisted,
  resolveProjectRoot,
  localEnvPathFor,
  overlay,
};
