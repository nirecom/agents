// hooks/enforce-worktree/handle-edit-write.js
// Extracted (mechanical move, file-split rules/coding/file-split.md) from the
// Edit/Write/MultiEdit branch of hooks/enforce-worktree.js.
//
// Returns repoRoot on natural fall-through (single Edit/Write whose target is
// a non-excluded, in-session-scope git path) so the entrypoint can continue
// its post-dispatch main-checkout / protected-branch checks. Calls `done()`
// (via ctx) for every allow/block exit — it exits the process, so control
// never returns past those points.

"use strict";

const { createLazySessionRoots } = require("./session-scope");
const { classifyPathNotation, toNativeOrNull, isDeviceSink } = require("../lib/path-normalize");
const { describeUnnormalizableTargets } = require("./notation-hint");
const { getExcludePatterns, isExcluded } = require("./shared-cmd-utils");
const { isMainCheckout, findRepoRoot } = require("./git-repo-detection");
const { isInSessionScope, targetsHitOtherSessionWorkflowState, OTHER_SESSION_STATE_REASON } = require("./bash-write-scope");
const { getProtectedBranches, getCurrentBranch } = require("./config");
const { buildWorktreeRemedy } = require("./worktree-remedy");
const { buildAltTargetRemedy } = require("../lib/alt-target-remedy");
const { buildExtras } = require("./report-extras");
const { collectEditWritePaths } = require("../lib/write-tools");

function handleEditWrite(ctx) {
  const { input, toolName, toolInput, _toolCwd, done, reportContext, resolveSessionId, sessionCtx } = ctx;

  // #1324 (CPR-ORTH with handle-bash-write.js): another session's workflow state.
  const _editTargets = collectEditWritePaths(toolInput).map((p) => ({ resolveVia: "ancestor", path: p }));
  if (targetsHitOtherSessionWorkflowState(_editTargets, sessionCtx)) {
    done({ block: true, reason: OTHER_SESSION_STATE_REASON });
  }

  // #1840: a path the hook cannot convert to a Windows path (an MSYS mount such as /tmp/x on
  // win32) cannot be proven outside the checkout, so it blocks before exclude / repo lookup can
  // allow it. Drive-letter spellings are rewritten to native for every later check.
  const placed = placeEditWritePaths(collectEditWritePaths(toolInput));
  if (placed.unnormalizable.length > 0) {
    done({
      block: true,
      reason: "ENFORCE_WORKTREE: write blocked. Reason: the write target notation cannot be placed.\n" +
        describeUnnormalizableTargets(placed.unnormalizable.map((p) => ({ path: p, unnormalizable: true }))) +
        "\nOr set ENFORCE_WORKTREE=off.",
    });
  }

  // #3236: session roots are resolved only when a target reaches isInSessionScope.
  const sessionRoots = createLazySessionRoots();
  const excludePatterns = getExcludePatterns();

  // The batch shape belongs to the CLASS, not to MultiEdit specifically —
  // NotebookEdit sends `edits[]` too, under `notebook_path`. Gating on tool
  // NAME let a batched call fall through to the single-path branch below,
  // which reads only the top-level key and sees no target at all → allow.
  // MultiEdit also names its target ONLY at the top level (`file_path`); its
  // `edits[]` entries never carry a path, so a per-edit lookup alone always
  // fails. collectEditWritePaths (hooks/lib/write-tools.js SSOT) is additive
  // across top level + `edits[]` — the only correct source for a batch call.
  if (Array.isArray(toolInput.edits) && toolInput.edits.length > 0) {
    // Check every named target — a mixed-repo batch must not slip through.
    for (const fp of placed.paths) {
      // Bug 1: EXCLUDE match → skip this edit (allow).
      if (isExcluded(fp, excludePatterns)) continue;

      const root = findRepoRoot(fp);
      // Bug 2: non-git path or outside session scope → skip (allow).
      if (!root || !isInSessionScope(root, sessionRoots())) continue;

      const isMC = isMainCheckout(root);
      const branch = getCurrentBranch(root);
      const protected_ = getProtectedBranches(root);
      // null (unresolved) routes to the block side, not allow.
      if (isMC !== false) {
        const branchDesc = branch ? `branch '${branch}'` : "detached HEAD";
        reportContext.extras = buildExtras(undefined, _toolCwd, root, isMC);
        const _remedy = buildWorktreeRemedy((input && input.session_id) || resolveSessionId());
        done({
          block: true,
          reason:
            `ENFORCE_WORKTREE: write blocked. Reason: main worktree (${branchDesc}).\n` +
            "Work from a linked worktree.\n" +
            _remedy +
            buildAltTargetRemedy() + "\n" +
            "Or set ENFORCE_WORKTREE=off.",
        });
      }
      if (branch && protected_.includes(branch)) {
        reportContext.extras = buildExtras(undefined, _toolCwd, root, isMC);
        done({
          block: true,
          reason: `ENFORCE_WORKTREE: write blocked. Reason: protected branch '${branch}' in linked worktree.\nSwitch to a feature branch or set ENFORCE_WORKTREE=off.\n${buildAltTargetRemedy()}`,
        });
      }
    }
    done(); // all edits passed
  }
  // NotebookEdit names its target `notebook_path` — same key set
  // hooks/lib/write-tools.js collects for the rest of the class.
  const rawPath = toolInput.file_path || toolInput.path || toolInput.notebook_path;
  if (!rawPath || typeof rawPath !== "string") done();
  const filePath = toNativeOrNull(rawPath) || rawPath;

  // Bug 1: EXCLUDE match → allow.
  if (isExcluded(filePath, excludePatterns)) done();

  const repoRoot = findRepoRoot(filePath);

  // Bug 2: non-git path or outside session scope → allow.
  if (!repoRoot || !isInSessionScope(repoRoot, sessionRoots())) done();

  return repoRoot;
}

// → { paths: native-or-raw paths, unnormalizable: raw paths the hook cannot place }.
// Device sinks are never flagged; off win32 every path is native (classifyPathNotation).
function placeEditWritePaths(paths) {
  const out = { paths: [], unnormalizable: [] };
  for (const p of paths) {
    const r = classifyPathNotation(p);
    if (r.kind === "unnormalizable" && !isDeviceSink(p)) out.unnormalizable.push(p);
    else out.paths.push(r.kind === "normalized" ? r.path : p);
  }
  return out;
}

module.exports = { handleEditWrite };
