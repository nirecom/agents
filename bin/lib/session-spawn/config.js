"use strict";
// The values one launch uses (#3380), read once from the global .env of the main worktree: never from the caller's
// environment or a project's .env.local. Only a missing line gives the default; a wrong, empty or unreadable value is
// refused with its key named, so a typo never starts a session on another model.

const fs = require("fs");
const path = require("path");
const { mainWorktreeOfByFs, mainWorktreeOf } = require("../../../hooks/lib/main-worktree");
const { readDefaultEnvReport } = require("../../../hooks/lib/load-env");
const { claudeConfigDir } = require("../../../hooks/lib/claude-config-dir");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { refuse } = require("./refusal");

const CHECKOUT = path.resolve(__dirname, "..", "..", "..");
const PREFIX = Object.freeze({ workflow: "WORKFLOW_SESSION", pm: "PM_SESSION" });
const MODELS = Object.freeze(["opus", "sonnet", "haiku"]);
const EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
const DEFAULT_MODEL = "opus";
const DEFAULT_EFFORT = "medium";
const LOCAL_LLM_KEY = "LOCAL_LLM_SETTINGS_FILE";

// mainRootOf(dir, timeoutMs) -> the main worktree of dir, or null.
const mainRootOf = (dir, timeoutMs) => mainWorktreeOfByFs(dir) || mainWorktreeOf(dir, timeoutMs ? { timeoutMs } : {});

// pinMainRoot() -> the main worktree this checkout belongs to, also set as AGENTS_MAIN_ROOT of this process, so that
// the .env, the census and the started session all follow one root. null when it cannot be found.
function pinMainRoot() {
  const root = mainRootOf(CHECKOUT);
  if (root) process.env.AGENTS_MAIN_ROOT = root;
  return root;
}

function choiceOf(report, key, allowed, fallback) {
  const { map, errors, unreadable, file } = report;
  if (unreadable) return refuse("env-unreadable", { key, file });
  if (errors.some((e) => e.key === key)) return refuse("env-value", { key, file, problem: "is written in a form that cannot be read (KEY=value on one line, quotes closed)" });
  if (!Object.prototype.hasOwnProperty.call(map, key)) return { value: fallback };
  return allowed.includes(map[key]) ? { value: map[key] } : refuse("env-value", { key, file, problem: `must be one of ${allowed.join(", ")}` });
}

function localLlmFileOf(report) {
  const { map, errors, unreadable, file } = report;
  const bad = (problem) => refuse("env-value", { key: LOCAL_LLM_KEY, file, problem });
  if (unreadable) return refuse("env-unreadable", { key: LOCAL_LLM_KEY, file });
  if (errors.some((e) => e.key === LOCAL_LLM_KEY)) return bad("is written in a form that cannot be read (KEY=value on one line, quotes closed)");
  if (!map[LOCAL_LLM_KEY]) return bad("is not set, and --local-llm needs it");
  const target = toWindowsPath(map[LOCAL_LLM_KEY]);
  if (!path.isAbsolute(target)) return bad("must be an absolute path");
  try {
    const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { value: target };
  } catch { /* refused below */ }
  return bad("must name a readable settings file in JSON");
}

// readSpawnConfig(kind, localLlm) -> {ok: true, model, effort, localLlmFile} (localLlmFile null without --local-llm)
// or a refusal. Only the keys of kind are looked at.
function readSpawnConfig(kind, localLlm) {
  const report = readDefaultEnvReport();
  const model = choiceOf(report, `${PREFIX[kind]}_MODEL`, MODELS, DEFAULT_MODEL);
  if (model.ok === false) return model;
  const effort = choiceOf(report, `${PREFIX[kind]}_EFFORT`, EFFORTS, DEFAULT_EFFORT);
  if (effort.ok === false) return effort;
  const file = localLlm ? localLlmFileOf(report) : { value: null };
  if (file.ok === false) return file;
  return { ok: true, model: model.value, effort: effort.value, localLlmFile: file.value };
}

const isDir = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };

// resolveClaudeDir() -> {ok: true, claudeDir, claudeJson} or a refusal: the one Claude folder that the trust check, the
// session list, the background records and the started `claude` all use.
function resolveClaudeDir() {
  const claudeDir = claudeConfigDir();
  if (!process.env.CLAUDE_CONFIG_DIR) return { ok: true, claudeDir, claudeJson: path.join(path.dirname(claudeDir), ".claude.json") };
  return path.isAbsolute(claudeDir) && isDir(claudeDir) ? { ok: true, claudeDir, claudeJson: path.join(claudeDir, ".claude.json") } : refuse("claude-config-dir");
}

module.exports = { mainRootOf, pinMainRoot, readSpawnConfig, resolveClaudeDir };
