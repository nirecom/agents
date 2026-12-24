#!/usr/bin/env node
// Core copy logic for .worktreeinclude file-transfer on worktree-start.
// Enumerates gitignored files in targetMainRoot, filters via .worktreeinclude,
// checks denylist in .worktree-copyignore, and copies matched files.

"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { buildMatcher } = require("./worktree-include-match");
const { IN_REPO_BASE_REL, resolveWorktreeBase, inRepoRelative } = require("./worktree-base");
const { foldsCase } = require("./path-real-fold");

const BACKUP_ROOT_REL = ".worktree-backup";
const LIST_MAX_BUFFER = 32 * 1024 * 1024;

// #1610: repo-relative roots never copied — the default in-repo base, plus the resolver base when
// it lies inside this repo — so live nested worktrees never leak into a new one.
function baseExcludeRoots(mainDir) {
  const roots = [IN_REPO_BASE_REL];
  const r = resolveWorktreeBase(mainDir);
  const rel = r.ok ? inRepoRelative(r.base, mainDir) : null;
  if (rel && !roots.includes(rel)) roots.push(rel);
  return roots;
}

// The one definition of what is never copied to avoid recursion (#637, #1610).
function recursionRoots(mainDir) {
  return [...new Set([BACKUP_ROOT_REL, ...baseExcludeRoots(mainDir)])];
}

function excludePathspecs(roots) {
  return ["--", ...roots.map((root) => `:(exclude,top,literal)${root}`)];
}

// Trailing `git ls-files` arguments that keep the recursion roots out of a listing.
function recursionExcludePathspecs(mainDir) {
  return excludePathspecs(recursionRoots(mainDir));
}

function underAnyRoot(rel, roots, fold = foldsCase()) {
  const key = (s) => (fold ? s.toLowerCase() : s);
  const r = key(rel);
  return roots.some((root) => r === key(root) || r.startsWith(key(root) + "/"));
}

function readPatternFile(filePath) {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    return content
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  } catch (e) {
    if (e.code === "ENOENT") return null; // file not found
    throw e;
  }
}

function copyInclude({ targetMainRoot, worktreePath, includeFile, listMaxBuffer = LIST_MAX_BUFFER }) {
  const result = { copied: [], skipped: [], denied: [], errors: [], recursionBlocked: 0 };

  const mainDir = targetMainRoot.replace(/\\/g, "/");
  const wtDir = worktreePath.replace(/\\/g, "/");

  // Validate mainDir exists
  if (!fs.existsSync(mainDir) || !fs.statSync(mainDir).isDirectory()) {
    result.errors.push(`targetMainRoot does not exist or is not a directory: ${mainDir}`);
    return result;
  }

  // Read .worktreeinclude
  const includeFilePath = includeFile
    ? includeFile.replace(/\\/g, "/")
    : path.join(mainDir, ".worktreeinclude");

  const includePatterns = readPatternFile(includeFilePath);
  if (includePatterns === null || includePatterns.length === 0) {
    // No include file or empty → nothing to copy
    return result;
  }

  // Read .worktree-copyignore (denylist) — absence is fine.
  // Negation patterns (!foo) are stripped: the denylist must never allow opt-out.
  const denyFilePath = path.join(mainDir, ".worktree-copyignore");
  const rawDenyPatterns = readPatternFile(denyFilePath) || [];
  const denyPatterns = rawDenyPatterns.filter((p) => {
    if (p.startsWith("!")) {
      process.stderr.write(`WARN: negation pattern '${p}' in .worktree-copyignore ignored — denylist entries are absolute\n`);
      return false;
    }
    return true;
  });

  // Enumerate gitignored files in main worktree (NUL-delimited for safety)
  const guardRoots = recursionRoots(mainDir);
  const lsResult = spawnSync(
    "git",
    ["-C", mainDir, "ls-files", "--others", "--ignored", "--exclude-standard", "-z", ...excludePathspecs(guardRoots)],
    { encoding: "buffer", windowsHide: true, maxBuffer: listMaxBuffer }
  );

  if (lsResult.error && lsResult.error.code === "ENOBUFS") {
    result.errors.push(`git ls-files output exceeded ${listMaxBuffer} bytes (ENOBUFS); nothing was copied`);
    return result;
  }
  if (lsResult.error || lsResult.status !== 0) {
    const msg = lsResult.error
      ? lsResult.error.message
      : (lsResult.stderr || Buffer.alloc(0)).toString().trim();
    result.errors.push(`git ls-files failed: ${msg}`);
    return result;
  }

  const gitignored = lsResult.stdout.toString("utf8").split("\0").filter(Boolean);

  // Build matchers
  const includeMatcher = buildMatcher(includePatterns);
  const denyMatcher = denyPatterns.length ? buildMatcher(denyPatterns) : null;

  // Consistency check: warn for include patterns that match no gitignored files
  for (const pattern of includePatterns) {
    if (pattern.startsWith("!")) continue; // negation patterns are not direct matches
    const testMatcher = buildMatcher([pattern]);
    const hasMatch = gitignored.some((f) => testMatcher.ignores(f));
    if (!hasMatch) {
      process.stderr.write(
        `WARN: .worktreeinclude pattern '${pattern}' matches no gitignored files — ` +
          `omit or add to .gitignore\n`
      );
    }
  }

  // Process each gitignored file
  for (const relPath of gitignored) {
    // git still lists a nested repository, or a root that differs only in letter case, despite
    // the exclude pathspecs; this guard stops those.
    if (underAnyRoot(relPath.replace(/\\/g, "/"), guardRoots)) {
      result.recursionBlocked += 1;
      continue;
    }

    if (!includeMatcher.ignores(relPath)) {
      result.skipped.push(relPath);
      continue;
    }

    if (denyMatcher && denyMatcher.ignores(relPath)) {
      result.denied.push(relPath);
      continue;
    }

    // Path traversal guard: resolved source must stay within mainDir
    const resolvedSrc = path.resolve(mainDir, relPath);
    const resolvedMain = path.resolve(mainDir);
    if (!resolvedSrc.startsWith(resolvedMain + path.sep) && resolvedSrc !== resolvedMain) {
      result.errors.push(`Path traversal rejected: ${relPath}`);
      continue;
    }

    // Symlink guard: never follow symlinks into or out of mainDir
    try {
      if (fs.lstatSync(resolvedSrc).isSymbolicLink()) {
        result.errors.push(`Symlink source rejected: ${relPath}`);
        continue;
      }
    } catch (e) {
      result.errors.push(`Failed to stat ${relPath}: ${e.message}`);
      continue;
    }

    // Explicit directory check: copyFileSync would throw EISDIR; surface a clear message instead
    try {
      if (fs.lstatSync(resolvedSrc).isDirectory()) {
        result.errors.push(`directory candidate not copied: ${relPath} — worktree-start copies files only; list its files individually in .worktreeinclude`);
        continue;
      }
    } catch (_e) {
      // lstat failed — let copyFileSync attempt proceed and report its own error
    }

    const resolvedDst = path.resolve(wtDir, relPath);
    // Destination bound check: must stay inside wtDir
    const resolvedWt = path.resolve(wtDir);
    if (!resolvedDst.startsWith(resolvedWt + path.sep) && resolvedDst !== resolvedWt) {
      result.errors.push(`Destination path traversal rejected: ${relPath}`);
      continue;
    }

    try {
      fs.mkdirSync(path.dirname(resolvedDst), { recursive: true });
      fs.copyFileSync(resolvedSrc, resolvedDst);
      result.copied.push(relPath);
    } catch (e) {
      result.errors.push(`Failed to copy ${relPath}: ${e.message}`);
    }
  }

  return result;
}

module.exports = { copyInclude, underAnyRoot, baseExcludeRoots, recursionRoots, recursionExcludePathspecs };
