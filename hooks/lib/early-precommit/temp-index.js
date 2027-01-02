"use strict";
// Temporary directory of an early pre-commit run (#3085): a copy of the real index, so that staging
// every change never touches the real one, and the result file next to it.

const fs = require("fs");
const os = require("os");
const path = require("path");

const PREFIX = "early-precommit-";
const LEFTOVER_MS = 24 * 60 * 60 * 1000;

// sweepLeftovers() — removes directories of earlier runs that could not remove their own.
function sweepLeftovers() {
  const root = os.tmpdir();
  for (const name of fs.readdirSync(root)) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = path.join(root, name);
    try {
      if (Date.now() - fs.statSync(dir).mtimeMs > LEFTOVER_MS) fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      // Still held by a process: the next run tries again.
    }
  }
}

// The copy keeps the mtime: git re-reads a file changed in the same instant the index was written
// only when it can see that instant.
function copyIndex(realIndex, index) {
  let stat;
  try {
    stat = fs.statSync(realIndex);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  fs.copyFileSync(realIndex, index);
  fs.utimesSync(index, stat.atime, stat.mtime);
}

// openTempIndex(realIndex) -> { index, report, close() }; close() returns the path it could not remove, or null.
function openTempIndex(realIndex) {
  sweepLeftovers();
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), PREFIX));
  const close = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      return null;
    } catch (_) {
      return dir;
    }
  };
  const index = path.join(dir, "index");
  try {
    copyIndex(realIndex, index);
  } catch (e) {
    close();
    throw e;
  }
  return { index, report: path.join(dir, "result.json"), close };
}

module.exports = { openTempIndex };
