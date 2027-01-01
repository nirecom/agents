"use strict";
// hooks/workflow-run-tests/open-factors.js — what each open factor of run_tests (part-merge.js) is and how to
// close it (#3115). The one place for that wording: the demotion message, the judgment, the accept and
// rerun-list all print it.

const { acceptSentinelHint } = require("../workflow-state/reentry/accept-gate");
const { lacksTestFile } = require("../lib/test-result-lists");

const RESET_EXIT = "run the full suite, or reset the step with `echo \"<<WORKFLOW_RESET_FROM_run_tests: {reason}>>\"`; " +
  "the reset also deletes the record of every known failure, so get the user's approval before using it";
const ANY_TEST_EXIT = "run /run-tests once with at least one existing test in `test_args`";
const RERUN_EXIT = "rerun that test";
const MAX_SHOWN = 10;

const named = (selection) => Array.isArray(selection) ? selection.join(", ") : "a run whose tests are not known";
// Only a full run or a reset closes these: no partial run can show which test they came from.
const needsFullRun = (f) => f.kind === "hit-unlisted" || f.kind === "truncated" || (f.kind === "unknown" && f.enumerated !== true)
  || (f.kind === "unrunnable-unlisted" && !Array.isArray(f.selection));

function whatOf(f) {
  switch (f.kind) {
    case "failure": return `${f.path} failed`;
    case "hit": return `${f.path} left a HIT`;
    case "hit-unlisted": return `${f.count} HIT(s) name no test`;
    case "unrunnable": return `${f.path} is UNRUNNABLE (missing: ${f.missing})`;
    case "unrunnable-unlisted": return `${f.count} selected test(s) were UNRUNNABLE and are not named in the result of ${named(f.selection)}`;
    case "unknown": return f.enumerated === true
      ? "an earlier run could not prove which tests it ran (unknown selection)"
      : "an earlier run could not name all of its failures (unknown selection)";
    case "unrun": return `${f.path} has not been run yet`;
    default: return "earlier runs with open results left the window (truncated)";
  }
}

function exitOf(f) {
  if (needsFullRun(f)) return RESET_EXIT;
  switch (f.kind) {
    case "failure": return `${RERUN_EXIT}; if it fails again, run bin/run-tests-baseline; if its file was removed, ${ANY_TEST_EXIT}`;
    case "hit": return `${RERUN_EXIT}; if its file was removed, ${RESET_EXIT}`;
    case "unknown": return `close every failure that is left, then ${ANY_TEST_EXIT}; that run must be green`;
    // The accept is offered for the rerun only: this record may sit beside a run_outcome the accept refuses.
    case "unrunnable-unlisted": return "rerun those tests; if the rerun ends UNRUNNABLE for a runtime only, install it and rerun, " +
      `or accept that rerun: ${acceptSentinelHint("run-tests-unrunnable", "run_tests")}`;
    case "unrun": return "run that test; if every run of it ends in a timeout, fix it or raise `timeout_seconds`; " +
      `if its file was removed, ${ANY_TEST_EXIT}; or select the tests again from the start of /run-tests`;
    default: return lacksTestFile(f.missing)
      ? `fix the test path and rerun (a missing test file cannot be accepted); if the test was removed, ${ANY_TEST_EXIT}`
      : `install the runtime and rerun, or accept it: ${acceptSentinelHint("run-tests-unrunnable", "run_tests")}`;
  }
}

// factorLines(factors) -> `<what>: <exit>` for each factor.
const factorLines = (factors) => factors.map((f) => `${whatOf(f)}: ${exitOf(f)}`);

// factorText(factors) -> the factors grouped by exit as one paragraph, long lists cut.
function factorText(factors) {
  const byExit = new Map();
  for (const f of factors) byExit.set(exitOf(f), (byExit.get(exitOf(f)) || []).concat(whatOf(f)));
  return [...byExit].map(([exit, what]) => {
    const more = what.length > MAX_SHOWN ? `, and ${what.length - MAX_SHOWN} more` : "";
    return `${what.slice(0, MAX_SHOWN).join(", ")}${more} -> ${exit}.`;
  }).join(" ");
}

module.exports = { RESET_EXIT, ANY_TEST_EXIT, needsFullRun, factorLines, factorText };
