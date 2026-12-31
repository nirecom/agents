"use strict";
// bin/worker-dispatch/workers/test-runner.js
//
// Stage 1 canary: the first worker moved from an LLM subagent to a plain script,
// chosen because it writes nothing at all. Its only declared scope is the
// control-outcome file, which fsguard.js admits for the dispatcher's own outcome
// record and never for this worker's writeCtx (#2544), so "the worker caused no
// side effects" stays a checkable property rather than a claim.
//
// Output shape is agents/test-runner.md's `## Output contract`, rendered by
// emit.js (this module never touches stdout).

const { run: spawnRun, scriptExists } = require("../spawn");
const { load: loadRepoSettings } = require("../../../hooks/lib/repo-settings");
const { sameRepo } = require("../../../hooks/lib/same-repo");
const { runSuite } = require("../../lib/test-abstract-node");
const { resolveMergeBase } = require("../../../hooks/lib/branch-diff");

// Separators are ASCII blanks only: each one is in run-all-report.sh _RAR_REPORT_RE's set, so a line
// matched here is one the runner's neutralizer prefixes when a child prints it.
const FAIL_LINE_RE = /^FAIL:[ \t]+(.+?)[ \t]+\(exit[ \t]+(-?\d+)\)[ \t]*$/;
const RESULTS_LINE_RE = /^Results:[ \t]*(.+?)[ \t]*$/;
// The hook's own parser (hooks/lib/run-contract.js): this worker lifts the line OUT of the
// output so the renderer can put exactly one copy where the hook will look, and
// the two would silently disagree if they recognised different strings.
const { CONTRACT_PREFIX_RE, findSingleContract } = require("../../../hooks/lib/run-contract");
const { countMissingFileLines, withSummaryToken } = require("../../../hooks/lib/missing-test-files");
const { parseResultLists } = require("../../../hooks/lib/test-result-lists");
// run-all's whole-run exit for "nothing executed" (all SKIP, nothing selected, nothing launched).
const EXIT_NOTHING_EXECUTED = 77;
// Passing case lines would push the failing unit's context out of the tail window.
// `.*` as in _RAR_REPORT_RE: a path may hold blanks, and a child's own line of this shape is prefixed.
const PASSING_CASE_LINE_RE = /^(PASS|SKIP|XFAIL) .*::/;
// Line-anchored: a nested suite's copy arrives neutralized (prefixed), never at column 0.
const MISSING_RUNTIMES_LINE_RE = /^Missing runtimes: /;
// run-all's unattributed hit lines (#2669); column 0 only, as a child's copy arrives prefixed.
const HIT_LINE_RE = /^HIT: (.+)$/;
const TAIL_LINES = 40;
// At most this many FAIL/HIT lines take tail slots ahead of the newest output.
const TAIL_PRIORITY_LINES = 30;

function splitLines(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n");
}

function parseFailingTests(lines) {
  const out = [];
  for (const line of lines) {
    const m = FAIL_LINE_RE.exec(line);
    if (m !== null) out.push(m[1]);
  }
  return out;
}

// {path: exit} from the same FAIL lines; a negative exit carries no value.
function parseFailingExits(lines) {
  const out = {};
  for (const line of lines) {
    const m = FAIL_LINE_RE.exec(line);
    const exit = m === null ? -1 : Number(m[2]);
    if (Number.isSafeInteger(exit) && exit >= 0) out[m[1]] = exit;
  }
  return out;
}

function parseHits(lines) {
  const out = [];
  for (const line of lines) {
    const m = HIT_LINE_RE.exec(line);
    if (m !== null) out.push(m[1]);
  }
  return out;
}

const isPriorityLine = (l) => FAIL_LINE_RE.test(l) || HIT_LINE_RE.test(l);

// tailWithPriority(lines, max, cap) — at most `max` lines in input order: the FAIL/HIT lines first
// claim up to `cap` slots (the newest cap-1 plus one omission note when there are more), and the
// newest other lines fill the rest, so a failure is never pushed out by the noise after it.
function tailWithPriority(lines, max, cap) {
  if (lines.length <= max) return lines.slice();
  const prio = [];
  lines.forEach((l, i) => { if (isPriorityLine(l)) prio.push(i); });
  const keep = new Set(prio.length > cap ? prio.slice(prio.length - (cap - 1)) : prio);
  const omitted = prio.length - keep.size;
  let room = max - keep.size - (omitted > 0 ? 1 : 0);
  for (let i = lines.length - 1; i >= 0 && room > 0; i -= 1) {
    if (isPriorityLine(lines[i])) continue;
    keep.add(i);
    room -= 1;
  }
  const out = lines.filter((_, i) => keep.has(i));
  if (omitted > 0) out.unshift(`… (+${omitted} earlier FAIL/HIT lines omitted — full list in failing_tests / hits)`);
  return out;
}

function parseResults(lines) {
  let found = null;
  for (const line of lines) {
    const m = RESULTS_LINE_RE.exec(line);
    if (m !== null) found = m[1].replace(/\s+/g, " ");
  }
  return found;
}

/**
 * The suite's RUN_CONTRACT, lifted out of its raw output.
 *
 * The EXACTLY-ONE rule is applied here rather than deferred to the hook: zero
 * lines and two lines both mean "no trustworthy contract", and a worker that
 * emitted one anyway would be manufacturing a verdict the suite never gave.
 *
 * @param {string[]} lines
 * @returns {{shape, pass, fail, skip, executed, unrunnable, timeout}|null} legacy: unrunnable/timeout null
 */
function parseRunContract(lines) {
  const c = findSingleContract((Array.isArray(lines) ? lines : []).map(String));
  return c.reason === undefined ? c : null;
}

// Top to bottom: a current contract with UNRUNNABLE>0 on a clean or nothing-executed exit,
// then exit 77 (nothing executed is no failure), then exit 0; anything else fails.
function statusOf(exitCode, contract) {
  const clean = exitCode === 0 || exitCode === EXIT_NOTHING_EXECUTED;
  if (clean && contract !== null && contract.shape === "current" && contract.unrunnable > 0) return "unrunnable";
  if (exitCode === EXIT_NOTHING_EXECUTED) return "skip";
  return exitCode === 0 ? "pass" : "fail";
}

function lastMissingRuntimesLine(lines) {
  let found = null;
  for (const line of lines) if (MISSING_RUNTIMES_LINE_RE.test(line)) found = line.trim();
  return found;
}

// Contract lines are removed from the log source in ALL cases, including the
// ambiguous two-line one: leaving a forged copy inside log_tail would launder it
// into the transcript as fact. Removal is exactly one line per match, so the
// failing test's own output — which sits directly above it — is untouched.
function stripContractLines(lines) {
  return lines.filter((l) => !CONTRACT_PREFIX_RE.test(String(l)));
}

// runnerError(summary, durationSeconds) — the nothing-ran outcome.
function runnerError(summary, durationSeconds) {
  return { status: "runner-error", exitCode: -1, durationSeconds, summary, failingTests: [], logTail: [], runContract: null };
}

// The target's tests section, read before anything spawns (#2473): without it the runner cannot
// know where the tests live, so the remedy (/migrate) is the summary.
function settingsError(cwd) {
  const t = loadRepoSettings(cwd).tests;
  if (t.state === "ok") return null;
  const why = t.state === "malformed" || t.state === "unsupported" ?` (${(t.errors || []).join("; ")})` : "";
  return `.agents.json tests section ${t.state}${why} — run /migrate in the target repo first`;
}

// runAllSelf only when the target IS the agents repo of this checkout (a linked worktree counts);
// any other repo gets the checkout's shared runner.
const scriptKeyFor = (anchors, cwd) => (sameRepo(anchors.scriptCheckoutRoot, cwd, process.env) ? "runAllSelf" : "runAllShared");

function run(payload, ctx) {
  const { anchors, entry } = ctx;
  const started = Date.now();
  const elapsed = () => Math.max(0, Math.round((Date.now() - started) / 1000));

  const unset = settingsError(payload.cwd);
  if (unset !== null) return runnerError(unset, elapsed());
  const key = scriptKeyFor(anchors, payload.cwd);
  const script = scriptExists(entry, key, anchors, payload.cwd);
  if (script === null) return runnerError(`tests/run-all.sh (${key}) was not found`, elapsed());

  // Deadline lets the suite exit cleanly before the worker's own timeout (#1832).
  // Lead args are derived/validated ints — never caller argv text.
  const deadline = Math.max(30, (payload.timeout_seconds || 120) - 5);
  const lead = ["--deadline", String(deadline)];
  if (typeof payload.lanes === "number") lead.push("--lanes", String(payload.lanes));

  let res = null;
  try {
    // The test abstract node picks the compute node (#2488); spawn's invariants stay in this launch.
    res = runSuite({
      cwd: payload.cwd,
      args: lead.concat(payload.test_args || []),
      // Test debt ledger pins come from the merge base: a pin the branch adds cannot turn this gate green.
      env: { RUN_ALL_TARGET_ROOT: payload.cwd, RUN_ALL_PIN_BASE: resolveMergeBase(payload.cwd) || "none" },
      timeoutMs: (payload.timeout_seconds || 120) * 1000,
    }, (req) => spawnRun(entry, {
      anchors,
      command: "bash",
      script: key,
      args: req.args,
      cwd: req.cwd,
      extraEnv: req.env,
      timeoutMs: req.timeoutMs,
    }));
  } catch (e) {
    return {
      status: "runner-error",
      exitCode: -1,
      durationSeconds: elapsed(),
      summary: `could not start the test suite: ${e && e.message ? e.message : "unknown error"}`,
      failingTests: [],
      logTail: [],
      runContract: null,
    };
  }

  const duration = elapsed();
  const lines = splitLines(res.stdout).concat(splitLines(res.stderr));
  const nonEmpty = lines.filter((l) => l.trim() !== "");
  const runContract = parseRunContract(nonEmpty);
  const logTail = tailWithPriority(
    stripContractLines(nonEmpty).filter((l) => !PASSING_CASE_LINE_RE.test(l)), TAIL_LINES, TAIL_PRIORITY_LINES);
  const failingTests = parseFailingTests(nonEmpty);
  const hits = parseHits(nonEmpty);
  const { skipped: skippedTests, unrunnable: unrunnableTests } = parseResultLists(nonEmpty.join("\n"));
  const results = parseResults(nonEmpty);

  if (res.timedOut) {
    return {
      status: "timeout",
      exitCode: -1,
      durationSeconds: duration,
      summary: `the suite exceeded its ${payload.timeout_seconds || 120}s budget`,
      failingTests,
      logTail,
      runContract: null,
      hits,
      skippedTests,
      unrunnableTests,
    };
  }
  if (res.spawnError !== null) {
    return {
      status: "runner-error",
      exitCode: -1,
      durationSeconds: duration,
      summary: `bash could not run the suite: ${res.spawnError}`,
      failingTests: [],
      logTail,
      runContract: null,
    };
  }

  const exitCode = typeof res.status === "number" ? res.status : -1;
  // A clean exit with unlaunched files is not a pass: the runtime the user must install
  // is named in the summary, so the reader sees the remedy without opening log_tail.
  const status = statusOf(exitCode, runContract);
  let summary = results !== null ? results : `exit_code=${exitCode}; ${nonEmpty.length} output lines`;
  const missing = lastMissingRuntimesLine(nonEmpty);
  // First, because the renderer cuts a long summary at its end and the runtimes are the remedy.
  if (missing !== null) summary = `${missing}; ${summary}`;
  summary = withSummaryToken(summary, countMissingFileLines(nonEmpty));
  const hitCount = runContract !== null && runContract.hits > 0 ? runContract.hits : hits.length;
  if (hitCount > 0) summary = `${summary}; HITS=${hitCount} (unattributed hits)`;

  // Never report an empty failing list for a failing suite without saying why —
  // a silent [] reads as "nothing failed", which is the opposite of the truth.
  // A run failed by its hits alone (FAIL=0) has its reason in the HITS note instead.
  const failCounted = runContract !== null && runContract.fail > 0;
  if (status === "fail" && failingTests.length === 0 && (failCounted || hitCount === 0)) {
    summary = `${summary}; parse-degraded (no 'FAIL: <script> (exit N)' lines matched)`;
  }

  return {
    status,
    exitCode,
    durationSeconds: duration,
    summary,
    failingTests: status === "pass" ? [] : failingTests,
    failingExits: status === "pass" ? {} : parseFailingExits(nonEmpty),
    logTail,
    runContract,
    hits,
    skippedTests,
    unrunnableTests,
  };
}

module.exports = { run, parseFailingTests, parseFailingExits, parseResults, parseRunContract, tailWithPriority };
