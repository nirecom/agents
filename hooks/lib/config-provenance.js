"use strict";
// #2361: a variable that fell back to its default while the config .env is missing inside a
// linked worktree usually means "this checkout was never configured", not "the default was
// wanted". provenanceWarning names the variable on stderr (never a path or a value).
// The .env check runs first and needs no git; the worktree judgment runs git at most once
// per process and is cached.
// lang-check: ignore -- the Japanese warning text is user-facing output fixed by #2361 and pinned by tests.

const fs = require("fs");
const path = require("path");

let cachedMissingInLinked = null;

function envFileMissingInLinkedWorktree() {
  if (cachedMissingInLinked !== null) return cachedMissingInLinked;
  let missing = false;
  try {
    const envPath = require("./load-env").defaultEnvFilePath();
    let exists = false;
    try { exists = Boolean(envPath) && fs.statSync(envPath).isFile(); } catch (_e) { exists = false; }
    if (envPath && !exists) {
      const { isMainWorktree } = require("../workflow-state/resolve-worktree-path");
      missing = isMainWorktree(path.dirname(envPath)) === false;
    }
  } catch (_e) {
    missing = false;
  }
  cachedMissingInLinked = missing;
  return missing;
}

// provenanceWarning(name, source) -> true when a warning line was written.
function provenanceWarning(name, source) {
  if (source !== "default") return false;
  // Only a well-formed variable name is echoed: anything else was never a config variable.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name))) return false;
  if (!envFileMissingInLinkedWorktree()) return false;
  try {
    process.stderr.write("[get-config-var] WARNING: config の場所は linked worktree で .env が不在です; " +
      name + " は default 値で解決されました\n");
  } catch (_e) {
    return false;
  }
  return true;
}

module.exports = { provenanceWarning };
