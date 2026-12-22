"use strict";
// Issue #2501 D5-7 — WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED.
//
//   echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable[ over-limit] <reason>>>"
// Completes a run_tests left pending ONLY because selected tests could not run (current
// contract, FAIL=0, UNRUNNABLE>0), or a failing run whose baseline classification leaves block rows
// alone (#3093, bound to their scope and digest), once acceptGate (#3262) passes the reason. The verdict is read from the annotations
// workflow-run-tests.js recorded (CPR-SSOT), never from stdout; check and write share one
// appendEvents builder so a newer run cannot slip in between. The next run clears the accept.

const path = require("path");
const { RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ, RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE } =
  require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { UNRUNNABLE_ACCEPT_BASIS, BASELINE_BLOCK_ACCEPT_BASIS } = require("../lib/run-tests-completion-note");
const { blockAcceptRejection, blockRowsOf } = require(path.join(
  __dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "approval"));

const { acceptGate, parseAcceptReason, acceptSentinelHint, stampOverLimit } = require("../workflow-state/reentry/accept-gate");

const LABEL = "RUN_TESTS_UNRUNNABLE_ACCEPTED";
const ORIGIN = "workflow-mark-run-tests-accept";
const ACCEPT_KIND = "run-tests-unrunnable";
const HINT = acceptSentinelHint(ACCEPT_KIND, "run_tests");

const isFailing = (entry) => entry.last_run_failed === true || entry.run_outcome === "fail";

// Why `entry` cannot be accepted, or null when it can. Order: settled, failed, unread, legacy.
// A failing run is accepted only when its baseline classification leaves block rows alone (#3093 S9).
function rejection(entry, ctx) {
  if (!entry) return "no /run-tests run is recorded (no RUN_CONTRACT to accept)";
  if (entry.status !== "pending") return `run_tests is already ${entry.status} — nothing pending to accept`;
  if (isFailing(entry)) {
    const why = blockAcceptRejection({ sessionId: (ctx || {}).sid, entry });
    return why === null ? null : `the run reported FAIL>0 and its failures are not all block rows: ${why}`;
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

function accept(sessionId, reason) {
  const verdict = { why: "state was not examined", entry: null };
  appendEvents(sessionId, (_events, current) => {
    const gate = acceptGate(_events, { step: "run_tests", kind: ACCEPT_KIND, reason });
    if (gate.error) {
      verdict.why = gate.error;
      return [];
    }
    const entry = (current && current.steps && current.steps.run_tests) || null;
    // #3267 S2b backstop: the guard's judgment (its rule is rejection() above, so the text is unchanged).
    const { judge, reasonText } = require("../workflow-state/reentry/exit-applicability");
    const v = judge({ step: "run_tests", kind: ACCEPT_KIND, view: current, events: _events,
      sid: sessionId, overLimit: (parseAcceptReason(reason) || {}).overLimit === true });
    verdict.why = v.applicable ? null : reasonText(v.reason);
    verdict.entry = entry;
    if (verdict.why !== null) return [];
    verdict.blockRows = isFailing(entry) ? blockRowsOf(entry) : null;
    // run_outcome "pass" on a block accept: a failing value would make write-code-resume reopen write_code.
    const basis = verdict.blockRows
      ? [annotation("run_outcome", "pass"), annotation("completion_basis", BASELINE_BLOCK_ACCEPT_BASIS),
        annotation("baseline_block_accept", verdict.blockRows)]
      : [annotation("completion_basis", UNRUNNABLE_ACCEPT_BASIS)];
    return stampOverLimit(basis.concat([
      annotation("unrunnable_accept_reason", sanitizeLine(gate.display)),
      { kind: "step_status", step: "run_tests", status: "complete", provenance: "declared", origin: ORIGIN },
    ]), gate);
  });
  return verdict;
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ);
  if (m) {
    if (parseAcceptReason(m[1]) === null) {
      pushUnapplied(`workflow-mark: ${LABEL} rejected — the reason must be \`step=run_tests kind=${ACCEPT_KIND} <reason>\` ` +
        `(add over-limit when run_tests is at its reentry limit); state unchanged. ${HINT}.`);
      return true;
    }
    if (!sessionId) {
      pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
      return true;
    }
    try {
      const v = accept(sessionId, m[1]);
      if (v.why !== null) {
        pushUnapplied(`workflow-mark: ${LABEL} rejected — ${v.why}; state unchanged.`);
        return true;
      }
      if (v.blockRows) {
        pushMessage(`[workflow] ${LABEL}: run_tests complete with ${v.blockRows.length} failing test(s) accepted as ` +
          "block rows; the commit gate re-checks their diff scope and digest. The Final Report and PR body must say so.");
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
      `workflow-mark: malformed WORKFLOW_${LABEL} — the payload must not contain ( ) ; | & > or a backtick. ${HINT}.`
    );
    return true;
  }
  return false;
}

module.exports = { handle, rejection };
