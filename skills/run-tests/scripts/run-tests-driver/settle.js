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
const accept = () => `${acceptSentinelHint("run-tests-unrunnable", "run_tests")}. ${HELD}`;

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
      c.then("dispatch", "", "When it refuses with no-run-evidence, or the step stays pending, run"),
      step("Never emit the complete sentinel by hand.")]);
  }
  c.save({ ...s, phase: "settled" });
  if (c.result === "skip") return c.answer("run", [run(PENDING), step(SURFACE)]);
  if (c.result === "unrunnable") {
    return c.answer("run", [run(PENDING), step(SURFACE),
      step('A summary that starts with "Missing test files:" cannot be accepted: correct the paths and select again.'),
      step(`Otherwise install the runtimes that "Missing runtimes:" names and run again; when they cannot be installed, ${accept()}`),
      c.then("dispatch", "", "To run the same tests again, run")]);
  }
  return c.answer("run", [run(PENDING),
    NO_OUTCOME.includes(c.result) ? step("Treat the run as runner-error: it left no usable outcome.") : step(SURFACE),
    step("When the summary says that the tests section of `.agents.json` is not valid, nothing ran: tell the user to run /migrate in that repository, and stop here."),
    step(`The next line classifies the failures that this diff did not cause. ${BASELINE_FLAGS}`),
    step('Add --note "<one line>" when the user said something about the failures.'),
    baselineCall(c, s), toBaseline(c)]);
}

// rerun(c) -> how to run a part again after a fix.
const rerun = (c) => [
  step(`To run a part again after a fix: ${tool("bin/workflow/run-tests-baseline-evidence", "rerun-list", { "--session": c.sid })} prints the failed and HIT test paths; exit 9 (a HIT names no test) means all of them.`),
  c.then("dispatch", '[--input <scratchpad file: {"tests": [those paths]}>]', "With that list, or without --input for the whole selection, run"),
];

const STAY = {
  1: (c) => ["the baseline left failures of this branch, or rows it cannot settle", [
    step("Show the BASELINE: lines verbatim in this turn, and wait for the user."),
    step("A new-case-failure-on-branch row names failure lines the base never showed (its new=N head= tail): fix them, and never argue them away as pre-existing."),
    step(TELL), rerun(c), step("On a dispatch-unsettled pending, follow its demotion message."),
    step(`When every pending row is a block row (no base comparison is possible for it), ${accept()}`)]],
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
