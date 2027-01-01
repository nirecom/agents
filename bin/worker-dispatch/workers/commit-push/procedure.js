"use strict";
// bin/worker-dispatch/workers/commit-push/procedure.js
//
// The commit-push run() spine — steps 0-6, 8 and 10 — with step 7 in ./push.js,
// step 9 in ./pr.js, the empty-stage resume in ./resume.js, the D1 gate in ./gate.js,
// the step 4 commit timeout limit in ./commit-timeout.js.
//
// The step numbers are those of the agent prompt this worker replaced (#1673),
// so a reader of either document is looking at the same procedure. What each
// step is for and why it fails the way it does:
// docs/architecture/claude-code/worker-dispatch/commit-push.md

const { ensurePullRequest, resolveForgeForWorktree } = require("./pr");
const { findRefsConflict, refsList } = require("./pr/body");
const {
  countStagedFiles,
  firstNonMarkerLine,
  formatCommitTimeoutSummary,
  inspectAfterCommitTimeout,
  lastSectionMarker,
  probeHead,
  resolveCommitTimeoutLimit,
} = require("./commit-timeout");
const { firstLine, isProtectedBranch, readCheckoutEnv, resolveGateEnv, runGate, runGit, runScript } = require("./gate");
const { pushToRemote } = require("./push");
const { resumeFromEmptyStage } = require("./resume");
const { thisPrGate } = require("./this-pr-gate");
const { tryWriteLog } = require("../../worker-log");

const MAX_LISTED_FILES = 5;

function run(payload, ctx) {
  const log = [];
  const gateEnv = resolveGateEnv(payload, ctx);
  const branch = payload.branch;

  const finish = (status, summary) => ({
    status,
    summary,
    artifactPath: writeLog(payload, ctx, log),
  });

  // Step 0 — `branch` must be the branch actually checked out at worktree_path.
  // Nothing downstream re-derives it, so a stale or crafted payload could push
  // this worktree's staged changes under another branch's name or walk past
  // isProtectedBranch() entirely. A probe that cannot answer is a mismatch, not
  // a pass: this runs before the first mutation, so failing closed costs nothing.
  const head = runGit(ctx, payload, ["rev-parse", "--abbrev-ref", "HEAD"], log);
  if (head === null || head.spawnError !== null || head.timedOut || head.status !== 0) {
    return finish(
      "branch_mismatch",
      "the checked-out branch of the worktree could not be determined — refusing to commit",
    );
  }
  const headBranch = String(head.stdout || "").trim();
  if (headBranch !== branch) {
    return finish(
      "branch_mismatch",
      `checked-out branch '${headBranch}' does not match payload.branch '${branch}'`,
    );
  }

  // Nothing is committed for a refs_issues entry the PR would close anyway. The
  // origin is read only when there is such an entry to compare.
  const refsConflict = refsList(payload).length === 0
    ? null
    : findRefsConflict(payload, resolveForgeForWorktree(payload, ctx, log).project);
  if (refsConflict !== null) return finish("staging_check_failed", `refusing to commit: ${refsConflict}`);

  // Step 1 — staged changes must exist before anything else happens.
  const staged = runGit(ctx, payload, ["diff", "--cached", "--stat"], log);
  if (staged === null || staged.spawnError !== null || staged.timedOut) {
    return finish("staging_check_failed", "git diff --cached could not be run");
  }
  if (staged.status !== 0) {
    return finish("staging_check_failed", `git diff --cached exited ${staged.status}`);
  }
  // An empty stage is not a refusal on its own: after Gate 3 it resumes (./resume.js).
  const stageEmpty = String(staged.stdout || "").trim() === "";

  // Step 2 (agent step 1.5) — Gate 3 staging verification via
  // bin/check-unstaged-tracked.sh. wip_mode is the workflow.wip=1 bypass parity;
  // WORKFLOW_OFF / WORKTREE_OFF is a session marker the caller evaluates, not
  // this worker, which has no session marker of its own to read.
  if (payload.wip_mode !== true) {
    const chk = runScript(ctx, payload, "unstagedCheck", [payload.worktree_path], log);
    if (chk === null || chk.spawnError !== null || chk.timedOut) {
      return finish("staging_check_failed", "check-unstaged-tracked.sh could not be run");
    }
    if (chk.status === 1) {
      const files = String(chk.stdout || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, MAX_LISTED_FILES);
      return finish(
        "staging_incomplete",
        `unstaged tracked file(s) detected — staging incomplete; refusing to commit. Files: ${files.join(", ")}`,
      );
    }
    if (chk.status !== 0) {
      return finish(
        "staging_check_failed",
        `check-unstaged-tracked.sh failed (rc=${chk.status}); refusing to commit. ${firstLine(chk.stderr)}`,
      );
    }
  }

  if (stageEmpty) {
    return resumeFromEmptyStage(payload, ctx, gateEnv, log, {
      finish,
      probeBootstrap: () => isEmptyRemote(ctx, payload, log),
      pushTail: (prefix) => pushTail(payload, ctx, gateEnv, log, finish, prefix),
      ensurePr: () => thisPrGate(payload, ctx, log, "pr") || (prPathApplies(payload, ctx, log) ? ensurePullRequest(payload, ctx, log) : null),
    });
  }

  // Step 3 (D1-a) — the gate sees the exact commit argv assembled below.
  // `-c workflow.wip=1` must precede the subcommand, and `-F -` rather than
  // `-m <message>` keeps author-controlled text out of the string the gate
  // resolves the target repository from. Both reasons: commit-push.md "D1".
  const commitArgs = payload.wip_mode === true
    ? ["-c", "workflow.wip=1", "commit", "-F", "-"]
    : ["commit", "-F", "-"];

  const commitGate = runGate(ctx, payload, gateEnv, commitArgs, log);
  if (!commitGate.ok) {
    return finish("gate_blocked", `commit refused by workflow-gate: ${commitGate.reason}`);
  }

  // Step 4 — commit. `--no-verify` is prohibited; hooks/pre-commit still runs.
  // It alone runs under the commit timeout limit (commit-push.md, commit-timeout.js).
  const limit = resolveCommitTimeoutLimit(readCheckoutEnv(ctx), () => countStagedFiles(runGit, ctx, payload, log));
  const limitSecs = Math.round(limit.ms / 1000);
  const limitFrom = limit.source === "computed" && limit.stagedCount !== null ? `, ${limit.stagedCount} staged files` : "";
  log.push(`commit timeout limit: ${limitSecs}s (${limit.source}${limitFrom})`);
  if (limit.invalidRaw !== null) {
    log.push(`COMMIT_TIMEOUT_SECS='${limit.invalidRaw}' is not a valid value (an integer 1-86400 without a leading zero); ignored, using the computed commit timeout limit`);
  }
  const headBefore = probeHead(runGit, ctx, payload, log);
  const committed = runGit(ctx, payload, commitArgs, log, String(payload.commit_message), undefined, limit.ms);
  // spawn.js reports timedOut for any signal kill, so only a kill at the limit is a timeout.
  // A timed-out commit may still have landed; HEAD decides, the caller's re-run pushes.
  if (committed !== null && committed.timedOut && committed.elapsedMs >= limit.ms) {
    const after = inspectAfterCommitTimeout(runGit, ctx, payload, log, headBefore);
    return finish("commit_timeout", formatCommitTimeoutSummary({
      elapsedMs: committed.elapsedMs,
      limit,
      marker: lastSectionMarker(committed.stderr),
      after,
    }));
  }
  if (committed === null || committed.status !== 0) {
    return finish("staging_check_failed", `git commit failed: ${describeCommitFailure(committed)}`);
  }

  return pushTail(payload, ctx, gateEnv, log, finish, "");
}

function describeCommitFailure(committed) {
  if (committed === null) return "could not start";
  const detail = firstNonMarkerLine(committed.stderr);
  if (committed.signal) return detail ? `killed by ${committed.signal} (${detail})` : `killed by ${committed.signal}`;
  return detail || `exit ${committed.status}`;
}

// Step 5 probe: true only when the remote is a confirmed empty repo.
function isEmptyRemote(ctx, payload, log) {
  const probe = runScript(ctx, payload, "bootstrapProbe", [payload.worktree_path], log, ["SSH_AUTH_SOCK"]);
  if (probe === null || probe.status !== 0) return false;
  let info = null;
  try {
    info = JSON.parse(String(probe.stdout || "").trim());
  } catch (_e) {
    info = null;
  }
  return !!(info && info.preBootstrap === true && info.classification === "empty-repo");
}

// Step 8 — no PR on the direct-main flow, and none against a non-GitHub/GitLab
// remote. Forge is resolved in-process via the shared pr.js helper (C1):
// runScript is bash-fixed and cannot launch the Node detect-forge-type shebang.
// No silent github fallback — unknown/unreadable origin skips the PR.
function prPathApplies(payload, ctx, log) {
  if (payload.enforce_worktree === "off") return false;
  const { type: forge } = resolveForgeForWorktree(payload, ctx, log);
  return forge === "github" || forge === "gitlab";
}

// Steps 5-9 — shared by a fresh commit ("") and an empty-stage resume ("resumed: push").
function pushTail(payload, ctx, gateEnv, log, finish, resumePrefix) {
  const branch = payload.branch;
  const done = (status, summary) => finish(status, resumePrefix ? `${resumePrefix} — ${summary}` : summary);
  const what = resumePrefix ? "unpushed commit(s) found" : "commit created";
  // #3145 S7: an unsettled this-pr finding withholds the push (and so the PR) on every route.
  const held = thisPrGate(payload, ctx, log, "push");
  if (held) return done(held.status, held.summary);

  // Step 5 — an empty remote has no default branch to push against; that
  // bootstrap push belongs to /merge-to-main, not here.
  if (isEmptyRemote(ctx, payload, log)) {
    return done(
      "bootstrap_pending",
      `${resumePrefix ? "unpushed commit(s)" : "committed"}; remote has no default branch — /merge-to-main completes the bootstrap push`,
    );
  }

  // Steps 6-7 — the push argv is decided BEFORE the gate, because the gate is
  // asked about that argv. A bare `git push` is never issued: merge-detect.js
  // decides on explicit refspecs, so the bare form can slip past the classifier.
  const upstream = runGit(
    ctx,
    payload,
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branch}@{upstream}`],
    log,
  );
  const hasUpstream = upstream !== null && upstream.status === 0;
  const pushArgs = hasUpstream
    ? ["push", "origin", branch]
    : ["push", "-u", "origin", branch];

  const pushGate = runGate(ctx, payload, gateEnv, pushArgs, log);
  if (!pushGate.ok) {
    const target = isProtectedBranch(branch, gateEnv.DEFAULT_BRANCHES)
      ? ` (protected branch '${branch}')`
      : "";
    return done(
      "gate_blocked",
      `${what}, push refused by workflow-gate${target}: ${pushGate.reason}`,
    );
  }

  const pushed = pushToRemote(ctx, payload, branch, pushArgs, log);
  if (pushed.status !== "ok") return done(pushed.status, pushed.summary);

  if (payload.enforce_worktree === "off") {
    return done("pushed", `${branch} pushed; PR skipped (ENFORCE_WORKTREE=off)`);
  }
  if (!prPathApplies(payload, ctx, log)) {
    return done("pushed", `${branch} pushed; PR skipped (non-GitHub/GitLab remote)`);
  }

  // Step 9 — idempotent PR step: pr_reused when one is already OPEN, otherwise
  // pr_created. The caller reports the PR number for either.
  const pr = ensurePullRequest(payload, ctx, log);
  return done(pr.status, pr.summary);
}

// Step 10. Best-effort: a refused log write must not turn a completed push into a
// reported failure. fsguard routes the bytes through redactSentinels.
function writeLog(payload, ctx, log) {
  const body = log
    .map((l) => String(l === null || l === undefined ? "" : l))
    .filter((l) => l !== "")
    .join("\n");
  return tryWriteLog(ctx, "commit-push-worker.log", `${body}\n`);
}

module.exports = { run, writeLog, MAX_LISTED_FILES };
