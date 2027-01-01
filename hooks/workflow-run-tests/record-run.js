"use strict";
// hooks/workflow-run-tests/record-run.js — the only run_tests writer of the hook, and of the run-tests driver's
// record of the tests not run yet (recordUnrun).
// Both routes (Bash stdout, dispatch outcome file) record through recordRun, so a
// run is judged by one predicate wherever its result came from (#2544).
// Trust model: docs/architecture/claude-code/settings/hooks.md.

const crypto = require("node:crypto");
const { markStep, readState } = require("../workflow-state");
const { isGreen, resolveRunOutcome } = require("./outcome");
const { demotionReason, demotionMessage, dispatchUnsettledMessage } = require("./demotion");
const { stampTestFailureRisk } = require("./test-failure-risk");
const { holdsCompleteRunTests, heldMessage } = require("./provenance-gate");
const { boundHits } = require("./hit-summary");
const { applyRunParts, partsOf, residualAnnotations, runTestsEntry } = require("./apply-parts");
const { mergeParts, withUnrun } = require("./part-merge");
const { currentAccepts, basisOf } = require("./accept-record");
const { appendEvents, withStateLock } = require("../workflow-state/state-io");

// Evidence that belongs to ONE observed run: baseline (#2431), an UNRUNNABLE accept
// (#2501 D5-7), a baseline note (#2688) and the block accept (#3093). Any new run clears it. What outlives
// a run is per test, so failure_accepts, run_parts_open and unrunnable_tests (#3115) are not listed here.
// baseline_accept (#2517) and baseline_unobserved_accept (#3067) are retired grants: never written now, still
// cleared so a legacy state does not carry them past a new run. baseline_new_lines_seen (#2956 S9) is
// deliberately absent: the PR must still disclose new lines a later run hides.
const RUN_TOMBSTONES = {
  baseline_classification: null,
  completion_basis: null,
  unrunnable_accept_reason: null,
  baseline_accept: null,
  baseline_note: null,
  baseline_unobserved_accept: null,
  baseline_block_accept: null,
};

// The accepts this record leaves: the run's own transition, else what the state holds. The tombstones clear
// the per-run form of an accept, so a state still in that form is converted here (#3115).
function acceptsOf(r) {
  if (r.accepts !== undefined) return r.accepts;
  const { present, list } = currentAccepts(runTestsEntry(r.sessionId));
  return present || list.length > 0 ? list : undefined;
}

// run_parts is written only by a settled run that computed it; otherwise left as it was.
function partsField(r) {
  const accepts = acceptsOf(r);
  return { ...(r.runParts === undefined ? {} : { run_parts: r.runParts }), ...(accepts === undefined ? {} : { failure_accepts: accepts }) };
}

// outcome_source names the outcome file a record came from (null on stdout);
// dispatch_unsettled names a dispatch whose outcome has not arrived yet.
function sourceFields(source, unsettledStem) {
  return { outcome_source: source || null, dispatch_unsettled: unsettledStem || null };
}

// A failed or demoted run reopening a complete run_tests is a reentry (#3143).
const REOPEN_OPTS = Object.freeze({ origin: "run-tests-record", reentry: { cause: "reset", prefix: "run-tests-record" } });

function recordFailedExit(r) {
  markStep(r.sessionId, "run_tests", "pending", {
    last_run_failed: true,
    last_exit_code: r.exitCode,
    contract_absent: r.contractAbsent,
    trigger_command: r.triggerCommand,
    run_outcome: r.runOutcome,
    ...residualAnnotations(r),
    unrunnable_runtimes: null,
    unrunnable_missing_files: null,
    ...RUN_TOMBSTONES,
    ...partsField(r),
    ...sourceFields(r.source, r.unsettledStem),
  }, REOPEN_OPTS);
  return null;
}

// Returns the diagnostic { head, detail }; nothing reads it back as a judgement input.
// Exit 77 is "nothing passed" (all skipped or unrunnable), not a failure, so it demotes here.
function recordDemotion(r) {
  markStep(r.sessionId, "run_tests", "pending", {
    last_run_failed: false,
    ...(r.exitCode === 77 ? { last_exit_code: 77 } : {}),
    contract_absent: r.contractAbsent,
    trigger_command: r.triggerCommand,
    run_outcome: r.runOutcome,
    ...residualAnnotations(r),
    unrunnable_runtimes: r.reason === "contract-unrunnable" ? r.unrunnableRuntimes : null,
    unrunnable_missing_files: r.reason === "contract-unrunnable" ? r.unrunnableMissingFiles : null,
    ...RUN_TOMBSTONES,
    ...partsField(r),
    ...sourceFields(r.source, r.unsettledStem),
  }, REOPEN_OPTS);
  return demotionMessage(r.reason, r.contract, r.factors);
}

// The PR #1165 guard: complete only once write_tests is complete or skipped.
function recordPass(r) {
  const state = readState(r.sessionId);
  const wt = state && state.steps && state.steps.write_tests ? state.steps.write_tests.status : undefined;
  if (wt !== "complete" && wt !== "skipped") return null;
  // Null annotations are tombstones (#1733); the origin marks pattern detection (#1794).
  markStep(r.sessionId, "run_tests", "complete", {
    last_run_failed: null,
    last_exit_code: null,
    contract_absent: null,
    trigger_command: null,
    run_outcome: "pass",
    failing_tests: null,
    failing_test_exits: null,
    unrunnable_count: null,
    unrunnable_runtimes: null,
    unrunnable_missing_files: null,
    hit_count: null,
    hit_summary: null,
    unrunnable_tests: null,
    run_parts_open: null,
    ...RUN_TOMBSTONES,
    completion_basis: basisOf(acceptsOf(r) || []),
    ...partsField(r),
    ...sourceFields(r.source, null),
  }, { origin: "workflow-run-tests-auto-detect" });
  return null;
}

// A dispatch is in flight: no earlier result may stand for it until its outcome lands.
// message (dispatchUnsettledMessage) replaces the default one when the caller names the stems.
function recordUnsettled({ sessionId, stem, triggerCommand, message }) {
  const shown = recordDemotion({
    sessionId,
    exitCode: null,
    contract: null,
    contractAbsent: null,
    triggerCommand,
    runOutcome: null,
    failingTests: null,
    unrunnableCount: null,
    unrunnableRuntimes: null,
    unrunnableMissingFiles: null,
    hitCount: null,
    hitSummary: null,
    source: null,
    unsettledStem: stem,
    reason: "dispatch-unsettled",
  });
  return message || shown;
}

// Only a current-shape contract can say how many selected tests never ran: a legacy one
// counted a missing runtime as SKIP. bin/run-tests-baseline reads the count.
function unrunnableCountOf(input, contract) {
  const readable = input.ambiguous !== true && input.attributed === true && contract !== null;
  return readable && contract.shape === "current" ? contract.unrunnable : null;
}

function hitCountOf(input, contract) {
  const readable = input.ambiguous !== true && input.attributed === true && contract !== null;
  if (!readable) return null;
  return Number.isInteger(contract.hits) ? contract.hits : 0;
}

// A late run that added nothing: its part is kept for a later merge, the verdict and the accepts stay.
function recordPartOnly(r) {
  appendEvents(r.sessionId, () => [{ kind: "step_annotation", step: "run_tests", key: "run_parts", value: r.runParts,
    provenance: "observed", origin: "run-tests-record" }]);
  return null;
}

// `unsettledStem` blocks completion: while a dispatch is unsettled a run may take run_tests
// away, never grant it, and records no observation that could stand for that dispatch.
function recordObservation(r) {
  const input = r.outcomeInput || {};
  const contract = input.contract === undefined ? null : input.contract;
  const unsettledStem = r.unsettledStem || null;
  const settled = unsettledStem === null;
  const base = {
    sessionId: r.sessionId,
    exitCode: r.exitCode,
    contract,
    triggerCommand: r.triggerCommand,
    runOutcome: settled ? resolveRunOutcome(input) : null,
    failingTests: settled && r.failingTests !== undefined ? r.failingTests : null,
    unrunnableCount: settled ? unrunnableCountOf(input, contract) : null,
    unrunnableRuntimes: r.unrunnableRuntimes === undefined ? null : r.unrunnableRuntimes,
    unrunnableMissingFiles: r.unrunnableMissingFiles === undefined ? null : r.unrunnableMissingFiles,
    hitCount: settled ? hitCountOf(input, contract) : null,
    hitSummary: boundHits(r.hitSummary, r.part && r.part.root),
    source: r.source || null,
    unsettledStem,
    contractAbsent: r.contractAbsent === undefined ? contract === null : r.contractAbsent,
  };
  base.failingExits = base.failingTests !== null && r.failingExits ? r.failingExits : null;
  const green = r.exitCode === 0 && isGreen(input, contract);
  const parts = settled && r.part ? applyRunParts(base, r.part, input, green) : { open: false };
  if (parts.unchanged) return recordPartOnly(base);
  if (r.exitCode !== 0 && r.exitCode !== 77) return recordFailedExit(base);
  if (!settled) return recordDemotion(Object.assign(base, { reason: "dispatch-unsettled" }));
  if (parts.coversUnrunnable) return recordPass(base);
  if (green && parts.open) {
    return recordDemotion(Object.assign(base, { reason: "run-parts-open" }));
  }
  if (!green) {
    const reason = r.reason || demotionReason({
      hasProvenance: true,
      ambiguous: input.ambiguous === true,
      attributed: input.attributed === true,
      contract,
      contractMiss: null,
      vetoed: input.vetoed === true,
      workerStatus: input.workerStatus === undefined ? null : input.workerStatus,
    });
    return recordDemotion(Object.assign(base, { reason }));
  }
  return recordPass(base);
}

const isEmpty = (v) => v === 0 || (v !== null && typeof v === "object" && Object.keys(v).length === 0);

// recordUnrun({sessionId, root, tests, mode}) -> the id of the record: the selected tests of a split dispatch
// that no run has dealt with yet (#3331), written by the run-tests driver before it dispatches. mode: "replace" | "add".
// No run is recorded, so a pending step keeps the verdict and the source of its last run. Throws when nothing was written.
function recordUnrun({ sessionId, root, tests, mode }) {
  return withStateLock(sessionId, () => {
    const entry = runTestsEntry(sessionId) || {};
    const { present, list } = currentAccepts(entry);
    const hasParts = Array.isArray(entry.run_parts) && entry.run_parts.length > 0;
    const before = hasParts || mergeParts(partsOf(entry), []).open ? partsOf(entry) : [];
    const id = crypto.randomUUID();
    const parts = withUnrun(before, { id, root, tests, mode });
    // A value the last run could not read stays null unless a part has something to say.
    const left = Object.entries(residualAnnotations(mergeParts(parts, list)))
      .map(([key, value]) => [key, isEmpty(value) && (entry[key] ?? null) === null ? null : value]);
    markStep(sessionId, "run_tests", "pending", {
      ...(entry.status === "complete" ? { ...RUN_TOMBSTONES, run_outcome: null } : {}),
      ...Object.fromEntries(left),
      run_parts: parts,
      ...(present || list.length > 0 ? { failure_accepts: list } : {}),
    }, REOPEN_OPTS);
    return id;
  });
}

// -> the { head, detail } diagnostic to surface, or null. The gate holds only the state write;
// the risk stamp still follows a failed exit (#2430: a red suite outside the red-expected
// steps is a handoff risk; never throws).
function recordRun(r) {
  const failedExit = r.exitCode !== 0 && r.exitCode !== 77;
  const held = holdsCompleteRunTests(r);
  const message = held ? heldMessage(failedExit) : recordObservation(r);
  if (failedExit && r.stampRisk === true) stampTestFailureRisk(r.sessionId);
  // The dispatch-unsettled demotion names every unsettled stem and how to settle them (#3119).
  if (!held && !failedExit && r.unsettledStem && Array.isArray(r.unsettledStems) && r.unsettledStems.length > 0) {
    return dispatchUnsettledMessage(r.unsettledStems);
  }
  return message;
}

module.exports = { RUN_TOMBSTONES, recordRun, recordUnsettled, recordUnrun };
