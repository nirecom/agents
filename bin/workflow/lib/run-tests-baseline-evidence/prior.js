"use strict";
// prior.js — the kept classification of the same interval (#3088). An interval is one run_tests seq on
// one HEAD against one merge base: `failing` hands its classification back (PRIOR_KEY / PRIOR lines) so
// the CLI carries the classified rows, and `record` stops with exit 10 when a re-run of the interval
// leaves at least as many re-run requests as the run before it. A base that could not be resolved on
// both runs of the same seq and HEAD is the same interval for that stop (sameInterval), but never carries.

const path = require("path");
const { SCOPES, dispositionOf } = require(path.join(__dirname, "disposition"));

const RENAME_SUFFIX_RE = /-via-rename:.*$/;
const BUDGET_DETAILS = new Set(["budget-exhausted", "exceeds-budget"]);
const ENV_DETAILS = new Set(["worktree-create-failed", "exec-setup-failed"]);
const STATE_RE = /^state-.*-at-base$/;

const isSha = (v) => typeof v === "string" && v !== "";

// comparable(prior, seq, head, base) — the prior classification belongs to this very interval.
function comparable(prior, seq, head, base) {
  if (!prior || typeof prior !== "object" || !Array.isArray(prior.entries)) return false;
  if (!Number.isInteger(prior.seq) || prior.seq !== seq) return false;
  return isSha(head) && isSha(base) && prior.head === head && prior.base === base;
}

// sameInterval(prior, seq, head, base) — comparable, or the same seq and HEAD with no base on either side.
function sameInterval(prior, seq, head, base) {
  if (comparable(prior, seq, head, base)) return true;
  if (!prior || typeof prior !== "object" || !Array.isArray(prior.entries)) return false;
  if (!Number.isInteger(prior.seq) || prior.seq !== seq) return false;
  return isSha(head) && prior.head === head && prior.base == null && base == null;
}

function rerunCount(entries) {
  return (Array.isArray(entries) ? entries : []).filter((e) => dispositionOf(e) === "rerun").length;
}

// priorLines(entry) — `PRIOR_KEY\t<head>\t<base>` then one `PRIOR\t<carry|rerun>\t<attempted>\t<class>\t
// <detail>\t<count>\t<head-json>\t<obs>\t<scope>\t<scope_digest>\t<path>` per entry; none unless the kept
// seq is the current one. An entry without a known scope carries undeterminable / `-` (#3093).
function priorLines(entry) {
  const bc = entry && entry.baseline_classification;
  if (!bc || !comparable(bc, entry.updated_seq, bc.head, bc.base)) return [];
  const rows = bc.entries.map((e) => {
    const nl = e.new_lines || {};
    const known = SCOPES.includes(e.scope) && typeof e.scope_digest === "string" && e.scope_digest !== "";
    return ["PRIOR", dispositionOf(e) === "rerun" ? "rerun" : "carry", e.attempted === true ? "1" : "0",
      e.class, e.detail, String(Number.isInteger(nl.count) ? nl.count : 0), JSON.stringify(Array.isArray(nl.head) ? nl.head : []),
      e.base_observation, known ? e.scope : "undeterminable", known ? e.scope_digest : "-", e.path].join("\t");
  });
  return [`PRIOR_KEY\t${bc.head}\t${bc.base}`].concat(rows);
}

// noProgressReason(entries, opts) — the exit-10 text: one NO_PROGRESS line per re-run row, then the way out
// per detail; opts.baseUnresolved adds the merge-base guidance.
function noProgressReason(entries, opts) {
  const rerun = (Array.isArray(entries) ? entries : []).filter((e) => dispositionOf(e) === "rerun");
  const details = rerun.map((e) => String(e.detail).replace(RENAME_SUFFIX_RE, ""));
  const lines = [`${rerun.length} failing test(s) still could not be classified, no fewer than the previous run on the same HEAD, merge base and /run-tests result; stopped (no progress)`];
  rerun.forEach((e) => lines.push(`NO_PROGRESS: ${e.path} detail=${e.detail} attempted=${e.attempted === true ? 1 : 0}`));
  if (opts && opts.baseUnresolved === true) {
    lines.push("The merge base could not be resolved, so no classification could be carried and the base side could not run: confirm the merge base (see /run-tests RNT-1; bin/workflow/record-merge-base-baseline), then re-run bin/run-tests-baseline.");
  }
  if (details.some((d) => BUDGET_DETAILS.has(d))) {
    lines.push("budget-exhausted: run /run-tests to completion so the duration is measured, or pass --per-test-timeout at or under the branch limit so a hang is recorded as a timeout, or fix or split the test.");
    lines.push("A row with attempted=0 was not launched this run; to reach it, apply one of the above to the attempted=1 rows, then re-run bin/run-tests-baseline.");
  }
  if (details.some((d) => ENV_DETAILS.has(d) || STATE_RE.test(d))) {
    lines.push("worktree-create-failed / exec-setup-failed / state-*-at-base: fix the environment, then re-run bin/run-tests-baseline.");
  }
  lines.push("root-decoy-hit-at-base and home-claude-ref are auto-accepted (listed under Unverified tests), so they never cause this exit.");
  lines.push("When none of the above clears a row, the user can accept it unchecked with the RUN_TESTS_UNRUNNABLE_ACCEPTED sentinel (only when every other failing test is settled).");
  return lines.join("\n");
}

module.exports = { comparable, sameInterval, rerunCount, priorLines, noProgressReason };
