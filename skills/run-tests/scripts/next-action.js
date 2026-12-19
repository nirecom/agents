#!/usr/bin/env node
"use strict";
// RNT-9 settle (#3275): maps the test-runner status, or the bin/run-tests-baseline exit code, to the
// directive contract. Hook-observed operations (sentinels, next-step --advance) are printed as RUN=
// lines for the model to run as its own Bash calls; this script runs nothing and writes nothing.
// Usage: next-action.js (--status <s> | --baseline-exit <n>) --session <sid> --worktree <path> [--stderr-file <f>]
const fs = require("node:fs");
const { formatContract, formatRunLine, withMeaning, RUN_LINES_RULE } = require("../../../bin/workflow/lib/directive-output");
const { parseFlags, isSession, quotablePath } = require("../../../bin/workflow/lib/directive-args");
const { acceptSentinelHint } = require("../../../hooks/workflow-state/reentry/accept-gate");

const ROOT = '"$AGENTS_MAIN_ROOT';
const PENDING = 'echo "<<WORKFLOW_MARK_STEP_run_tests_pending>>"';
const ADVANCE = `node ${ROOT}/bin/workflow/next-step" --advance --step run_tests --complete --next`;
const NEXT = `node ${ROOT}/bin/workflow/next-step" --next`;
const STATUSES = ["pass", "fail", "timeout", "runner-error", "unrunnable", "skip"];
const UNOBSERVED = "WORKFLOW_RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED";

const baselineCmd = (sid, wt) => `bash ${ROOT}/bin/run-tests-baseline" --session ${sid} --worktree "${wt}"`;

const TELL_USER = "Tell the user which tests were classified by inheriting an earlier base (preexisting-inherited), and that causes the CLI auto-accepted without baseline proof reach the PR body as one Unverified tests: line (causes and the note). Never use WORKFLOW_ENFORCE_WORKFLOW_OFF or EMERGENCY OFF for this purpose.";
// #3267: a held run_tests gets its accept exits from next-step.
const HELD_EXITS = " When run_tests is held at its reentry limit, next-step prints the exits that apply (docs/architecture/claude-code/accept-sentinel-gate.md).";
const RERUN ="Partial re-run (fixing failures, or after BASELINE_HITS:): node \"$AGENTS_MAIN_ROOT/bin/workflow/run-tests-baseline-evidence\" rerun-list --session <sid> prints the failed and HIT test paths, one per line; pass them as test_args (RNT-7). Exit 9 (a HIT names no test) means re-run the full selection with /run-tests. The results merge with the earlier run. A full re-run (no test_args; lanes allowed) supersedes parts whose selection cannot be proven.";

// Per-status hints; the pending RUN line re-affirms status only, the hook owns run_outcome.
const STATUS_HINTS = {
  pass: "Follow the ACTION / NEXT_SKILL / NEXT_HINT the advance call returns.A settle refused with run-evidence-ingest-pending: run bash \"$AGENTS_MAIN_ROOT/skills/run-tests/scripts/show-dispatch-outcome.sh\" --session <sid>, then repeat the settle; no-run-evidence, or a step still pending after a reported pass, means re-run the tests from RNT-6. Never emit the complete sentinel by hand.",
  failing: "The pending sentinel is a status-only re-affirmation; the hook owns run_outcome. The baseline call classifies pre-existing failures unrelated to this diff: it re-runs each failing test path at the merge base with main. Give that Bash call timeout 600000 (the per-test timeout comes from the duration ledger and the whole loop stays inside the 600 s budget). Add --note \"<what you know about the failures>\" when the user supplied context (one line, kept as baseline_note). Never run --advance --step run_tests --complete yourself after a failing run (failing tests stay this step until the baseline settles them). A non-zero exit of the baseline call is its result, not a reason to stop: run it, then call this script again with --baseline-exit <its exit code>; when its stderr names " + UNOBSERVED + ", save that stderr with the Write tool and add --stderr-file <file>.",
  unrunnable: "An unrunnable summary starting with Missing test files: N cannot be accepted; fix the test path(s) and re-run. Otherwise install the runtimes the summary Missing runtimes: names and re-run; when they cannot be installed, " + acceptSentinelHint("run-tests-unrunnable", "run_tests") + "." + HELD_EXITS,
  skip: "The step stays pending; surface summary / failing_tests / log_tail per RNT-10.",
};

// Per-baseline-exit outcome: run = RUN lines (besides the unobserved accept path), hint = the rest.
const BASELINE = {
  0: { run: [NEXT], hint: "The CLI completed run_tests; follow the ACTION the next-step call returns. " + TELL_USER },
  1: { hint: "Show the BASELINE: lines verbatim in the same turn and stay pending for the user. A new-case-failure-on-branch line names failure lines the base never showed (its new=N head= tail): fix them as this branch own failures, never argue them away as pre-existing. " + TELL_USER + " " + RERUN + " A dispatch-unsettled pending: follow its demotion message." },
  3: { hint: "Show stderr. A failing run that recorded no failing list: re-run the tests from RNT-6. Stay pending." },
  4: { hint: "Show stderr and let the user choose the base as in RNT-1, then run the baseline again. Stay pending." },
  5: { hint: "Show stderr. No baseline: stay pending until the branch merges main (or is rebased) onto a base that carries the current root names and writes case details; when the work is staged and the branch has no own commits, follow the steps on stderr." },
  6: { hint: "BASELINE_HITS: then HIT: lines: the run left unattributed hits, so no failure is classifiable. Show those lines verbatim, fix what the hits name, and re-run the tests (rerun-list, see below); stay pending. " + RERUN },
  8: { rerun: true, hint: "Re-run requested (budget, worktree or setup left a failure unclassified): re-run the same command only, Bash timeout 600000; classified results are kept until /run-tests runs again, so re-running /run-tests discards them. Then call this script again with --baseline-exit <its exit code>." },
  10: { hint: "NO_PROGRESS: the same run_tests run, HEAD and merge base left at least as many re-run requests as before. Stop re-running and follow the NO_PROGRESS: lines on stderr; a merge base unresolved on both runs also stops here, so confirm the base as in RNT-1. A test whose stderr line says has no completed measurement never settles by re-running: run it to completion with /run-tests (RNT-7 timeout_seconds above its runtime), or fix it if it hangs. Stay pending." },
};
const UNOBSERVED_EXITS = [1, 8, 10];

function unobservedHint(exitCode) {
  const first = exitCode === 8 ? "Re-run the baseline first (not re-running, or only approvable rows, stays pending). " : "";
  return "Show the BASELINE: lines and the approvable rows details verbatim. " + first +
    "Then " + acceptSentinelHint("run-tests-baseline-unobserved", "run_tests") +
    ". After it, run " + NEXT + " as its own Bash call and follow its ACTION." + HELD_EXITS;
}

function emit(runLines, hint, reason) {
  if (runLines.length) {
    const extraLines = runLines.map((c) => formatRunLine(c).trimEnd());
    return formatContract({ action: "run", hint: RUN_LINES_RULE + " " + hint, reason, extraLines });
  }
  return formatContract({ action: "blocked", hint: withMeaning("blocked", hint), reason });
}

function forStatus(s, sid, wt) {
  if (s === "pass") return emit([ADVANCE], STATUS_HINTS.pass, "status-pass");
  if (s === "unrunnable") return emit([PENDING], STATUS_HINTS.unrunnable, "status-unrunnable");
  if (s === "skip") return emit([PENDING], STATUS_HINTS.skip, "status-skip");
  return emit([PENDING, baselineCmd(sid, wt)], STATUS_HINTS.failing, "status-" + s);
}

function forBaseline(n, sid, wt, stderrText) {
  const reason = "baseline-exit-" + n;
  if (UNOBSERVED_EXITS.includes(n) && stderrText.includes(UNOBSERVED)) {
    const run = n === 8 ? [baselineCmd(sid, wt)] : [];
    return emit(run, unobservedHint(n), reason + "-unobserved");
  }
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
    try { stderrText = fs.readFileSync(o.stderrFile, "utf8"); } catch (e) { usage("--stderr-file unreadable: " + e.message); }
  }
  process.stdout.write(forBaseline(Number(o.exit), o.session, wt, stderrText));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { forStatus, forBaseline };
