"use strict";
// lang-check: ignore -- refusal reasons are user-facing Japanese text pinned by tests (#3072).
// preconditions.js — what a run_tests entry must satisfy before a baseline classification can
// complete it. Shared by `record` (run-tests-baseline-evidence.js) and the user approval
// (approval.js, #3067) so both refuse on the same definitions.

const path = require("path");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const { FAILING_OUTCOMES } = require(path.join(SCRIPT_CHECKOUT_ROOT, "hooks", "workflow-run-tests", "outcome.js"));
const NO_LIST = "failing_tests is not a non-empty list";
const HITS_WHY = "the run left unattributed hits (HITS>0); no failure in it can be classified";
// #3072: the classification's 6th column — whether the merge base's run of the test was observed.
// observed: a base result terminated completed; not-observed: a base result terminated otherwise;
// not-run: the base never ran it; unknown: the live base batch failed or was skipped.
const BASE_OBSERVATIONS = ["observed", "not-observed", "not-run", "unknown"];
const LEGACY_OBSERVATION_WHY = "この classification は #3072 より前の形式です。`bin/run-tests-baseline` を再実行すれば直ります";
const UNKNOWN_OBSERVATION_WHY =
  "merge base の観測結果を判定できませんでした（live batch の失敗）。`bin/run-tests-baseline` を再実行すれば直ります";

// Why the recorded entries cannot be approved for their base observation, or null (#3072, fail-closed):
// any row without the column is the pre-#3072 form; an unknown row of an otherwise approvable kind
// needs a re-run. `approvableKind(e)` is disposition's judgment with the observation set aside.
function observationPrecondition(entries, approvableKind) {
  if (entries.some((e) => !e || !BASE_OBSERVATIONS.includes(e.base_observation))) return LEGACY_OBSERVATION_WHY;
  if (entries.some((e) => e.base_observation === "unknown" && approvableKind(e))) return UNKNOWN_OBSERVATION_WHY;
  return null;
}

// The recorded hit_count when it is a positive integer, else 0.
function hitCount(entry) {
  const n = entry ? entry.hit_count : undefined;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

// Failures an earlier part left open are judged whatever the last run said (#3115).
function holdsOpenFailures(entry) {
  const ft = Array.isArray(entry.failing_tests) ? entry.failing_tests : [];
  const open = (Array.isArray(entry.run_parts_open) ? entry.run_parts_open : []).filter((f) => f && f.kind === "failure").map((f) => f.path);
  return ft.length > 0 && open.length === ft.length && ft.every((p) => open.includes(p));
}

// Why the entry cannot be baseline-classified, or null when it can.
function failingPrecondition(entry) {
  if (!entry) return "run_tests has no state entry";
  if (entry.status !== "pending") return `run_tests status is ${entry.status}, not pending`;
  if (hitCount(entry) > 0) return HITS_WHY;
  const ft = entry.failing_tests;
  if (!FAILING_OUTCOMES.includes(entry.run_outcome) && !holdsOpenFailures(entry)) return "run_outcome is not a failing value";
  if (!Array.isArray(ft) || ft.length === 0) return NO_LIST;
  if (!ft.every((p) => typeof p === "string" && p !== "")) return "failing_tests holds a non-path entry";
  return null;
}

function settlement() {
  return require(path.join(__dirname, "..", "..", "..", "..", "hooks", "workflow-state", "dispatch-settlement"));
}

// #2544: the failing list may come from a dispatch outcome. It stands only while no
// test-runner dispatch is unsettled (#3063: any of them) and its outcome is unchanged.
function dispatchPrecondition(sessionId, entry) {
  const s = settlement();
  const { unsettled, reason } = s.listUnsettled({ sessionId });
  if (reason) return reason;
  const stems = unsettled.filter((u) => u.worker === "test-runner").map((u) => u.stem);
  if (stems.length > 0) return `a test-runner dispatch has not settled: ${stems.join(", ")}`;
  const source = entry.outcome_source;
  if (source === null || source === undefined) return null;
  if (s.outcomeSourceStatus({ sessionId, source }) !== "match") return "outcome source changed or missing";
  // #3119: a dispatch that may not grant completion (late, or dispatched before a settlement).
  if (!s.isGrantable({ sessionId, worker: "test-runner", stem: source.stem })) {
    return `the recorded outcome comes from a dispatch that cannot complete run_tests: ${source.stem}; re-run /run-tests`;
  }
  return null;
}

// A counted UNRUNNABLE stays open beside the accepted failures (#3115); a run that recorded no count may hide one.
function unrunnablePrecondition(entry) {
  return Number.isInteger(entry.unrunnable_count) ? null : "the failing run recorded no unrunnable_count; re-run /run-tests";
}

// Set cover by path identity: duplicates never stand in for an omitted path.
function coverStatus(failingTests, entries) {
  const want = new Set(failingTests);
  const have = new Set(entries.map((e) => e.path));
  const missing = [...want].filter((p) => !have.has(p));
  const foreign = [...have].filter((p) => !want.has(p));
  return { covered: missing.length === 0 && foreign.length === 0, missing, foreign };
}

module.exports = {
  FAILING_OUTCOMES, NO_LIST, HITS_WHY, BASE_OBSERVATIONS, LEGACY_OBSERVATION_WHY, UNKNOWN_OBSERVATION_WHY,
  hitCount, failingPrecondition, dispatchPrecondition, unrunnablePrecondition, coverStatus, observationPrecondition,
};
