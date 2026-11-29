"use strict";
// Maps a branch comparison side result to the branch cache word (RTB_BRANCH_RESULTS_RE in
// bin/lib/run-tests-baseline-branch.sh), in the reading order of rtb_branch_run_one.
// Named exceptions stay in the shell (rtb_live_branch_exception): a non-empty unknown state (record 6)
// and a guard-only hit on a STATE=FAIL unrunnable run (rtb_branch_guard_only_fail).
const { KILL, INTERRUPT } = require("../run-tests-baseline-decide/when-builder");

const NO_WORD = ["launcher-setup-failed", "timeout", "interrupted-by-outer-watchdog"];
const DECOY = "root-decoy-or-worktree-change";
const GUARD = "command-guard-hit-only";

const passWord = (recordedExit) => (String(recordedExit === undefined || recordedExit === null ? "" : recordedExit) === "124"
  ? "pass-after-124" : "pass-after-other");

// The word a run that finished by itself reads as, by its exit code (rtb_branch_run_one's rc case).
function byExit(rc, recordedExit, failWord) {
  if (KILL.includes(rc)) return `inconclusive:kill-${rc}`;
  if (INTERRUPT.includes(rc)) return `inconclusive:rc-${rc}`;
  return failWord(rc, recordedExit);
}

// branchCacheResult(side, recordedExit) -> the cache word, or null when the old path caches nothing.
function branchCacheResult(side, recordedExit) {
  if (NO_WORD.includes(side.termination)) return null;
  if (side.termination === "unsupported") return "inconclusive:unsupported";
  if (side.hitKind === DECOY || (side.hitKind === GUARD && side.verdict !== "FAIL")) return "inconclusive:decoy";
  if (side.termination === "unrunnable") return "inconclusive:unrunnable";
  if (side.verdict === "PASS") return passWord(recordedExit);
  if (side.verdict === "SKIP") return "inconclusive:skip";
  if (side.verdict === "FAIL") return byExit(side.exitCode, recordedExit, () => "fails-alone");
  // A state-less result is read by its rc.
  return byExit(side.exitCode, recordedExit, (rc, ex) => {
    if (rc === 0) return passWord(ex);
    if (rc === 77) return "inconclusive:skip";
    return "fails-alone";
  });
}

// wordOfGroupI(output, exitCode, recordedExit) — the cache word of a final group i output; null for
// exec-setup-failed (never cached) and for needsBaseResult (the parser's word stands).
function wordOfGroupI(out, recordedExit, side) {
  if (!out || out.needsBaseResult) return undefined;
  if (out.decidedOutsideDecide) return passWord(recordedExit);
  if (out.detail === "exec-setup-failed") return null;
  return `inconclusive:kill-${side.exitCode}`;
}

module.exports = { branchCacheResult, wordOfGroupI };
