#!/usr/bin/env node
// Path normalization for cwd values received from Claude Code hooks.
//
// On Windows, Claude Code (running through Git Bash / msys) sometimes passes
// Unix-style paths like `/<drive>/path/to/repo` in the hook stdin payload. Node.js
// child_process.execSync / spawnSync on Windows cannot use these paths as cwd
// — the call throws ENOENT. This helper converts a POSIX drive-letter prefix
// (single-letter root segment followed by the rest of the path) to the Windows
// drive-letter form (e.g. drive letter X with separator).
// on win32, leaves other shapes untouched, and is a no-op on non-Windows.

const path = require("path");

function normalizeCwd(p) {
  if (typeof p !== "string" || !p) return undefined;
  if (process.platform === "win32") {
    if (/^\/[a-zA-Z]\//.test(p)) {
      // /<drive>/path/to/repo -> <DRIVE>:\path\to\repo
      return p.charAt(1).toUpperCase() + ":" + p.slice(2).replace(/\//g, "\\");
    }
    if (/^[a-zA-Z]:\//.test(p)) {
      // C:/path/to/repo -> C:\path\to\repo (normalize forward-slash drive paths)
      return p.charAt(0).toUpperCase() + ":\\" + p.slice(3).replace(/\//g, "\\");
    }
  }
  return p;
}

// Extract the path argument from a `git -C <path> ...` command, if any.
// Returns the path string (not normalized) or null.
function extractDashCPath(command) {
  if (typeof command !== "string") return null;
  const m = command.match(/^git\s+-C\s+(\S+)/);
  return m ? m[1] : null;
}

/**
 * Resolve the user repo's cwd, in priority order: 0. `input.cwd` when it differs from
 * `CLAUDE_PROJECT_DIR` (linked-worktree signal, no -C), 1. `git -C <path>`, 2. `CLAUDE_PROJECT_DIR`,
 * 3. `input.cwd`, 4. `stateCwd`, 5. `process.cwd()`. Candidates pass through `normalizeCwd`.
 * Why the chain: PostToolUse stdin may lack `cwd` and `process.cwd()` is the hook's own start
 * directory; see history.md "F4: workflow-mark cwd resolution".
 */
function resolveRepoCwd({ command, input, stateCwd } = {}) {
  // Priority 0: linked-worktree signal — input.cwd differs from CLAUDE_PROJECT_DIR
  // and no explicit -C flag overrides it.
  const dashCPath = extractDashCPath(command || "");
  if (
    !dashCPath &&
    input && input.cwd &&
    process.env.CLAUDE_PROJECT_DIR
  ) {
    const inputNorm = normalizeCwd(input.cwd);
    const projectNorm = normalizeCwd(process.env.CLAUDE_PROJECT_DIR);
    if (inputNorm && projectNorm && inputNorm !== projectNorm) {
      return inputNorm;
    }
  }

  const candidates = [
    dashCPath,
    process.env.CLAUDE_PROJECT_DIR,
    input && input.cwd,
    stateCwd,
  ];
  for (const c of candidates) {
    const norm = normalizeCwd(c);
    if (norm) return norm;
  }
  return process.cwd();
}

// classifyPathNotation(p) -> { kind, path } — the one entry point for path notation (#1840).
// win32: /<drive>/... and X:/... are "normalized" (path = native X:\...); X:\..., UNC, relative,
// ~ and $ values are "native"; any other POSIX absolute path (an MSYS mount such as /tmp/x) and
// any non-string or empty value is "unnormalizable" (path undefined). Off win32: always native.
function classifyPathNotation(p) {
  if (typeof p !== "string" || !p) return { kind: "unnormalizable", path: undefined };
  if (process.platform !== "win32") return { kind: "native", path: p };
  const drive = p.match(/^\/([a-zA-Z])(\/.*)?$/);
  if (drive) {
    const rest = (drive[2] || "").slice(1).replace(/\//g, "\\");
    return { kind: "normalized", path: `${drive[1].toUpperCase()}:\\${rest}` };
  }
  if (/^[a-zA-Z]:\//.test(p)) {
    return { kind: "normalized", path: `${p.charAt(0).toUpperCase()}:\\${p.slice(3).replace(/\//g, "\\")}` };
  }
  if (p.startsWith("//") || p.startsWith("\\\\")) return { kind: "native", path: p };
  if (p.startsWith("/")) return { kind: "unnormalizable", path: undefined };
  return { kind: "native", path: p };
}

// toNativeOrNull(p) -> the native spelling of p, or null when p is unnormalizable.
function toNativeOrNull(p) {
  const r = classifyPathNotation(p);
  return r.kind === "unnormalizable" ? null : r.path;
}

// comparablePathSpelling(p) -> a resolved spelling for path equality, or null for a non-string or
// empty value. An unnormalizable spelling stays POSIX under a "mount:" tag: it can equal the same
// mount spelling only, never a native path (#1840).
function comparablePathSpelling(p) {
  const r = classifyPathNotation(p);
  if (r.kind !== "unnormalizable") return path.resolve(r.path);
  return typeof p === "string" && p ? `mount:${path.posix.normalize(p)}` : null;
}

// isDeviceSink(p) -> true only for the exact POSIX device names a redirect may target. They stay
// unnormalizable notation; callers exempt them from the unnormalizable-target block.
function isDeviceSink(p) {
  return typeof p === "string" && /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/.test(p);
}

module.exports = {
  normalizeCwd, extractDashCPath, resolveRepoCwd, classifyPathNotation, toNativeOrNull, comparablePathSpelling, isDeviceSink,
};
