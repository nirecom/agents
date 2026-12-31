#!/usr/bin/env node
"use strict";
// RNT-9 settle (#3275): maps the test-runner status, or the bin/run-tests-baseline exit code, to the
// directive contract. Hook-observed operations (sentinels, next-step --advance) are printed as RUN=
// lines for the model to run as its own Bash calls; this script runs nothing and writes nothing.
// Usage: next-action.js (--status <s> | --baseline-exit <n>) --session <sid> --worktree <path> [--stderr-file <f>]
const fs = require("node:fs");
const { formatContract, formatRunLine, withMeaning, RUN_LINES_RULE } = require("../../../bin/workflow/lib/directive-output");
const { parseFlags, isSession, quotablePath } = require("../../../bin/workflow/lib/directive-args");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { acceptSentinelHint } = require("../../../hooks/workflow-state/reentry/accept-gate");

const ROOT = '"$AGENTS_MAIN_ROOT';
const PENDING = 'echo "<<WORKFLOW_MARK_STEP_run_tests_pending>>"';
const ADVANCE = `node ${ROOT}/bin/workflow/next-step" --advance --step run_tests --complete --next`;
const NEXT = `node ${ROOT}/bin/workflow/next-step" --next`;
const STATUSES = ["pass", "fail", "timeout", "runner-error", "unrunnable", "skip"];

const baselineCmd = (sid, wt) => `bash ${ROOT}/bin/run-tests-baseline" --session ${sid} --worktree "${wt}"`;

const TELL_USER = "Tell the user which tests were classified by inheriting an earlier base (preexisting-inherited), and that causes the CLI auto-accepted without baseline proof reach the PR body as one Unverified tests: line (causes and the note). Never use WORKFLOW_ENFORCE_WORKFLOW_OFF or EMERGENCY OFF for this purpose.";
// #3267: a held run_tests gets its accept exits from next-step.
const HELD_EXITS = " When run_tests is held at its reentry limit, next-step prints the exits that apply (docs/architecture/claude-code/accept-sentinel-gate.md).";
const RERUN = "Partial re-run (fixing failures, or after BASELINE_HITS:): node \"$AGENTS_MAIN_ROOT/bin/workflow/run-tests-baseline-evidence\" rerun-list --session <sid> prints the open failed, UNRUNNABLE and HIT test paths, one per line; pass them as test_args (RNT-7). Exit 9 means something left names no test or cannot be proven: run the full suite, or follow the reset on its stderr once the user approves it. Exit 11 means no open test is left to rerun: run /run-tests once with at least one existing test in test_args; an empty test_args is a full run. Each result merges with the earlier runs and closes only what it proves: a failure or a HIT closes when its test runs clean, an UNRUNNABLE when its test runs or the user accepts it, an unknown selection by a green run after every failure is closed. A full re-run (no test_args; lanes allowed) supersedes every earlier part.";
// The line `record` prints per factor when every failure is accepted but run_tests still waits (#3115).
const REMAINING_RE = /^BASELINE_REMAINING:/m;
const REMAINING_HINT = "The accept is recorded for every failing test, so do not run the baseline or ask for that accept again. Show the BASELINE_REMAINING: lines on stderr verbatim in the same turn: each names what still holds run_tests pending and how to close it. Close each one, follow its exit, and re-run the tests it names. Stay pending until nothing is left. ";

// Per-status hints; the pending RUN line re-affirms status only, the hook owns run_outcome.
const STATUS_HINTS = {
  pass: "Follow the ACTION / NEXT_SKILL / NEXT_HINT the advance call returns.A settle refused with run-evidence-ingest-pending: run bash \"$AGENTS_MAIN_ROOT/skills/run-tests/scripts/show-dispatch-outcome.sh\" --session <sid>, then repeat the settle; no-run-evidence, or a step still pending after a reported pass, means re-run the tests from RNT-6. If an earlier run's open results still hold the step, pass as test_args the paths printed by node \"$AGENTS_MAIN_ROOT/bin/workflow/run-tests-baseline-evidence\" rerun-list --session <sid>. Never emit the complete sentinel by hand.",
  failing: "The pending sentinel is a status-only re-affirmation; the hook owns run_outcome. The baseline call classifies pre-existing failures unrelated to this diff: it re-runs each failing test path at the merge base with main. Give that Bash call timeout 600000 (the per-test timeout comes from the duration ledger and the whole loop stays inside the 600 s budget). Add --note \"<what you know about the failures>\" when the user supplied context (one line, kept as baseline_note). Never run --advance --step run_tests --complete yourself after a failing run (failing tests stay this step until the baseline settles them). A non-zero exit of the baseline call is its result, not a reason to stop: run it, then call this script again with --baseline-exit <its exit code>. When its stderr has lines starting with BASELINE_REMAINING:, write those lines to a scratchpad file and add --stderr-file <that file>.",
  unrunnable: "An unrunnable summary starting with Missing test files: N cannot be accepted; fix the test path(s) and re-run. Otherwise install the runtimes the summary Missing runtimes: names and re-run; when they cannot be installed, " + acceptSentinelHint("run-tests-unrunnable", "run_tests") + "." + HELD_EXITS,
  skip: "The step stays pending; surface summary / failing_tests / log_tail per RNT-10.",
};

// Per-baseline-exit outcome: run = RUN lines, hint = the rest.
const BASELINE = {
  0: { run: [NEXT], hint: "The CLI completed run_tests; follow the ACTION the next-step call returns. " + TELL_USER },
  1: { hint: "Show the BASELINE: lines verbatim in the same turn and stay pending for the user. A new-case-failure-on-branch line names failure lines the base never showed (its new=N head= tail): fix them as this branch own failures, never argue them away as pre-existing. " + TELL_USER + " " + RERUN + " A dispatch-unsettled pending: follow its demotion message. When every pending row is a block row (no base comparison is possible for it), " + acceptSentinelHint("run-tests-unrunnable", "run_tests") + "." + HELD_EXITS },
  3: { hint: "Show stderr. A failing run that recorded no failing list: re-run the tests from RNT-6. Stay pending." },
  4: { hint: "Show stderr and let the user choose the base as in RNT-1, then run the baseline again. Stay pending." },
  5: { hint: "Show stderr. No baseline: stay pending until the branch merges main (or is rebased) onto a base that carries the current root names and writes case details; when the work is staged and the branch has no own commits, follow the steps on stderr." },
  6: { hint: "BASELINE_HITS: then HIT: lines: the run left unattributed hits, so no failure is classifiable. Show those lines verbatim, fix what the hits name, and re-run the tests (rerun-list, see below); stay pending. " + RERUN },
  8: { rerun: true, hint: "Re-run requested (budget, worktree or setup left a failure unclassified): re-run the same command only, Bash timeout 600000; classified results are kept until /run-tests runs again, so re-running /run-tests discards them. Then call this script again with --baseline-exit <its exit code>." },
  10: { hint: "NO_PROGRESS: the same run_tests run, HEAD and merge base left at least as many re-run requests as before. Stop re-running and follow the NO_PROGRESS: lines on stderr; a merge base unresolved on both runs also stops here, so confirm the base as in RNT-1. A test whose stderr line says has no completed measurement never settles by re-running: run it to completion with /run-tests (RNT-7 timeout_seconds above its runtime), or fix it if it hangs. Stay pending. If none of that clears it, ask the user to accept the rows with RUN_TESTS_UNRUNNABLE_ACCEPTED." },
};
function emit(runLines, hint, reason) {
  if (runLines.length) {
    const extraLines = runLines.map((c) => formatRunLine(c).trimEnd());
    return formatContract({ action: "run", hint: RUN_LINES_RULE + " " + hint, reason, extraLines });
  }
  return formatContract({ action: "blocked", hint: withMeaning("blocked", hint), reason });
}

// An earlier accept can complete run_tests on an unrunnable or skip result (#3115), and the pending sentinel
// would take that away. The state is read only here; an unreadable one keeps the pending form.
const SETTLED_HINT = "The accepts of an earlier run can cover this result, so run_tests may already be complete: when next-step returns a later step, follow its ACTION, and neither mark run_tests pending nor ask for the accept again. When run_tests is still the current step, do this instead: ";

// true when run_tests is complete, or its verdict waits for a dispatch the next Bash call takes in.
function mayBeSettled(sid) {
  try {
    const { readState } = require("../../../hooks/workflow-state/state-io");
    const { listUnconsumed } = require("../../../hooks/workflow-state/dispatch-settlement");
    const state = readState(sid);
    const entry = state && state.steps ? state.steps.run_tests : null;
    return Boolean(entry) && (entry.status === "complete" || listUnconsumed({ sessionId: sid, worker: "test-runner" }).stems.length > 0);
  } catch {
    return false;
  }
}

function forStatus(s, sid, wt) {
  if (s === "pass") return emit([ADVANCE], STATUS_HINTS.pass, "status-pass");
  if (["unrunnable", "skip"].includes(s) && mayBeSettled(sid)) return emit([NEXT], SETTLED_HINT + STATUS_HINTS[s], "status-" + s);
  if (s === "unrunnable") return emit([PENDING], STATUS_HINTS.unrunnable, "status-unrunnable");
  if (s === "skip") return emit([PENDING], STATUS_HINTS.skip, "status-skip");
  return emit([PENDING, baselineCmd(sid, wt)], STATUS_HINTS.failing, "status-" + s);
}

function forBaseline(n, sid, wt, stderrText = "") {
  const reason = "baseline-exit-" + n;
  if (n === 1 && REMAINING_RE.test(stderrText)) return emit([], REMAINING_HINT + TELL_USER + " " + RERUN + HELD_EXITS, reason);
  const b = BASELINE[n];
  if (!b) return emit([], "Unexpected bin/run-tests-baseline exit " + n + ": surface its stderr to the user and stay pending.", reason);
  const run = b.rerun ? [baselineCmd(sid, wt)] : (b.run || []);
  return emit(run, b.hint, reason);
}

function usage(msg) {
  process.stderr.write("next-action.js: " + msg + "\n");
  process.exit(2);
}

function main(argv) {
  const o = parseFlags(argv, {
    valued: { "--status": "status", "--baseline-exit": "exit", "--session": "session", "--worktree": "worktree", "--stderr-file": "stderrFile" },
  });
  if (!o) usage("unknown flag, missing value or repeated flag");
  if ((o.status === undefined) === (o.exit === undefined)) usage("give exactly one of --status and --baseline-exit");
  if (!isSession(o.session)) usage("--session must match [A-Za-z0-9][A-Za-z0-9._-]*");
  const wt = quotablePath(o.worktree);
  if (!wt) usage("--worktree is missing or carries a quote, $, backtick, ! or line break");
  if (o.status !== undefined) {
    if (!STATUSES.includes(o.status)) usage("--status must be one of " + STATUSES.join("|"));
    process.stdout.write(forStatus(o.status, o.session, wt));
    return;
  }
  if (!/^[0-9]{1,3}$/.test(o.exit)) usage("--baseline-exit must be a number");
  let stderrText = "";
  if (o.stderrFile !== undefined) {
    try {
      stderrText = fs.readFileSync(toWindowsPath(o.stderrFile), "utf8");
    } catch {
      usage("--stderr-file unreadable: " + o.stderrFile);
    }
  }
  process.stdout.write(forBaseline(Number(o.exit), o.session, wt, stderrText));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { forStatus, forBaseline };
