"use strict";
// Commit-gate check of a run_tests completed without a base comparison (#3093 S10): a block accept, or an
// auto-accept whose rows the diff scope made auto, holds only while their scope and digest, re-computed at the
// current merge base, match the recorded ones. HEAD itself is never compared; docs-only commits are checked
// too. A #3067 approval (bound to HEAD) is no longer honoured. Read-only.

const path = require("path");
const { BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS, BASELINE_UNOBSERVED_BASIS } = require("../lib/run-tests-completion-note");
const { staleBinding } = require(path.join(
  __dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "approval"));
const { acceptSentinelForm } = require("../workflow-state/reentry/accept-gate");

const REAPPROVE = "Re-run /run-tests in the session's worktree, then bin/run-tests-baseline; when block rows remain, " +
  `have the user accept them again with ${acceptSentinelForm("run-tests-unrunnable", "run_tests")}.`;
const BOUND = [BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS];

// checkBlockAcceptDigest(stepState, { repoDir, sessionId }) → { action: "pass" | "block", reason? }
function checkBlockAcceptDigest(stepState, { repoDir, sessionId }) {
  const basis = stepState && stepState.completion_basis;
  if (basis === BASELINE_UNOBSERVED_BASIS) {
    return { action: "block", reason: `run_tests was completed by a retired approval bound to HEAD (#3067). ${REAPPROVE}` };
  }
  if (!BOUND.includes(basis)) return { action: "pass" };
  let why;
  try {
    why = staleBinding(stepState, { repoDir, sessionId });
  } catch (e) {
    why = `the diff scope cannot be re-computed: ${e.message}`;
  }
  return why === null ? { action: "pass" } : { action: "block", reason: `${why}. ${REAPPROVE}` };
}

module.exports = { checkBlockAcceptDigest, REAPPROVE };
