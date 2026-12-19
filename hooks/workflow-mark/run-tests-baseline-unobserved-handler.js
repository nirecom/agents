"use strict";
// Issue #3067 — WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED.
//
//   echo "<<WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED: step=run_tests kind=run-tests-baseline-unobserved[ over-limit] <reason>>>"
// Completes a run_tests whose only blockers are rows the base could not observe (approvable list:
// bin/workflow/lib/run-tests-baseline-evidence/disposition.js), bound to the HEAD the baseline
// classified; check and write share one appendEvents builder. The commit gate re-checks HEAD.

const path = require("path");
const { spawnSync } = require("child_process");
const { RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ, RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE } =
  require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { sanitizeLine } = require("../lib/output-sanitize");
const { normalizeCwd } = require("../lib/path-normalize");
const { ACCEPT_KIND, approvalEvents } = require(path.join(
  __dirname, "..", "..", "bin", "workflow", "lib", "run-tests-baseline-evidence", "approval"));
const { judge, reasonText } = require("../workflow-state/reentry/exit-applicability");
const { acceptGate, parseAcceptReason, acceptSentinelHint, stampOverLimit } =
  require("../workflow-state/reentry/accept-gate");

const LABEL = "RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED";
const ORIGIN = "workflow-mark-run-tests-baseline-unobserved";
const HINT = acceptSentinelHint(ACCEPT_KIND, "run_tests");

// The Bash call's cwd wins over the resolved session cwd, as in the commit gate's repoDir.
function currentHead(toolCwd, repoCwd) {
  const dir = normalizeCwd(toolCwd) || repoCwd;
  if (!dir) return null;
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "--quiet", "HEAD"],
    { encoding: "utf8", timeout: 2000, windowsHide: true });
  const out = r.status === 0 ? String(r.stdout || "").trim() : "";
  return out === "" ? null : out;
}

// acceptGate runs before approvalRejection, so a bad reason is refused for the reason (#3262).
function accept(sessionId, reason, head) {
  const verdict = { why: "state was not examined", count: 0 };
  appendEvents(sessionId, (_events, current) => {
    const gate = acceptGate(_events, { step: "run_tests", kind: ACCEPT_KIND, reason });
    if (gate.error) {
      verdict.why = gate.error;
      return [];
    }
    const entry = (current && current.steps && current.steps.run_tests) || null;
    // #3267 S2b backstop: the guard's judgment (its rule is approvalRejection, so the text is unchanged).
    const v = judge({ step: "run_tests", kind: ACCEPT_KIND, view: current, events: _events, probe: { head },
      sid: sessionId, overLimit: (parseAcceptReason(reason) || {}).overLimit === true });
    verdict.why = v.applicable ? null : reasonText(v.reason);
    if (verdict.why !== null) return [];
    const events = approvalEvents(entry, sanitizeLine(gate.display), ORIGIN);
    verdict.count = events.find((e) => e.key === "baseline_unobserved_accept").value.tests.length;
    return stampOverLimit(events, gate);
  });
  return verdict;
}

function handle(ctx) {
  const { cmd, sessionId, repoCwd, toolCwd, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_RE_DQ);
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
    const head = currentHead(toolCwd, repoCwd);
    if (head === null) {
      pushUnapplied(`workflow-mark: ${LABEL} rejected — HEAD of the session's worktree cannot be read; state unchanged.`);
      return true;
    }
    try {
      const v = accept(sessionId, m[1], head);
      if (v.why !== null) {
        pushUnapplied(`workflow-mark: ${LABEL} rejected — ${v.why}; state unchanged.`);
        return true;
      }
      pushMessage(
        `[workflow] ${LABEL}: run_tests complete with ${v.count} failing test(s) approved without a base ` +
          `observation at HEAD ${head.slice(0, 7)}. A commit after HEAD moves needs a new approval; ` +
          "the Final Report and PR body must say so."
      );
    } catch (e) {
      pushUnapplied(`workflow-mark: failed to write state — ${e.message}. ${LABEL} NOT recorded.`);
    }
    return true;
  }
  if (RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED_LOOKSLIKE_RE.test(cmd)) {
    pushUnapplied(
      `workflow-mark: malformed WORKFLOW_${LABEL} — the payload must not contain ( ) ; | & > or a backtick. ${HINT}.`
    );
    return true;
  }
  return false;
}

module.exports = { handle };
