"use strict";
// Commit-gate check of a run_tests completed without a base comparison (#3093 S10): a block accept, or an
// auto-accept whose rows the diff scope made auto, holds only while their scope and digest, re-computed at the
// current merge base, match the recorded ones. HEAD itself is never compared; docs-only commits are checked
// too. A #3067 approval (bound to HEAD) is no longer honoured. Read-only.

const path = require("path");
const { BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS, BASELINE_UNOBSERVED_BASIS } = require("../lib/run-tests-completion-note");
const { isTestFileGone } = require("../lib/test-file-gone");
const { readAccepts } = require("../workflow-run-tests/accept-record");
const { bindingProblem } = require(path.join(
  __dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "approval"));
const { acceptSentinelForm } = require("../workflow-state/reentry/accept-gate");

const JUDGE_AGAIN = "run bin/run-tests-baseline; when block rows remain, " +
  `have the user accept them again with ${acceptSentinelForm("run-tests-unrunnable", "run_tests")}.`;
const REAPPROVE = `Re-run /run-tests in the session's worktree, then ${JUDGE_AGAIN}`;
const BOUND = [BASELINE_AUTO_BASIS, BASELINE_BLOCK_ACCEPT_BASIS];

// The checkout the last run read its tests from, which is where the next one looks for them.
function testsRoot(stepState, repoDir) {
  const parts = stepState && Array.isArray(stepState.run_parts) ? stepState.run_parts : [];
  const last = parts[parts.length - 1];
  return last && typeof last.root === "string" ? last.root : repoDir;
}

// A removed test cannot be rerun: the next run of any other test records that it is gone and drops its accept.
function rerunSteps(paths, root) {
  const gone = paths.filter((p) => isTestFileGone(root, p));
  const left = paths.filter((p) => !gone.includes(p));
  const removed = `The test file is gone for ${gone.join(", ")}: `;
  if (left.length === 0) {
    return `${removed}run /run-tests once with at least one existing test in \`test_args\`, never a removed path; that run drops the accept ` +
      "and, when it passes, settles the step.";
  }
  return `Re-run only those tests with /run-tests, test_args: ${JSON.stringify(left)}. A pass settles them; if they fail again, ${JUDGE_AGAIN}` +
    (gone.length > 0 ? ` ${removed}leave it out; the same run drops its accept.` : "");
}

// wayBack({ paths, unreadable }, root) → the steps that return to a commit; a partial run is always enough (#3115).
function wayBack({ paths, unreadable }, root) {
  if (paths.length > 0) return rerunSteps(paths, root);
  if (!unreadable) return REAPPROVE;
  return "Run /run-tests once with at least one existing test in `test_args`: recording that run makes the accepted failures open " +
    `again. Then ${JUDGE_AGAIN}`;
}

// checkBlockAcceptDigest(stepState, { repoDir, sessionId }) → { action: "pass" | "block", reason? }
function checkBlockAcceptDigest(stepState, { repoDir, sessionId }) {
  const basis = stepState && stepState.completion_basis;
  if (basis === BASELINE_UNOBSERVED_BASIS) {
    return { action: "block", reason: `run_tests was completed by a retired approval bound to HEAD (#3067). ${REAPPROVE}` };
  }
  if (!BOUND.includes(basis) && !readAccepts(stepState).present) return { action: "pass" };
  let problem;
  try {
    problem = bindingProblem(stepState, { repoDir, sessionId });
  } catch (e) {
    problem = { why: `the diff scope cannot be re-computed: ${e.message}`, paths: [], unreadable: false };
  }
  return problem === null ? { action: "pass" } : { action: "block", reason: `${problem.why}. ${wayBack(problem, testsRoot(stepState, repoDir))}` };
}

module.exports = { checkBlockAcceptDigest, REAPPROVE };
