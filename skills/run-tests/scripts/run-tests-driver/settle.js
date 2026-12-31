"use strict";
// What follows a test-runner status, or an exit of bin/run-tests-baseline. Only a pass, or the baseline
// itself, completes run_tests.

const F = require("../../../../bin/lib/skill-driver/frame");
const { acceptSentinelHint } = require("../../../../hooks/workflow-state/reentry/accept-gate");
const { PENDING } = require("./select");

const { step, run, tool, need } = F;
const NO_OUTCOME = ["absent", "untrusted", "scan-failed"];
const OUTCOMES = ["pass", "fail", "timeout", "runner-error", "unrunnable", "skip", ...NO_OUTCOME];
const BASELINE_FLAGS = "Give that Bash call timeout 600000. Its non-zero exit is its result, not a reason to stop.";
const SURFACE = "Show the user summary, failing_tests and log_tail.";
const HELD = "When run_tests is held at its reentry limit, next-step prints the exits that apply (docs/architecture/claude-code/accept-sentinel-gate.md).";
const TELL = "Tell the user which tests inherited their class from an earlier base (preexisting-inherited), and that causes accepted without baseline proof reach the PR body as one `Unverified tests:` line. Never use an OFF sentinel for this.";
const accept = () => `${acceptSentinelHint("run-tests-unrunnable", "run_tests")}.`;

// mayBeSettled(sid) -> true when run_tests is complete, or its verdict waits for a dispatch the next Bash call
// takes in: an accept of an earlier run can cover this result, and the pending sentinel would undo it (#3115).
function mayBeSettled(sid) {
  try {
    const { readState } = require("../../../../hooks/workflow-state/state-io");
    const { listUnconsumed } = require("../../../../hooks/workflow-state/dispatch-settlement");
    const entry = readState(sid)?.steps?.run_tests;
    return Boolean(entry) && (entry.status === "complete" || listUnconsumed({ sessionId: sid, worker: "test-runner" }).stems.length > 0);
  } catch {
    return false;
  }
}

const pendingUnlessSettled = (c) => (mayBeSettled(c.sid) ? [
  run(tool("bin/workflow/next-step", "--next")),
  step("The accepts of an earlier run can cover this result. When next-step returns a later step, follow its ACTION, skip the lines below, and neither mark run_tests pending nor ask for the accept again."),
  step("When run_tests is still the current step, carry out the lines below instead of its ACTION."),
] : [run(PENDING)]);

function dispatched(c) {
  const s = c.load();
  need(["dispatched", "settled"].includes(s.phase), "no test run was dispatched; begin again at --at start");
  return s;
}

const baselineCall = (c, s) => run(tool("bin/run-tests-baseline", { "--session": c.sid, "--worktree": s.cwd }));
const toBaseline = (c) => c.then("baseline", "--result <its exit code>", "Whatever it exits with, run");

function settle(c) {
  const s = dispatched(c);
  if (c.result === "pass") {
    return c.answer("run", [run(tool("bin/workflow/next-step", "--advance", "--step", "run_tests", "--complete", "--next")),
      step("Follow the ACTION, NEXT_SKILL and NEXT_HINT it returns."),
      step(`When it refuses with run-evidence-ingest-pending: run ${tool("skills/run-tests/scripts/show-dispatch-outcome.sh", { "--session": c.sid })}, then the line above once more.`),
      rerun(c, "When the step stays pending because open results of earlier runs still hold it, run the paths that rerun-list prints"),
      c.then("dispatch", "", "When it refuses with no-run-evidence, or the step stays pending for another reason, run"),
      step("Never emit the complete sentinel by hand.")]);
  }
  c.save({ ...s, phase: "settled" });
  if (c.result === "skip") return c.answer("run", [pendingUnlessSettled(c), step(SURFACE)]);
  if (c.result === "unrunnable") {
    return c.answer("run", [pendingUnlessSettled(c), step(SURFACE),
      step('A summary that starts with "Missing test files:" cannot be accepted: correct the paths and select again.'),
      step(`Otherwise install the runtimes that "Missing runtimes:" names and run again; when they cannot be installed, ${accept()} ${HELD}`),
      c.then("dispatch", "", "To run the same tests again, run")]);
  }
  return c.answer("run", [run(PENDING),
    NO_OUTCOME.includes(c.result) ? step("Treat the run as runner-error: it left no usable outcome.") : step(SURFACE),
    step("When the summary says that the tests section of `.agents.json` is not valid, nothing ran: tell the user to run /migrate in that repository, and stop here."),
    step(`The next line classifies the failures that this diff did not cause. ${BASELINE_FLAGS}`),
    step('Add --note "<one line>" when the user said something about the failures.'),
    baselineCall(c, s), toBaseline(c)]);
}

// rerun(c, when) -> how to run a part again, and what its results close.
const rerun = (c, when = "To run a part again after a fix") => [
  step(`${when}: ${tool("bin/workflow/run-tests-baseline-evidence", "rerun-list", { "--session": c.sid })} prints the open failed, UNRUNNABLE and HIT test paths, one per line.`),
  c.then("dispatch", '--input <scratchpad file: {"tests": [those paths]}>', "With that list, run"),
  c.then("empty", "--result all", "On its exit 9 something left names no test or cannot be proven: follow the reset on its stderr once the user approves it, or run every test"),
  c.then("dispatch", '--input <scratchpad file: {"tests": [at least one existing test]}>', "On its exit 11 no open test is left to re-run: run once with at least one existing test, never an empty list, which means a full run"),
  step("Each result merges with the earlier runs and closes only what it proves: a failure or a HIT closes when its test runs clean, an UNRUNNABLE when its test runs or the user accepts it, an unknown selection by a green run after every failure is closed. A full re-run supersedes every earlier part."),
];

const STAY = {
  1: (c) => ["the baseline left failures of this branch, rows it cannot settle, or open results of earlier runs", [
    step("When its stderr has lines that start with BASELINE_REMAINING:, the accept is already recorded for every failing test: do not run the baseline or ask for that accept again. Show those lines verbatim in this turn; each names what still holds run_tests pending and how to close it. Close each one by its exit, re-run the tests it names as below, and stay pending until nothing is left."),
    step("Without such a line, show the BASELINE: lines verbatim in this turn, and wait for the user."),
    step("A new-case-failure-on-branch row names failure lines the base never showed (its new=N head= tail): fix them, and never argue them away as pre-existing."),
    step(TELL), rerun(c), step("On a dispatch-unsettled pending, follow its demotion message."),
    step(`When stderr has no BASELINE_REMAINING: line and every pending row is a block row (no base comparison is possible for it), ${accept()}`),
    step(HELD)]],
  3: (c) => ["the baseline had no failing list to work on", [c.then("dispatch", "", "Run the tests again:")]],
  4: (c) => ["the baseline has no trusted merge base", [c.then("start", "", "Its merge base choice settles the base; run")]],
  5: () => ["the merge base cannot serve as a baseline", [
    step("Stay pending until the branch merges main (or is rebased) onto a base that has the current root names and writes case details."),
    step("When the work is staged and the branch has no own commits, follow the steps on stderr.")]],
  6: (c) => ["the run left hits no test is named for, so no failure can be classified", [
    step("Show the BASELINE_HITS: and HIT: lines verbatim, and fix what they name."), rerun(c)]],
  10: (c) => ["NO_PROGRESS: the same run, HEAD and merge base left no fewer re-run requests than before", [
    step("Stop running the baseline, and follow the NO_PROGRESS: lines on stderr."),
    c.then("start", "", "When the merge base stayed unresolved, choose it again:"),
    step("A test that has no completed measurement never settles by a re-run: run it to its end, or fix it when it hangs."),
    c.then("dispatch", '--input <scratchpad file: {"tests": [it], "timeout_seconds": more than its runtime}>', "To run it to its end"),
    step("If none of that clears it, ask the user to accept the rows with RUN_TESTS_UNRUNNABLE_ACCEPTED.")]],
};

function baseline(c) {
  const s = dispatched(c);
  need(s.phase === "settled", "no failing run was settled; pass its status to --at settle first");
  const code = Number(c.result);
  if (code === 0) return c.answer("run", [step(TELL), run(tool("bin/workflow/next-step", "--next")), step("The baseline completed run_tests; follow the ACTION it returns.")]);
  if (code === 8) {
    return c.answer("run", [step(`Some failures are not classified yet: run the same command again and nothing else. ${BASELINE_FLAGS}`),
      step("What is classified is kept until /run-tests runs again."), baselineCall(c, s), toBaseline(c)]);
  }
  const [reason, body] = STAY[code] ? STAY[code](c) : [`bin/run-tests-baseline exit ${code} is not known`, []];
  return c.answer("blocked", [step("Show its stderr to the user."), body], { reason, hint: "The step stays pending; never complete it yourself." });
}

module.exports = { OUTCOMES, settle, baseline };
