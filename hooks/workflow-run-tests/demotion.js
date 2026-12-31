"use strict";
// Why a run_tests demotion happened, and the one message per reason (a fact line plus a
// model-facing detail). Diagnostics only: no code path reads them back (workflow-run-tests.js done()).
// The message is the same on both routes, so the reader's next action never depends on which
// emitter ran the suite. Contract shapes: hooks/lib/run-contract.js.

const { acceptSentinelForm, acceptSentinelHint } = require("../workflow-state/reentry/accept-gate");
const { RESET_EXIT, factorText } = require("./open-factors");

const UNRUNNABLE_ACCEPT_SENTINEL_FORM = acceptSentinelForm("run-tests-unrunnable", "run_tests");

// The run's only defect is a missing runtime: a current-shape contract with no failure, and
// either no veto or the worker's own `unrunnable` word (the pass-only allowlist vetoes it too).
function isUnrunnableOnly(contract, vetoed, workerStatus) {
  return contract !== null && contract.shape === "current" && contract.fail === 0
    && contract.unrunnable > 0 && !(contract.hits > 0) && (!vetoed || workerStatus === "unrunnable");
}

// A 4-field contract with no failure cannot prove UNRUNNABLE=0 (#2501 C3); the worker's
// `skip` word is vetoed by the same allowlist, and the rebase guidance must still win.
function isLegacyGreen(contract, vetoed, workerStatus) {
  return contract !== null && contract.shape === "legacy" && contract.fail === 0
    && (!vetoed || workerStatus === "skip");
}

// demotionReason(t) — t: { hasProvenance, ambiguous, attributed, contract, contractMiss,
// vetoed, workerStatus }; contractMiss is findSingleContract's {reason} when contract is null.
function demotionReason(t) {
  if (!t.hasProvenance) return "provenance-absent";
  if (t.ambiguous) return "provenance-ambiguous";
  if (!t.attributed) return "stdout-unattributed";
  if (isUnrunnableOnly(t.contract, t.vetoed, t.workerStatus)) return "contract-unrunnable";
  if (isLegacyGreen(t.contract, t.vetoed, t.workerStatus)) return "contract-legacy-shape";
  if (t.vetoed) return "worker-status-veto";
  if (t.contract !== null) return "contract-invalid";
  return t.contractMiss && t.contractMiss.reason === "ambiguous" ? "contract-ambiguous" : "contract-absent";
}

// -> { head, detail }: head is the fact line for the user, detail the explanation for the model.
// factors: what is still open after the merge (part-merge.js), read for run-parts-open only.
function demotionMessage(reason, contract, factors) {
  const head = `[run_tests] pending (${reason})`;
  const lead = `run_tests demoted to pending (${reason}). `;
  if (reason === "contract-unrunnable") {
    return { head, detail: lead + `Selected tests marked UNRUNNABLE: ${contract.unrunnable}. ` +
      "Install the runtimes listed on the `Missing runtimes:` output line and run again. " +
      "An `UNRUNNABLE: <path> (missing: test file)` line is a wrong test path and cannot be accepted: fix the path and run again. " +
      `If a runtime cannot be installed, accept this run only this way: ${acceptSentinelHint("run-tests-unrunnable", "run_tests")} ` +
      "(add over-limit after kind= only while run_tests is held at its reentry limit)." };
  }
  if (reason === "run-parts-open") {
    return { head, detail: lead + "This run passed, but merged with the earlier runs (run_tests.run_parts) something is still open. " +
      (factors && factors.length > 0 ? factorText(factors) : `The runs could not be merged: ${RESET_EXIT}.`) +
      " `run-tests-baseline-evidence rerun-list` prints the paths to rerun. " +
      "A selection can be proven only from test paths or no arguments: a directory argument, `--deadline` and an unknown option " +
      "leave it unknown (`--lanes` and `--all` are allowed)." };
  }
  if (reason === "contract-legacy-shape") {
    return { head, detail: lead + "RUN_CONTRACT has the legacy 4-field form: the worktree's tests/run-all.sh predates this change, " +
      "so rebase onto main and run again." };
  }
  return { head, detail: lead + "Completion requires tests/run-all.sh (or the worker-dispatch test-runner) " +
    "and exactly one valid RUN_CONTRACT line in its output." };
}

const DISPATCH_ABANDON_SENTINEL_FORM = "echo \"<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: <stem> [<stem>...] {reason}>>\"";

// dispatchUnsettledMessage(stems) -> { head, detail } naming every unsettled stem and both ways out (#3119).
function dispatchUnsettledMessage(stems) {
  const reason = "dispatch-unsettled";
  return { head: `[run_tests] pending (${reason})`, detail: `run_tests demoted to pending (${reason}). ` +
    `Unsettled test-runner dispatches: ${stems.join(", ")}. ` +
    "Each settles by itself once its outcome arrives, or once its owner session is seen dead. " +
    `To give up on a dispatch whose owner is not alive, ask the user to approve ${DISPATCH_ABANDON_SENTINEL_FORM} ` +
    "(the ask prompt). It never completes run_tests: re-run /run-tests after every dispatch is settled." };
}

module.exports = {
  demotionReason, demotionMessage, dispatchUnsettledMessage, isUnrunnableOnly,
  UNRUNNABLE_ACCEPT_SENTINEL_FORM, DISPATCH_ABANDON_SENTINEL_FORM,
};
