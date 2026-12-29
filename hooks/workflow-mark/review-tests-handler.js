"use strict";
// Issue #833 / #2327 — WORKFLOW_REVIEW_TESTS_COMPLETE / _WARNINGS / _WARNINGS_ACCEPTED sentinel family.
//
// COMPLETE : echo "<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint={hex} [meta]>>"
// WARNINGS : echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint={hex} [warnings=N ...]>>"
//   The handler recomputes the review-scope manifest itself and records it only when
//   its digest equals the payload fingerprint; mismatch / no payload / calc error →
//   pushUnapplied, nothing written. WARNINGS also stores warnings_summary (gate C2 block).
// Note: <<WORKFLOW_MARK_STEP_review_tests_complete>> is REJECTED by mark-step-handler.js.

const {
  REVIEW_TESTS_COMPLETE_RE_DQ,
  REVIEW_TESTS_COMPLETE_LOOKSLIKE_RE,
  REVIEW_TESTS_WARNINGS_RE_DQ,
  REVIEW_TESTS_WARNINGS_LOOKSLIKE_RE,
  REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ,
  REVIEW_TESTS_WARNINGS_ACCEPTED_LOOKSLIKE_RE,
} = require("../lib/sentinel-patterns");
const {
  markReviewTestsComplete,
  clearReviewTestsWarnings,
  clearReviewTestsTerminalMarker,
  clearReviewTestsUnreviewed,
  markStep,
  readState,
} = require("../workflow-state");
const { CLEAR_OUTCOME, reviewRecoveryEvidence } = require("../workflow-state/state-io/review-tests");
const { hasCompletionEvidence } = require("../workflow-state/evidence-resolver");
const { testsNeedDeclaration } = require("../workflow-state/plan-impact/version-check");
const {
  computeReviewScopeManifest,
  fingerprintOfManifest,
  fingerprintOfScope,
} = require("../workflow-gate/review-tests-evidence");

const { parseAcceptReason, acceptSentinelHint } = require("../workflow-state/reentry/accept-gate");
const { carryAcceptedGaps } = require("./review-tests-handler/carry-accepted-gaps");

const RESTART_HINT = "Re-run /review-tests from RT-5a (recompute the fingerprint, then re-emit).";
const ACCEPT_HINT = acceptSentinelHint("review-tests-warnings", "review_tests");

function extractFingerprint(payload) {
  const m = payload.match(/fingerprint=([0-9a-f]{16})/);
  return m ? m[1] : null;
}

// The review scope the commit gate will verify: the hook's tool-input cwd, else
// the session-bound linked worktree.
function computeHandlerManifest(sessionId, repoCwd) {
  let dir = repoCwd || null;
  if (!dir) {
    const { resolveSessionWorktreePath } = require("../workflow-state/resolve-worktree-path");
    dir = resolveSessionWorktreePath(sessionId);
  }
  if (!dir) return { ok: false, error: "no worktree resolved" };
  const { toWindowsPath } = require("../lib/branch-diff");
  return computeReviewScopeManifest(toWindowsPath(dir), { sessionId });
}

// ACCEPTED resolves the repo like the write_code reopen side (shared with the PreToolUse guard).
function computeAcceptedManifest(sessionId, repoCwd) {
  return require("../workflow-state/review-tests-reopen").computeAcceptedManifest(sessionId, repoCwd);
}

// Returns the verified manifest, or null after reporting it unapplied.
function verifyFingerprint(label, payload, ctx) {
  const { sessionId, pushUnapplied, repoCwd } = ctx;
  const fp = extractFingerprint(payload);
  if (!fp) {
    pushUnapplied(`workflow-mark: ${label} rejected — missing fingerprint={hex} in payload. ${RESTART_HINT}`);
    return null;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — review_tests ${label} NOT recorded. ${RESTART_HINT}`);
    return null;
  }
  const manifest = computeHandlerManifest(sessionId, repoCwd);
  if (!manifest.ok) {
    pushUnapplied(`workflow-mark: ${label} rejected — review-scope fingerprint unavailable (${manifest.error}). ${RESTART_HINT}`);
    return null;
  }
  const own = fingerprintOfManifest(manifest.files, manifest.detail);
  if (own !== fp) {
    pushUnapplied(`workflow-mark: ${label} rejected — fingerprint=${fp} does not match the staged review scope (${own}). ${RESTART_HINT}`);
    return null;
  }
  return manifest;
}

const NOTHING_TO_ACCEPT_MSG =
  "nothing to accept — review_tests has no warnings and is not in a recoverable reopened (pending) or in_progress state " +
  "(terminal / continuing / fallback / unreviewed evidence); state unchanged.";

function acceptedMessage(outcome, manifest, refusalReason) {
  switch (outcome) {
    case CLEAR_OUTCOME.RECOVERED:
      return "reopen accepted — review_tests restored to complete (current review scope recorded).";
    case CLEAR_OUTCOME.RECOVERED_TERMINAL:
      return "terminal review accepted — review_tests restored to complete (current review scope recorded).";
    case CLEAR_OUTCOME.RECOVERED_CONTINUING:
      return "continuing review (exit 1/5) accepted — review_tests restored to complete (current review scope recorded).";
    case CLEAR_OUTCOME.RECOVERED_FALLBACK:
      return "fallback review (exit 3, fallback ended without a recorded round) accepted — review_tests restored to complete " +
        "(current review scope recorded).";
    case CLEAR_OUTCOME.EVIDENCE_REFUSED:
      return `review_tests state unchanged — the recovery evidence was refused (${refusalReason || "unknown"}); ` +
        "re-run /review-tests on the current scope.";
    case CLEAR_OUTCOME.RECOVERED_UNREVIEWED:
      return "unreviewed scope accepted — no review completed on this scope; review_tests restored to complete without a review " +
        "(current review scope recorded).";
    case CLEAR_OUTCOME.STALE_EVIDENCE:
      return "review_tests state unchanged — the review scope changed after the review, so its warnings cannot be accepted; " +
        "re-run /review-tests on the current scope.";
    case CLEAR_OUTCOME.GATE_REFUSED:
      return `review_tests state unchanged — the accept reason was refused: ${refusalReason || "unknown"}.`;
    case CLEAR_OUTCOME.WARNINGS_CLEARED:
      return "warnings cleared — /write-code unblocked.";
    case CLEAR_OUTCOME.DELTA_ACCEPTED:
      return "review delta accepted — review_tests stays complete; the extra delta review's concerns and any unsent paths are accepted.";
    case CLEAR_OUTCOME.MANIFEST_UNAVAILABLE:
      return `review_tests state unchanged — review-scope manifest unavailable (${manifest.error}); ` +
        "re-issue this sentinel from a cwd that resolves the session worktree.";
    default:
      return NOTHING_TO_ACCEPT_MSG;
  }
}

// A recorded review result supersedes RT-2's "not reviewed yet" evidence (#2842). Fail-open.
function clearUnreviewedMarker(sessionId) {
  try { clearReviewTestsUnreviewed(sessionId); } catch (_) { /* the result is already recorded */ }
}

function backfillWriteTests(sessionId, repoCwd, pushMessage) {
  try {
    const st = readState(sessionId);
    if (!st) return;
    if (((st.steps && st.steps.write_tests) || {}).status !== "pending") return;
    if (testsNeedDeclaration(st) || !hasCompletionEvidence("write_tests", sessionId, { repoDir: repoCwd })) return;
    markStep(sessionId, "write_tests", "complete");
    pushMessage("[workflow] write_tests: complete (auto-backfilled from review_tests evidence).");
  } catch (e) {
    pushMessage(`[workflow] write_tests backfill warning: ${e.message} — review_tests already recorded.`);
  }
}

// Outcomes that leave review_tests unchanged: the sentinel was not applied.
const UNCHANGED_OUTCOMES = [CLEAR_OUTCOME.STALE_EVIDENCE, CLEAR_OUTCOME.MANIFEST_UNAVAILABLE,
  CLEAR_OUTCOME.NOTHING_TO_CLEAR, CLEAR_OUTCOME.EVIDENCE_REFUSED, CLEAR_OUTCOME.GATE_REFUSED];

// The reason of an EVIDENCE_REFUSED outcome, judged again on the same fingerprint (read-only).
function refusalReasonOf(sessionId, fingerprint) {
  try {
    return reviewRecoveryEvidence(sessionId, { fingerprint }).reason;
  } catch (_) {
    return null;
  }
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied, repoCwd } = ctx;

  const completeMatch = cmd.match(REVIEW_TESTS_COMPLETE_RE_DQ);
  const warningsMatch = cmd.match(REVIEW_TESTS_WARNINGS_RE_DQ);

  // --- WORKFLOW_REVIEW_TESTS_COMPLETE handler ---
  if (completeMatch) {
    const manifest = verifyFingerprint("REVIEW_TESTS_COMPLETE", completeMatch[1], ctx);
    if (!manifest) return true;
    try {
      markReviewTestsComplete(sessionId, manifest);
      clearUnreviewedMarker(sessionId);
      pushMessage(`[workflow] review_tests: complete (fingerprint: ${fingerprintOfManifest(manifest.files, manifest.detail)}).`);
      backfillWriteTests(sessionId, repoCwd, pushMessage);
    } catch (e) {
      pushUnapplied(
        `workflow-mark: failed to write state — ${e.message}. review_tests NOT recorded.`
      );
    }
    return true;
  }

  // --- WORKFLOW_REVIEW_TESTS_WARNINGS handler ---
  // Records complete+warnings_summary. Gate blocks on warnings_summary (C2 enforcement).
  if (warningsMatch) {
    const payload = warningsMatch[1];
    const manifest = verifyFingerprint("REVIEW_TESTS_WARNINGS", payload, ctx);
    if (!manifest) return true;
    try {
      markReviewTestsComplete(sessionId, manifest, { warnings_summary: payload });
      clearUnreviewedMarker(sessionId);
      pushMessage(
        `[workflow] /review-tests reported warnings: ${payload} — ` +
          "re-run /write-tests to address coverage gaps, then /review-tests again."
      );
    } catch (e) {
      pushUnapplied(
        `workflow-mark: failed to write state — ${e.message}. review_tests WARNINGS NOT recorded.`
      );
    }
    return true;
  }

  // --- WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED handler ---
  // Clears warnings_summary and re-records the current review-scope manifest (#2287)
  // so the gate unblocks /write-code.
  // A write_code-reopened (pending) review_tests is restored to complete (#2482).
  // in_progress with a terminal record (#2491), or with exit-1/5 / exit-3 fallback evidence
  // pinned to the current review scope (#2664), or with no review result at all (#2842: RT-2's
  // unreviewed marker, rc 3 without a fresh fallback-raw), is also restored to complete.
  // #3262: the field is the accept reason (step= kind= [over-limit] text); acceptGate judges it in the lock.
  const acceptedMatch = cmd.match(REVIEW_TESTS_WARNINGS_ACCEPTED_RE_DQ);
  if (acceptedMatch) {
    if (parseAcceptReason(acceptedMatch[1]) === null) {
      pushUnapplied(
        "workflow-mark: REVIEW_TESTS_WARNINGS_ACCEPTED rejected — the reason must be " +
          "`step=review_tests kind=review-tests-warnings <reason>` (add over-limit only while review_tests is held at its " +
          `reentry limit); state unchanged. ${ACCEPT_HINT}.`
      );
      return true;
    }
    if (!sessionId) {
      pushUnapplied(
        "workflow-mark: could not resolve session_id — REVIEW_TESTS_WARNINGS_ACCEPTED NOT recorded."
      );
      return true;
    }
    try {
      const manifest = computeAcceptedManifest(sessionId, repoCwd);
      const fingerprint = manifest.ok ? fingerprintOfScope(manifest) : null;
      const opts = { fingerprint, acceptReason: acceptedMatch[1] };
      const outcome = clearReviewTestsWarnings(sessionId, null, manifest.ok ? manifest : null, opts);
      // #1361: accepting the gap ends this review — drop the re-invoke guard marker.
      // must stay AFTER clearReviewTestsWarnings: the recovery branch reads the marker
      // Kept on every UNCHANGED_OUTCOMES entry (GATE_REFUSED included) so a retry
      // or the next review can re-judge.
      const unchanged = UNCHANGED_OUTCOMES.includes(outcome);
      if (!unchanged) clearReviewTestsTerminalMarker(sessionId);
      const refusal = outcome === CLEAR_OUTCOME.EVIDENCE_REFUSED ? refusalReasonOf(sessionId, fingerprint) : opts.gateError;
      (unchanged ? pushUnapplied : pushMessage)(`[workflow] REVIEW_TESTS_WARNINGS_ACCEPTED: ${acceptedMessage(outcome, manifest, refusal)}`);
      if (!unchanged) carryAcceptedGaps(sessionId, outcome, acceptedMatch[1], pushMessage);
    } catch (e) {
      pushUnapplied(
        `workflow-mark: failed to write state — ${e.message}. warnings NOT cleared.`
      );
    }
    return true;
  }

  // --- LOOKSLIKE (malformed WARNINGS_ACCEPTED) — nothing recorded ---
  if (REVIEW_TESTS_WARNINGS_ACCEPTED_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      "workflow-mark: malformed WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED — " +
        `the payload must not contain ( ) ; | & > or a backtick. ${ACCEPT_HINT}.`
    );
    return true;
  }

  // --- LOOKSLIKE (malformed COMPLETE) — nothing recorded ---
  if (REVIEW_TESTS_COMPLETE_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      "workflow-mark: malformed WORKFLOW_REVIEW_TESTS_COMPLETE — " +
        "expected: echo \"<<WORKFLOW_REVIEW_TESTS_COMPLETE: fingerprint={hex}>>\""
    );
    return true;
  }

  // --- LOOKSLIKE (malformed WARNINGS) — nothing recorded ---
  if (REVIEW_TESTS_WARNINGS_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      "workflow-mark: malformed WORKFLOW_REVIEW_TESTS_WARNINGS — " +
        "expected: echo \"<<WORKFLOW_REVIEW_TESTS_WARNINGS: fingerprint={hex} warnings=N>>\""
    );
    return true;
  }

  return false;
}

module.exports = { handle };
