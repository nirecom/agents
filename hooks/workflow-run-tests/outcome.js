"use strict";
// The run_tests OUTCOME axis (pass/fail/timeout/runner-error/unrunnable, emit.js's
// renderer vocabulary): "what did the run report?", orthogonal to the complete/pending
// STATUS axis. Decides a value, never writes state, and never reads raw stdout —
// callers hand in judgements or the `log_tail`-stripped header.
// Trust model: docs/architecture/claude-code/settings/hooks.md.

const RUN_OUTCOME_VALUES = ["pass", "fail", "timeout", "runner-error", "unrunnable"];

// Allowlist: a renamed word, a typo, or a value clipped by emit.js reads as NOT-pass.
const WORKER_PASS_STATUS = "pass";

const WORKER_FAILURE_STATUSES = RUN_OUTCOME_VALUES.filter((v) => v !== WORKER_PASS_STATUS);

// The outcomes that name a code defect. "unrunnable" is excluded: a missing runtime is fixed
// by installing it, never by a baseline or a fix.
const FAILING_OUTCOMES = ["fail", "timeout", "runner-error"];

// The single parse site for the veto and the outcome (R7). Line-anchored: an
// indented `  status: pass` is block-scalar text, not a verdict line.
const STATUS_LINE_RE = /^status:[ \t]*(\S+)/m;
const EXIT_CODE_LINE_RE = /^exit_code:[ \t]*(-?\d+)/m;

// -> { status, exitCode }; reports, never judges. exit_code is read only once an
// anchored status line proves a verdict header is present.
function parseWorkerVerdict(header) {
  const text = typeof header === "string" ? header : "";
  const sm = STATUS_LINE_RE.exec(text);
  if (sm === null) return { status: null, exitCode: null };
  const em = EXIT_CODE_LINE_RE.exec(text);
  return {
    status: sm[1].toLowerCase(),
    exitCode: em === null ? null : parseInt(em[1], 10),
  };
}

// The worker's own verdict vetoes a contract computed from its output: on the
// worker route the OS exit code is 0 by construction. Only `pass` with exit 0 (or
// no exit line) is green. Takes parseWorkerVerdict's fields or an outcome record's.
function workerVerdictVetoes(status, exitCode) {
  if (status !== WORKER_PASS_STATUS) return true;
  return exitCode !== null && exitCode !== undefined && exitCode !== 0;
}

// May this RUN_CONTRACT be believed as the run's report of itself? `fail === 0` is
// deliberately not a conjunct, so a trustworthy FAIL>0 report stays distinguishable.
function isContractTrusted(input) {
  const i = input || {};
  const c = i.contract;
  return i.ambiguous !== true
    && i.attributed === true
    && i.vetoed !== true
    && c !== null && c !== undefined
    && c.executed > 0
    && (c.pass + c.fail) > 0;
}

// Green needs a trusted current-shape contract with no failure, no unrunnable test and no hit.
function isGreen(input, contract) {
  return isContractTrusted(input) && contract.shape === "current"
    && contract.fail === 0 && contract.unrunnable === 0 && !(contract.hits > 0);
}

// The one untrusted contract that still names its own verdict: the same emitter
// conditions as isContractTrusted, with no executed test and UNRUNNABLE > 0.
function isNothingRanButUnrunnable(i) {
  const c = i.contract;
  return i.ambiguous !== true
    && i.attributed === true
    && i.vetoed !== true
    && c !== null && c !== undefined
    && c.executed === 0
    && c.fail === 0
    && c.unrunnable > 0
    && !(c.hits > 0);
}

// -> one of RUN_OUTCOME_VALUES, or null (a tombstone: no trustworthy observation).
// An attributed worker failure word wins verbatim; else a trusted contract decides by
// its fail count, then its unrunnable count. A run where nothing executed because
// every selected test was unrunnable says so on either route.
function resolveRunOutcome(input) {
  const i = input || {};
  if (
    i.emitter === "worker-dispatch"
    && i.ambiguous !== true
    && i.attributed === true
    && WORKER_FAILURE_STATUSES.indexOf(i.workerStatus) !== -1
  ) {
    return i.workerStatus;
  }
  // A run that left unattributed hits (#2669) failed, whatever its counts say.
  if (i.ambiguous !== true && i.attributed === true && i.vetoed !== true && i.contract && i.contract.hits > 0) {
    return "fail";
  }
  if (isContractTrusted(i)) {
    if (i.contract.fail > 0) return "fail";
    // A legacy 4-field contract cannot prove UNRUNNABLE=0 (#2501 C3): no pass evidence.
    if (i.contract.shape === "legacy") return null;
    return i.contract.unrunnable > 0 ? "unrunnable" : "pass";
  }
  if (isNothingRanButUnrunnable(i)) return "unrunnable";
  return null;
}

module.exports = {
  RUN_OUTCOME_VALUES,
  WORKER_PASS_STATUS,
  WORKER_FAILURE_STATUSES,
  FAILING_OUTCOMES,
  parseWorkerVerdict,
  workerVerdictVetoes,
  isContractTrusted,
  isGreen,
  resolveRunOutcome,
};
