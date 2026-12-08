"use strict";
// Issue #2501 D5-7 — WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED.
//
//   echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: answer=<seq>>>"
// Completes a run_tests left pending ONLY because selected tests could not run (current
// contract, FAIL=0, UNRUNNABLE>0), once acceptGate (#3249) passes the named human answer. The verdict is read from the annotations
// workflow-run-tests.js recorded (CPR-SSOT), never from stdout; check and write share one
// appendEvents builder so a newer run cannot slip in between. The next run clears the accept.

const { RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ, RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE } =
  require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { UNRUNNABLE_ACCEPT_BASIS } = require("../lib/run-tests-completion-note");

const { acceptGate, parseAnswerRef, answerRefHint, usedEventOf } = require("../workflow-state/reentry/accept-gate");

const LABEL = "RUN_TESTS_UNRUNNABLE_ACCEPTED";
const ORIGIN = "workflow-mark-run-tests-accept";
const ACCEPT_KIND = "run-tests-unrunnable";
const FORM = "echo \"<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: answer=<seq>>>\"";

// Why `entry` cannot be accepted, or null when it can. Order: settled, failed, unread, legacy.
function rejection(entry) {
  if (!entry) return "no /run-tests run is recorded (no RUN_CONTRACT to accept)";
  if (entry.status !== "pending") return `run_tests is already ${entry.status} — nothing pending to accept`;
  if (entry.last_run_failed === true || entry.run_outcome === "fail") {
    return "the run reported FAIL>0 — a failing test is a code defect, not an unrunnable runtime";
  }
  if (entry.contract_absent === true) return "the run left no trusted RUN_CONTRACT — re-run /run-tests";
  const count = entry.unrunnable_count;
  if (entry.run_outcome === "unrunnable" && Number.isInteger(count) && count > 0) {
    // A state recorded before #2646 has no count: it reads as 0 missing files.
    const m = entry.unrunnable_missing_files;
    if (Number.isInteger(m) && m > 0) {
      return `${m} of ${count} UNRUNNABLE test(s) are missing test files (not missing runtimes) — ` +
        "fix the test path(s) and re-run /run-tests; only a missing-runtime run can be accepted";
    }
    return null;
  }
  if (entry.run_outcome === null || entry.run_outcome === undefined) {
    if (entry.unrunnable_count === null || entry.unrunnable_count === undefined) {
      return "a legacy 4-field RUN_CONTRACT cannot prove UNRUNNABLE=0 — rebase onto main and re-run /run-tests";
    }
  }
  return `run_tests is not pending on contract-unrunnable (run_outcome=${entry.run_outcome || "none"})`;
}

function annotation(key, value) {
  return { kind: "step_annotation", step: "run_tests", key, value, provenance: "declared", origin: ORIGIN };
}

function accept(sessionId, answerSeq) {
  const verdict = { why: "state was not examined", entry: null };
  appendEvents(sessionId, (_events, current) => {
    const gate = acceptGate(_events, { step: "run_tests", accept: ACCEPT_KIND, answerSeq });
    if (gate.error) {
      verdict.why = gate.error;
      return [];
    }
    const entry = (current && current.steps && current.steps.run_tests) || null;
    verdict.why = rejection(entry);
    verdict.entry = entry;
    if (verdict.why !== null) return [];
    return [
      annotation("completion_basis", UNRUNNABLE_ACCEPT_BASIS),
      annotation("unrunnable_accept_reason", sanitizeLine(gate.display)),
      { kind: "step_status", step: "run_tests", status: "complete", provenance: "declared", origin: ORIGIN },
      usedEventOf(gate, ORIGIN),
    ];
  });
  return verdict;
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ);
  if (m) {
    const answerSeq = parseAnswerRef(m[1]);
    if (answerSeq === null) {
      pushUnapplied(`workflow-mark: ${LABEL} rejected — the field must be exactly answer=<seq> of a human accept answer; ` +
        `state unchanged. ${answerRefHint("run_tests", ACCEPT_KIND)}. Form: ${FORM}`);
      return true;
    }
    if (!sessionId) {
      pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
      return true;
    }
    try {
      const v = accept(sessionId, answerSeq);
      if (v.why !== null) {
        pushUnapplied(`workflow-mark: ${LABEL} rejected — ${v.why}; state unchanged.`);
        return true;
      }
      const runtimes = v.entry.unrunnable_runtimes || "unknown";
      pushMessage(
        `[workflow] ${LABEL}: run_tests complete with ${v.entry.unrunnable_count} UNRUNNABLE test(s) ` +
          `(missing runtimes: ${runtimes}). The Final Report and PR body must say so.`
      );
    } catch (e) {
      pushUnapplied(`workflow-mark: failed to write state — ${e.message}. ${LABEL} NOT recorded.`);
    }
    return true;
  }
  if (RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      `workflow-mark: malformed WORKFLOW_${LABEL} — expected: ${FORM}; the payload must not contain ( ) ; | & > or a backtick. ` +
        `${answerRefHint("run_tests", ACCEPT_KIND)}.`
    );
    return true;
  }
  return false;
}

module.exports = { handle, rejection };
