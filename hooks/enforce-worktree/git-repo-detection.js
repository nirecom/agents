"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("../lib/limited-child-process");
const { classifyPathNotation, toNativeOrNull } = require("../lib/path-normalize");
const { parseCdCommand, parseCdCommandInInterpreter, extractGitScopeFlagsFromArgv } = require("../lib/parse-git-args");
const { parse } = require("../lib/command-ir");
const { resolveGitArgvForSegment, isGitWriteArgv } = require("../lib/bash-write-patterns/git-write-ir");

// The native spelling of raw when the path-notation entry point can place it; an unnormalizable
// value (an MSYS mount such as /tmp/x on win32) comes back unchanged for the caller to classify.
function toWindowsPath(raw) {
  if (!raw) return raw;
  const r = classifyPathNotation(raw);
  return r.kind === "unnormalizable" ? raw : r.path;
}

// spawnDirOf(p) -> the directory to hand git as cwd: the native form of a non-empty string, null
// when that string is unnormalizable (no spawn: git would read /tmp/x as <drive>:\tmp\x, #1840),
// and p itself otherwise so each caller keeps its own handling of a missing value.
function spawnDirOf(p) {
  if (typeof p !== "string" || p === "") return p;
  return toNativeOrNull(p);
}

// Trivalue (#885 Axis A):
//   true  → main worktree (--git-common-dir === --git-dir)
//   false → linked worktree (paths differ) OR spawnSync threw (fail-safe to
//           linked-worktree behavior — existing caller semantics)
//   null  → indeterminate: git rev-parse ran but returned non-zero
//           (non-git CWD, broken repo, etc.). Callers should treat null as
//           "checked but unresolved" — by convention block-side under
//           enforce-worktree (see #885 plan). An unnormalizable path is null too.
function isMainCheckout(rawCwd) {
  const repoCwd = spawnDirOf(rawCwd);
  if (repoCwd === null) return null;
  try {
    const common = spawnSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: repoCwd, encoding: "utf8", timeout: 2000,
    });
    const gitDir = spawnSync("git", ["rev-parse", "--git-dir"], {
      cwd: repoCwd, encoding: "utf8", timeout: 2000,
    });
    // Axis A (#885) trivalue:
    //   spawnSync error (e.g. ENOENT on cwd) → false (fail-safe, existing behavior)
    //   git rev-parse non-zero status → null (indeterminate: non-git CWD,
    //                                          broken repo, etc.)
    //   both succeed and paths match → true; mismatch → false
    if (common.error || gitDir.error) return false;
    if (common.status !== 0 || gitDir.status !== 0) return null;
    const c = path.resolve(repoCwd, (common.stdout || "").trim());
    const g = path.resolve(repoCwd, (gitDir.stdout || "").trim());
    return c.toLowerCase() === g.toLowerCase();
  } catch (e) {
    return false;
  }
}

// Parse git -C <path> from a command string (best-effort, not a full shell parser).
// Handles: git -C /path, git -C "/path with spaces", git -C 'path', git --work-tree=... -C path
function parseGitCPath(cmd) {
  const m = cmd.match(/\bgit\b(?:\s+-\S+)*\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (!m) return null;
  const raw = m[1] || m[2] || m[3];
  if (!raw) return null;
  return toWindowsPath(raw);
}

// Parse a git global path-flag value (best-effort, not a full shell parser).
// Supports both separated (`--work-tree <path>`) and attached (`--work-tree=<path>`)
// forms, quoted or bare. `flag` is the long option name without `=` (e.g.
// "--work-tree" / "--git-dir"). Returns the toWindowsPath-normalized value or null.
function parseGitPathFlag(cmd, flag) {
  const esc = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // attached: --flag=value | --flag="value" | --flag='value'
  const attached = cmd.match(new RegExp("\\bgit\\b[^|;&]*?\\s" + esc + "=(?:\"([^\"]+)\"|'([^']+)'|([^\\s|;&]+))"));
  if (attached) {
    const raw = attached[1] || attached[2] || attached[3];
    if (raw) return toWindowsPath(raw);
  }
  // separated: --flag value | --flag "value" | --flag 'value'
  const sep = cmd.match(new RegExp("\\bgit\\b[^|;&]*?\\s" + esc + "\\s+(?:\"([^\"]+)\"|'([^']+)'|(\\S+))"));
  if (sep) {
    const raw = sep[1] || sep[2] || sep[3];
    if (raw) return toWindowsPath(raw);
  }
  return null;
}

// Resolve a scope-flag value string to an ABSOLUTE working-tree root candidate, or
// return the AMBIGUOUS sentinel when the value is missing/relative/env-var/tilde
// (unresolvable in a WRITE detector without a shell). null means "flag not present".
const AMBIGUOUS_SCOPE = Symbol("ambiguous-scope");
function resolveScopeValue(raw) {
  if (raw == null) return null;
  if (typeof raw !== "string" || raw === "") return AMBIGUOUS_SCOPE;
  if (/\$/.test(raw)) return AMBIGUOUS_SCOPE;      // env-var reference (pre-expansion)
  // #1563: `~` / `~/…` is static (the shell expands it to $HOME with no runtime
  // input), so resolve it; `~user` needs a passwd lookup and stays AMBIGUOUS.
  let value = raw;
  if (value.startsWith("~")) {
    if (!/^~(?:[\\/]|$)/.test(value)) return AMBIGUOUS_SCOPE;
    const home = os.homedir();
    if (!home) return AMBIGUOUS_SCOPE;
    value = home + value.slice(1);
  }
  const win = toNativeOrNull(value);
  if (win === null) return AMBIGUOUS_SCOPE;        // unnormalizable notation (#1840)
  const isAbsolute = win.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(win);
  if (!isAbsolute) return AMBIGUOUS_SCOPE;         // relative → cannot resolve safely
  return win;
}

// Segment-aware git write-scope (FIX A): -C / --work-tree / --git-dir come from the
// git segment's OWN IR argv, never a whole-command regex, so neither a flag in an
// earlier segment (`git --work-tree /x status && git commit`) nor one inside a quoted
// argument (`printf "git --work-tree /x" && git commit`) re-scopes a write.
// Returns { root } (rev-parse from there) | { failClosed } (flags present but
// unresolvable: caller treats the write as IN-SESSION; ignored for READ segments)
// | null (no scope flags: caller falls back to cd/cwd).
function scopeFromGitArgv(gitArgv) {
  const flags = extractGitScopeFlagsFromArgv(gitArgv);
  if (!flags.sawScopeFlag) return null;          // no scope redirection
  // Precedence for the working-tree root: --work-tree > -C > --git-dir(parent).
  if (flags.workTree != null) {
    const v = resolveScopeValue(flags.workTree);
    return v === AMBIGUOUS_SCOPE ? { failClosed: true } : { root: v };
  }
  if (flags.cIn != null) {
    const v = resolveScopeValue(flags.cIn);
    return v === AMBIGUOUS_SCOPE ? { failClosed: true } : { root: v };
  }
  if (flags.gitDir != null) {
    const v = resolveScopeValue(flags.gitDir);
    if (v === AMBIGUOUS_SCOPE) return { failClosed: true };
    // .git dir → containing directory is the working-tree root (best-effort).
    const stripped = v.replace(/[\\/]\.git[\\/]?$/i, "");
    return { root: stripped || v };
  }
  return { failClosed: true };                   // sawScopeFlag but no value captured
}

function resolveGitWriteScopeFromSegments(cmd, toolCwd) {
  let ir;
  try { ir = parse(cmd); } catch (e) { return { failClosed: true }; }
  if (!ir || ir.parseFailure === true || !Array.isArray(ir.segments)) return null;

  // A WRITE segment's scope is authoritative. Only when NO write segment exists do
  // we honor a read git segment's -C / --work-tree (preserves the single-segment
  // `git -C <path> status` contract, #286). A read segment's scope can NEVER
  // override a later write segment — that is the cross-segment mis-scope class this
  // fix closes (`git --work-tree /outside status && git commit`).
  let readScope = null;
  for (const seg of ir.segments) {
    let gitArgv;
    try { gitArgv = resolveGitArgvForSegment(seg); } catch (e) { gitArgv = null; }
    if (gitArgv === null) continue;              // not a git segment
    if (isGitWriteArgv(gitArgv)) {
      const s = scopeFromGitArgv(gitArgv);
      return s === null ? null : s;              // write scope wins immediately
    }
    // git read segment — remember its scope as a fallback only.
    if (readScope === null) readScope = scopeFromGitArgv(gitArgv);
  }
  // No write segment. A read segment's fail-closed is not security-relevant (reads
  // are allowed upstream); surface only a concrete root, else fall to cwd.
  if (readScope && readScope.root) return { root: readScope.root };
  return null;
}

function findRepoRootForBash(cmd, toolCwd) {
  // FIX A: git write-scope is resolved from the WRITE SEGMENT'S OWN argv (see
  // resolveGitWriteScopeFromSegments). A scope flag in a different segment or
  // inside quoted text can no longer set the write target. FAIL-CLOSED: when a
  // git-write segment carries --work-tree / -C / --git-dir but the value is
  // unresolvable/relative/ambiguous, the write is scoped to the CWD repo
  // (in-session) rather than an "outside" self-target — a WRITE detector must
  // block, never allow, when unsure.
  const scope = resolveGitWriteScopeFromSegments(cmd, toolCwd);
  let cArg = null;
  let failClosed = false;
  if (scope) {
    if (scope.failClosed === true) failClosed = true;
    else cArg = scope.root; // absolute working-tree root from the write segment
  }
  // Payload-derived `cd <absolute-path> && ...` extraction (issue #321).
  // No CLAUDE_PROJECT_DIR fallback — Approach E rejects it (start-time-fixed,
  // does not follow Bash `cd`). Skipped under fail-closed (scope must be CWD repo).
  let cdArg = null;
  if (!cArg && !failClosed) {
    cdArg = parseCdCommandInInterpreter(cmd);
    if (!cdArg) cdArg = parseCdCommand(cmd);
  }
  // Prefer the Bash tool's explicit cwd (#286) over process.cwd() when neither a
  // git write-scope selector nor a leading cd names a start directory. Under
  // fail-closed, force the CWD repo (never the ambiguous redirected path).
  const startDir = spawnDirOf(failClosed
    ? (toolCwd || process.cwd())
    : (cArg || cdArg || toolCwd || process.cwd()));
  if (startDir === null) return null;
  try {
    const r = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: startDir, encoding: "utf8", timeout: 2000,
    });
    if (r.status !== 0) return null;
    return (r.stdout || "").trim() || null;
  } catch (e) {
    return null;
  }
}

// Normalize a path for case-aware comparison.
// Windows: case-insensitive (FS is case-insensitive); POSIX: case-sensitive.
function normalizeForCompare(p) {
  try {
    const resolved = path.resolve(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  } catch (e) {
    return null;
  }
}

// Resolve a directory to its containing git repo root, with normalization for compare.
function resolveRepoRoot(startDir) {
  const cwd = spawnDirOf(startDir);
  if (cwd === null) return null;
  try {
    const r = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd, encoding: "utf8", timeout: 2000,
    });
    if (r.status !== 0) return null;
    const out = (r.stdout || "").trim();
    return out ? normalizeForCompare(out) : null;
  } catch (e) {
    return null;
  }
}

function findRepoRoot(filePath) {
  let dir;
  const normalized = spawnDirOf(filePath);
  if (normalized === null) return null;
  try {
    dir = path.dirname(path.resolve(normalized));
  } catch (e) {
    return null;
  }
  // Walk up to find an existing directory: a non-existent target path (e.g.
  // `rm "<repo>/path with spaces/file"` where the dir does not exist) must
  // still resolve to the enclosing repo. Without this walk, spawnSync's cwd
  // ENOENT yields null and the path is incorrectly treated as outside scope.
  try {
    let cur = dir;
    while (cur && !fs.existsSync(cur)) {
      const parent = path.dirname(cur);
      if (parent === cur) { cur = null; break; }
      cur = parent;
    }
    if (!cur) return null;
    dir = cur;
  } catch (e) {
    return null;
  }
  try {
    const r = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir, encoding: "utf8", timeout: 2000,
    });
    if (r.status !== 0) return null;
    return (r.stdout || "").trim() || null;
  } catch (e) {
    return null;
  }
}

// Shared object store of the repo containing `dir` (identical for a main checkout
// and all its linked worktrees), normalized for compare; null when unresolvable.
function getGitCommonDir(dir) {
  const cwd = spawnDirOf(dir);
  if (cwd === null) return null;
  try {
    const r = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8", timeout: 2000 });
    if (r.error || r.status !== 0) return null;
    const out = (r.stdout || "").trim();
    return out ? normalizeForCompare(path.resolve(cwd, out)) : null;
  } catch (e) {
    return null;
  }
}

module.exports = {
  getGitCommonDir,
  isMainCheckout,
  parseGitCPath,
  parseGitPathFlag,
  findRepoRootForBash,
  normalizeForCompare,
  resolveRepoRoot,
  findRepoRoot,
  resolveScopeValue,
  AMBIGUOUS_SCOPE,
};
