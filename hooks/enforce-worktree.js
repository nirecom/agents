#!/usr/bin/env node
// Claude Code PreToolUse hook: enforce worktree-based parallel session workflow.
//
// Blocks every write-capable tool (hooks/lib/write-tools.js enumerates both the
// edit-write and command classes) from the main git checkout, and from any
// protected branch even inside a linked worktree; writes are allowed only from a
// linked worktree on a non-protected branch. This file holds the dispatch block
// plus done / getEffectiveCwd; the rest lives in sibling
// modules under hooks/enforce-worktree/. Bash write detection is pattern-based
// (a UX guard, not a security boundary) — ENFORCE_WORKTREE=off bypasses it.

"use strict";

const fs = require("fs");
const path = require("path");

try { require("./lib/load-env").loadDefaultEnv(); } catch (e) { /* fail-open */ }

const { resolveSessionId } = require("./workflow-state");
const { stripQuotedArgs } = require("./lib/strip-quoted-args");
const { detectWritePredicate } = require("./enforce-worktree/write-detector");
const { parse } = require("./lib/command-ir");
const { parseCdCommand } = require("./lib/parse-git-args");
const { isEnforceWorktreeOn, getProtectedBranches, getCurrentBranch, isCommandRepoExcluded } = require("./enforce-worktree/config");
const { isMainCheckout, parseGitCPath, findRepoRootForBash, normalizeForCompare, findRepoRoot } = require("./enforce-worktree/git-repo-detection");
const { setPayloadDerivedPaths, _getPayloadDerivedPaths, getSessionRepoRoots } = require("./enforce-worktree/session-scope");
const { hasGitHooksBypass } = require("./enforce-worktree/git-hooks-bypass");
const { findFirstUnquotedAnd, hasCommandSequencing, hasCommandSequencingOutsideHeredoc, isExcluded, getExcludePatterns, hasWorktreeEndSkillPrefix, stripWorktreeEndSkillPrefix } = require("./enforce-worktree/shared-cmd-utils");
const { isBranchDeleteCommand, parseBranchDeleteTarget, isAllowedBranchDeleteWhenNotCheckedOut } = require("./enforce-worktree/branch-delete-guard");
const { isAllowedWorktreeCommand, isAllowedFastForwardMerge, isAllowedReadOnlyConfigCheck, isAllowedPushAllExcluded, isAllowedMidOperationAbort, isAllowedMainWorktreeCleanup, isAllowedComposeDocAppend, isAllowedWorkerScriptInvocation, describeVariableScriptPath, isAllowedSupervisorBinTool, isAllowedClarifyGuardLoop, isAllowedReadOnlyWorkflowCli } = require("./enforce-worktree/main-worktree-allows");
const { isInSessionScope, collectBashWriteTargets, areAllBashTargetsOutsideSessionScope, areAllWriteSegmentsUnderWorkflowDir, areAllBashTargetsUnderPlansDir, areAllBashTargetsUnderClaude, areAllBashTargetsUnderWorkflowDir, isWriteTargetAllExcluded, isEverySegmentExcluded, isGhWriteCommand, bashTargetsHitProtectedMarker } = require("./enforce-worktree/bash-write-scope");
const { checkUniversalTargetAllow } = require("./enforce-worktree/universal-target-allow");
const { buildWorktreeRemedy } = require("./enforce-worktree/worktree-remedy");
const { buildAltTargetRemedy } = require("./lib/alt-target-remedy");
const { buildExtras } = require("./enforce-worktree/report-extras");
const { handleBashWrite } = require("./enforce-worktree/handle-bash-write");
const { handleEditWrite } = require("./enforce-worktree/handle-edit-write");
// The guarded tool surface is a CLASS, not the four names this hook happened
// to be written against — editFiles/NotebookEdit are edit-write siblings and
// runInTerminal/runCommands are command siblings; each bypassed main-worktree
// and protected-branch enforcement entirely. hooks/lib/write-tools.js is the
// SSOT for both classes and the settings.json matcher string.
const { isEditWriteTool, isCommandTool, collectEditWritePaths } = require("./lib/write-tools");
const { scannableCommandListOf } = require("./lib/scannable-command-list");
const { toNativeOrNull } = require("./lib/path-normalize");
const { describeUnnormalizableTargets } = require("./enforce-worktree/notation-hint");

function isExistingDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch (_) { return false; }
}

// Hook input comes from the shared reader hooks/lib/read-stdin.js.
const { readHookInput, readFailureReason, readFailOpenDiagnostic } = require("./lib/read-stdin");

// Captured at hook-input parse time so the `done()` helper can self-report on block.
let _reportContext = { sessionId: undefined, command: undefined, toolName: undefined, extras: undefined };

function done(decision) {
  if (decision && decision.block) {
    try {
      const { reportBlock } = require("./lib/supervisor-emit");
      reportBlock(
        "enforce-worktree",
        _reportContext.command || _reportContext.toolName || "<unknown>",
        _reportContext.sessionId,
        _reportContext.extras || {}
      );
    } catch (_) { /* fail-open */ }
    console.log(JSON.stringify({ decision: "block", reason: decision.reason }));
  } else {
    console.log(JSON.stringify({}));
  }
  process.exit(0);
}

// After ExitWorktree the payload's cwd stays pinned to the left worktree (#1680);
// drop it so the real process cwd decides. Fail-open to the payload cwd.
function getEffectiveCwd(toolCwd, sessionId, readStateFn) {
  if (typeof toolCwd !== "string") return undefined;
  try {
    const { hasExitedWorktree } = require("./lib/native-isolation");
    const reader = readStateFn || require("./workflow-state/state-io").readState;
    if (hasExitedWorktree(sessionId, reader)) return undefined;
  } catch (_) { /* fail-open */ }
  return toolCwd;
}

// buildExtras moved to enforce-worktree/report-extras.js (file-split,
// rules/coding/file-split.md) — required above; shared with handle-bash-write.js
// and handle-edit-write.js, which also populate _reportContext.extras.

// ── Main ──────────────────────────────────────────────────────────────────────
// Wrapped in `if (require.main === module)` so the file can be `require()`d
// from tests without executing the CLI flow (which reads stdin and exits).

if (require.main === module) {

let _read = readHookInput();
require("./lib/decision-time-limit").armDecisionTimeLimit({ hookName: "enforce-worktree" });
// Valid JSON that is not an object (`null`, `5`) shares the json-invalid verdict.
if (_read.kind === "ok" && (!_read.input || typeof _read.input !== "object")) {
  _read = { kind: "json-invalid", text: _read.text, error: new TypeError("non-object hook input") };
}
if (_read.kind === "json-invalid") {
  try {
    fs.writeSync(2, readFailOpenDiagnostic("enforce-worktree", _read, "worktree check skipped") + "\n");
  } catch (_) { /* diagnostic is best-effort */ }
  done();
}
// read-error: input stays null so the off switch and session markers still apply before blocking.
const input = _read.kind === "ok" ? _read.input : null;

if (!isEnforceWorktreeOn()) done();

// ENFORCE_WORKTREE_EXCLUDE: if the target repo is explicitly excluded (path-coverage),
// skip enforcement for this write without disabling enforcement globally.
if (input && isCommandRepoExcluded(input, process.cwd())) done();

// Session-scoped WORKFLOW override (broader than WORKTREE; bypasses everything
// except enforce-system-ops). Placed BEFORE the worktree-off check because
// WORKFLOW_OFF subsumes WORKTREE_OFF.
{
  const sid = (input && input.session_id) || resolveSessionId();
  const { isWorkflowOff, workflowOffNoticeText } = require("./lib/session-markers");
  if (isWorkflowOff(sid)) {
    process.stderr.write(workflowOffNoticeText("enforce-worktree", sid) + "\n");
    process.exit(0);
  }
}

// Session-scoped escape hatch: if the current session has a marker file,
// treat as ENFORCE_WORKTREE=off for this session only. Set via:
//   echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF[: reason]>>"
// Restore by deleting the marker. Fail-closed when sessionId is unresolvable.
try {
  const sid = (input && input.session_id) || resolveSessionId();
  const { isWorktreeOff, worktreeOffNoticeText } = require("./lib/session-markers");
  if (isWorktreeOff(sid)) {
    process.stderr.write(worktreeOffNoticeText("enforce-worktree", sid) + "\n");
    done();
  }
} catch (e) {
  process.stderr.write(
    `enforce-worktree: marker check failed (${e.message}); enforcement remains ON.\n`
  );
}

if (_read.kind === "read-error") {
  done({ block: true, reason: readFailureReason("enforce-worktree", _read.error) });
}

// Defence-in-depth: if process.cwd() is unresolvable (e.g. after
// git worktree remove from inside the removed worktree), fail-open.
// Root cause fix: skills/worktree-end/SKILL.md Step WE-9 (cd <main> before remove).
// See issue #268. Fail-open ONLY for ENOENT / missing-dir — not all errors.
let _cwd;
try {
  _cwd = process.cwd();
} catch (e) {
  if (e && e.code === "ENOENT") {
    process.stderr.write(
      "enforce-worktree: fail-open — process.cwd() threw ENOENT (issue #268 backstop).\n"
    );
    done();
  }
  throw e; // unexpected error: do not silently fail-open
}
if (!fs.existsSync(_cwd)) {
  process.stderr.write(
    "enforce-worktree: fail-open — process.cwd() points to a deleted directory (issue #268 backstop).\n"
  );
  done();
}

const toolName = input.tool_name;
const toolInput = input.tool_input || {};

// Populate supervisor-emit context for done() block self-report.
// The command text is derived through the shared normalizer so a runCommands
// call self-reports what it was actually about to run, not `undefined`; it must
// equal the text handleBashWrite judges so allow predicates see the same command.
const _cmdText = isCommandTool(toolName) ? scannableCommandListOf(toolName, toolInput).join("\n") : "";

_reportContext = {
  sessionId: (input && input.session_id) || undefined,
  command: _cmdText || undefined,
  toolName,
  extras: undefined,
};

// toolInput.cwd is the Bash tool's `cwd` parameter when explicitly provided.
// We populate context.cwd from it when present; falls back to process.cwd()
// only in places where we need a real path (not propagated to extras).
const _toolCwd = getEffectiveCwd(toolInput.cwd, input.session_id);

// Populate payload-derived-path cache for this invocation (issue #321).
// Read by getSessionRepoRoots() to scope the gh-write guard to the paths
// the CURRENT command names explicitly.
{
  const derived = [];
  if (isCommandTool(toolName)) {
    const _cArg = parseGitCPath(_cmdText);
    if (_cArg && path.isAbsolute(_cArg)) derived.push(_cArg);
    const _cdArg = parseCdCommand(_cmdText);
    if (_cdArg) derived.push(_cdArg);
  } else if (isEditWriteTool(toolName)) {
    // Every path spelling the class can use, top level and per-`edits[]` entry
    // (shared with block-clearance-token-write via hooks/lib/write-tools.js).
    for (const fp of collectEditWritePaths(toolInput)) {
      if (path.isAbsolute(fp)) derived.push(fp);
    }
  }
  // #1840 / #3236: an unnormalizable spelling never reaches the resolver, and only an existing
  // directory can be a git cwd (a file or missing path would spawn git only to fail).
  setPayloadDerivedPaths(derived.map(toNativeOrNull).filter((p) => p && isExistingDir(p)));
}

let repoRoot = null;
let _writeDetector = null;
// #1840: a Bash target the hook cannot place stops every main-checkout shape allow below,
// and each block reason then names the target and the fix.
let _unplaceableHit = false;
let _notationHint = "";

// Bash-tool and Edit/Write/MultiEdit-tool write-target analysis are extracted
// into sibling modules (file-split, rules/coding/file-split.md). Each helper
// calls the shared `done()` for every allow/block exit and returns the
// resolved `repoRoot` (plus `writeDetector` for Bash) for the post-dispatch
// main-checkout / protected-branch checks below.
if (isCommandTool(toolName)) {
  // sessionCtx (#2108): the stdin identity a protected-basename stem is tested against.
  const result = handleBashWrite({
    toolName, toolInput, _toolCwd, done, reportContext: _reportContext,
    sessionCtx: { sessionId: input.session_id, transcriptPath: input.transcript_path },
  });
  repoRoot = result.repoRoot;
  _writeDetector = result.writeDetector;
  _unplaceableHit = result._unplaceableHit === true;
  _notationHint = describeUnnormalizableTargets(result.unplaceableTargets);
  if (_notationHint) _notationHint = "\n" + _notationHint;
} else if (isEditWriteTool(toolName)) {
  repoRoot = handleEditWrite({
    input, toolName, toolInput, _toolCwd, done, reportContext: _reportContext, resolveSessionId,
    sessionCtx: { sessionId: input.session_id, transcriptPath: input.transcript_path },
  });
} else {
  done(); // unrecognised tool — allow
}

// Change ④ (#672): Bash → fail-closed (deny); Edit/Write/MultiEdit → fail-open (allow).
// Bash writes from a non-git CWD are anomalous when sequencing/parseFailure prevents
// target extraction. Edit/Write/MultiEdit still target $HOME/.workflow-plans/ staging
// paths, which must remain allowed (the earlier isInSessionScope guard at line ~1266
// already handles tool inputs).
if (!repoRoot) {
  if (isCommandTool(toolName)) {
    // Axis A (#885): repoRoot was probed and absent → null sentinel for the
    // extras builder (vs. undefined which means "inspection didn't run").
    _reportContext.extras = buildExtras(_cmdText || undefined, _toolCwd, null, undefined);
    done({
      block: true,
      reason:
        "ENFORCE_WORKTREE: Bash write blocked. Reason: cannot determine repo root\n" +
        "(non-git CWD or parseFailure). If this is a legitimate non-repo write,\n" +
        "use Edit/Write tools or set ENFORCE_WORKTREE=off." + (_writeDetector ? `\nDetected by: ${_writeDetector.detail} (${_writeDetector.name})` : "") + _notationHint,
    });
  }
  done(); // Edit/Write/MultiEdit: fail-open maintained (staging dir writes)
}

const mainCheckout = isMainCheckout(repoRoot);
const currentBranch = getCurrentBranch(repoRoot);
const protectedBranches = getProtectedBranches(repoRoot);

// Axis A (#885): trivalue isMainCheckout — null (indeterminate) routes
// to the block side, not allow. Only an explicit `false` (linked worktree
// confirmed) permits the detached-HEAD allow path here.
if (!currentBranch && mainCheckout === false) done();

if (mainCheckout !== false) {
  // Allow isolated worktree lifecycle commands (Bash only).
  // These operate on .git/worktrees/ metadata or external paths, not tracked files,
  // and must be invoked from the main worktree.
  if (isCommandTool(toolName) && !_unplaceableHit) {
    const cmd = _cmdText;
    if (isAllowedWorktreeCommand(cmd, repoRoot)) done();
    if (isAllowedFastForwardMerge(cmd, repoRoot)) done();
    if (isAllowedReadOnlyConfigCheck(cmd)) done();
    if (isAllowedReadOnlyWorkflowCli(cmd)) done();
    if (isAllowedPushAllExcluded(cmd, repoRoot, getExcludePatterns())) done();
    if (isAllowedMidOperationAbort(cmd, repoRoot)) done();
    if (isAllowedMainWorktreeCleanup(cmd, repoRoot)) done();
    if (isAllowedComposeDocAppend(cmd, repoRoot)) done();
    if (isAllowedWorkerScriptInvocation(cmd, repoRoot)) done();
    if (isAllowedSupervisorBinTool(cmd)) done();
    if (isAllowedClarifyGuardLoop(cmd, repoRoot)) done();
  }

  const branchDesc = currentBranch ? `branch '${currentBranch}'` : "detached HEAD";
  _reportContext.extras = buildExtras(_cmdText || undefined, _toolCwd, repoRoot, mainCheckout);
  const _remedy = buildWorktreeRemedy((input && input.session_id) || resolveSessionId());
  done({
    block: true,
    reason:
      `ENFORCE_WORKTREE: write blocked. Reason: main worktree (${branchDesc}).\n` +
      "Main worktree is reserved for merge/pull only. Work from a linked worktree.\n" +
      _remedy +
      buildAltTargetRemedy() + "\n" +
      "Or set ENFORCE_WORKTREE=off in agents config to allow direct main work." +
      (isCommandTool(toolName) ? describeVariableScriptPath(_cmdText) : "") + (_writeDetector ? `\nDetected by: ${_writeDetector.detail} (${_writeDetector.name})` : "") + _notationHint,
  });
}

if (currentBranch && protectedBranches.includes(currentBranch)) {
  _reportContext.extras = buildExtras(_cmdText || undefined, _toolCwd, repoRoot, mainCheckout);
  done({
    block: true,
    reason:
      `ENFORCE_WORKTREE: write blocked. Reason: protected branch '${currentBranch}' in linked worktree.\n` +
      "Switch to a feature branch before writing.\n" +
      "Run: git switch -c feature/<task-name>\n" +
      buildAltTargetRemedy() + "\n" +
      "Or set ENFORCE_WORKTREE=off in agents config." + (_writeDetector ? `\nDetected by: ${_writeDetector.detail} (${_writeDetector.name})` : "") + _notationHint,
  });
}

done(); // linked worktree on feature branch — allow

} // end if (require.main === module)

module.exports = {
  isAllowedFastForwardMerge,
  isBranchDeleteCommand,
  parseBranchDeleteTarget,
  isAllowedBranchDeleteWhenNotCheckedOut,
  isAllowedReadOnlyConfigCheck,
  isAllowedPushAllExcluded,
  hasGitHooksBypass,
  findFirstUnquotedAnd,
  isAllowedMainWorktreeCleanup,
  findRepoRootForBash,
  getSessionRepoRoots,
  parseGitCPath,
  setPayloadDerivedPaths,
  _getPayloadDerivedPaths,
  isAllowedClarifyGuardLoop,
  isAllowedReadOnlyWorkflowCli,
};
