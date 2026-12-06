"use strict";
// hooks/lib/claude-config-dir.js — the one owner of the Claude config dir (#3203): a non-empty
// CLAUDE_CONFIG_DIR (a Git Bash drive-letter path is folded by toWindowsPath), else ~/.claude.
// Every reader of projects/ or sessions/ takes its root from here, so two readers can never
// disagree on it.

const os = require("os");
const path = require("path");
const { toWindowsPath } = require("./branch-diff");

// claudeConfigDir() -> the Claude config dir, read from the environment on every call.
function claudeConfigDir() {
  const cfg = process.env.CLAUDE_CONFIG_DIR;
  return typeof cfg === "string" && cfg !== "" ? toWindowsPath(cfg) : path.join(os.homedir(), ".claude");
}

module.exports = { claudeConfigDir };
