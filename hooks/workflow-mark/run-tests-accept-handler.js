"use strict";
// Issue #2501 D5-7 — WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED.
//
//   echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: step=run_tests kind=run-tests-unrunnable[ over-limit] <reason>>>"
// Accepts what holds run_tests pending, once acceptGate (#3262) passes the reason: the open failures when the
// baseline classification leaves block rows alone (#3093, bound to their scope and digest), otherwise the
// UNRUNNABLE tests when nothing else is open. The step completes when nothing is left, else stays pending with
// the accept recorded (#3115). The verdict is read from the recorded annotations (CPR-SSOT), never from stdout;
// check and write share one appendEvents builder so a newer run cannot slip in between. How long an accept
// holds: docs/architecture/claude-code/test-result-contract/partial-rerun.md.

const path = require("path");
const { RUN_TESTS_UNRUNNABLE_ACCEPTED_RE_DQ, RUN_TESTS_UNRUNNABLE_ACCEPTED_LOOKSLIKE_RE } =
  require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { missingRuntimes } = require("../lib/run-tests-completion-note");
const { lacksTestFile } = require("../lib/test-result-lists");
const { openState } = require("../workflow-run-tests/part-merge");
const { currentAccepts, unrunnableAccepts } = require("../workflow-run-tests/accept-record");
const { residualOf, partsOf, lastSeqOf } = require("../workflow-run-tests/apply-parts");
const { factorText } = require("../workflow-run-tests/open-factors");
const EVIDENCE = path.join(__dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence");
const { blockAcceptRejection, blockRowsOf } = require(path.join(EVIDENCE, "approval"));
const { acceptRows, settlement } = require(path.join(EVIDENCE, "accept-carry"));

const { acceptGate, parseAcceptReason, acceptSentinelHint, stampOverLimit } = require("../workflow-state/reentry/accept-gate");

const LABEL = "RUN_TESTS_UNRUNNABLE_ACCEPTED";
const ORIGIN = "workflow-mark-run-tests-accept";
const ACCEPT_KIND = "run-tests-unrunnable";
const HINT = acceptSentinelHint(ACCEPT_KIND, "run_tests");

// Open failures of any part count (#3115); a failing run that named none is still a failing run.
const isFailing = (entry) => (Array.isArray(entry.failing_tests) && entry.failing_tests.length > 0)
  || entry.last_run_failed === true || entry.run_outcome === "fail";

const UNRUNNABLE_FACTORS = ["unrunnable", "unrunnable-unlisted"];

// Why the UNRUNNABLE tests cannot be accepted, null when they can, undefined when the latest run only counted
// some of them: entry.unrunnable_missing_files then speaks for that run, and for no earlier one.
function listedRejection(entry, factors) {
  const listed = factors.filter((f) => f.kind === "unrunnable");
  const noFile = listed.filter((f) => lacksTestFile(f.missing));
  if (noFile.length > 0) {
    return `${noFile.length} of ${listed.length} UNRUNNABLE test(s) are missing test files (${noFile.map((f) => f.path).join(", ")}) — ` +
      "fix the test path(s) and re-run /run-tests; only a missing runtime can be accepted";
  }
  const unlisted = factors.filter((f) => f.kind === "unrunnable-unlisted");
  const earlier = unlisted.filter((f) => f.seq !== lastSeqOf(entry));
  if (earlier.length > 0) {
    return `an earlier run did not say which tests were UNRUNNABLE or what they lacked, so it cannot be accepted: ${factorText(earlier)}`;
  }
  return unlisted.length === 0 && listed.length > 0 ? null : undefined;
}

// Why `entry` cannot be accepted, or null when it can. Order: settled, failed, unread, legacy, other factors.
// Open failures are accepted only when their baseline classification leaves block rows alone (#3093 S9).
function rejection(entry, ctx) {
  if (!entry) return "no /run-tests run is recorded (no RUN_CONTRACT to accept)";
  if (entry.status !== "pending") return `run_tests is already ${entry.status} — nothing pending to accept`;
  if (isFailing(entry)) {
    const why = blockAcceptRejection({ sessionId: (ctx || {}).sid, entry });
    return why === null ? null : `the run reported FAIL>0 and its failures are not all block rows: ${why}`;
  }
  if (entry.contract_absent === true) return "the run left no trusted RUN_CONTRACT — re-run /run-tests";
  if ((entry.run_outcome ?? null) === null && (entry.unrunnable_count ?? null) === null) {
    return "a legacy 4-field RUN_CONTRACT cannot prove UNRUNNABLE=0 — rebase onto main and re-run /run-tests";
  }
  const { factors } = residualOf(entry, currentAccepts(entry).list);
  const others = factors.filter((f) => !UNRUNNABLE_FACTORS.includes(f.kind));
  if (others.length > 0) return `run_tests waits for more than UNRUNNABLE tests: ${factorText(others)}`;
  const listed = listedRejection(entry, factors);
  if (listed !== undefined) return listed;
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
  return `run_tests is not pending on contract-unrunnable (run_outcome=${entry.run_outcome || "none"})`;
}

function annotation(key, value) {
  return { kind: "step_annotation", step: "run_tests", key, value, provenance: "declared", origin: ORIGIN };
}

// The accepts once the user's reason is applied to the open failures, or else to the UNRUNNABLE tests.
function acceptedList(entry, held, reason) {
  if (isFailing(entry)) {
    return acceptRows(entry, entry.baseline_classification.entries, { reason, note: entry.baseline_note });
  }
  return held.concat(unrunnableAccepts(openState(partsOf(entry), held), {
    reason, runtimes: entry.unrunnable_runtimes, atPart: lastSeqOf(entry),
  }));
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
    const display = sanitizeLine(gate.display);
    const held = currentAccepts(entry).list;
    const list = acceptedList(entry, held, display);
    verdict.runtimes = missingRuntimes(list.filter((a) => a.kind === "unrunnable" && !held.includes(a)));
    const settled = settlement(entry, list);
    verdict.remaining = settled.remaining;
    return stampOverLimit([
      ...Object.entries(settled.annotations).map(([key, value]) => annotation(key, value)),
      ...(verdict.blockRows ? [annotation("baseline_block_accept", verdict.blockRows)] : []),
      annotation("unrunnable_accept_reason", display),
      ...(settled.open ? [] : [{ kind: "step_status", step: "run_tests", status: "complete", provenance: "declared", origin: ORIGIN }]),
    ], gate);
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
      if (v.remaining.length > 0) {
        pushMessage(`[workflow] ${LABEL}: the accept is recorded, and run_tests stays pending on:\n${v.remaining.join("\n")}`);
        return true;
      }
      if (v.blockRows) {
        pushMessage(`[workflow] ${LABEL}: run_tests complete with ${v.blockRows.length} failing test(s) accepted as ` +
          "block rows; the commit gate re-checks their diff scope and digest. The Final Report and PR body must say so.");
        return true;
      }
      pushMessage(
        `[workflow] ${LABEL}: run_tests complete with ${v.entry.unrunnable_count} UNRUNNABLE test(s) ` +
          `(missing runtimes: ${v.runtimes || "unknown"}). The Final Report and PR body must say so.`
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
