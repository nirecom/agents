"use strict";
// disposition.js — the #2688 allow-list: what `record` does with each classified failing test.
// proof: a base copy failed too; auto: a known cause that is no evidence against the change
// (completes, disclosed in the PR body); rerun: the classification itself did not finish
// (exit 8, or 10 when the same interval made no progress: prior.js); pending: anything else,
// unknown details included (fail-closed).

const PROOF_CLASSES = ["preexisting", "preexisting-inherited"];
const AUTO_CLASSES = ["flaky-timeout-on-branch"];
const AUTO_UNDETERMINED = new Set([
  "ambiguous-exit-137",
  "ambiguous-exit-143",
  "skip-at-base",
  "unsupported-at-base",
  "base-launcher-predates-result-conversion",
  "timeout-at-base",
  "root-decoy-hit-at-base",
  "root-decoy-hit-on-branch",
  "home-claude-ref",
  "exceeds-budget",
]);
const RERUN_UNDETERMINED = new Set(["budget-exhausted", "worktree-create-failed", "exec-setup-failed"]);
const RERUN_STATE_RE = /^state-[A-Za-z0-9_]+-at-base$/;
const FILE_VERDICT_CLASS = "file-verdict-preexisting";
const RENAME_SUFFIX_RE = /-via-rename:.*$/;
const DIFF_OUTSIDE = "diff-outside";
const SCOPES = ["outside", "inside", "undeterminable"];
const EXCEEDS_BUDGET = "exceeds-budget";

const BASIS = { PROOF: "baseline-preexisting", AUTO: "baseline-auto-accepted" };
const NOTE_MAX = 200;

// Named exceptions of unverifiable(): a rename-sourced detail stays fail-closed; compare-failed observed nothing.
const NOT_APPROVABLE_UNDETERMINED = new Set(["compare-failed"]);
// A state detail outside RERUN_STATE_RE (dispositionOf's rerun) is no unverifiable row either.
const STATE_AT_BASE_RE = /^state-[\s\S]*-at-base$/;

// unverifiable(e) — a row no base comparison can settle (#3093 S6): a file verdict without case records,
// or an undetermined row whose base ran but never completed (base_observation=not-observed), minus the
// named exceptions. Its test's diff scope decides it (scope: test-diff-scope, #3093 S5).
function unverifiable(e) {
  const detail = String(e.detail);
  if (e.class === FILE_VERDICT_CLASS) return detail.replace(RENAME_SUFFIX_RE, "") === "no-case-records";
  return e.class === "undetermined" && e.base_observation === "not-observed" && !RENAME_SUFFIX_RE.test(detail)
    && !NOT_APPROVABLE_UNDETERMINED.has(detail) && !STATE_AT_BASE_RE.test(detail);
}

// dispositionOf({ class, detail, base_observation, scope }) — "proof" | "auto" | "rerun" | "pending".
function dispositionOf(e) {
  if (PROOF_CLASSES.includes(e.class)) return "proof";
  if (AUTO_CLASSES.includes(e.class)) return "auto";
  // test-file-changed stays pending whatever its scope (#2956 kept): the test itself changed on the
  // branch, so the base copy that failed is not the test that fails now.
  if (e.class === FILE_VERDICT_CLASS) return unverifiable(e) && e.scope === "outside" ? "auto" : "pending";
  if (e.class !== "undetermined") return "pending";
  if (e.detail === EXCEEDS_BUDGET && e.scope === "inside") return "pending";
  if (AUTO_UNDETERMINED.has(e.detail)) return "auto";
  // A re-run request holds under a rename source too; auto stays exact so a suffixed auto detail is pending.
  const base = String(e.detail).replace(RENAME_SUFFIX_RE, "");
  if (RERUN_UNDETERMINED.has(base) || RERUN_STATE_RE.test(base)) return "rerun";
  return unverifiable(e) && e.scope === "outside" ? "auto" : "pending";
}

// autoCause(e) — the cause an auto row is disclosed under.
function autoCause(e) {
  return unverifiable(e) && e.scope === "outside" ? `${e.detail} (${DIFF_OUTSIDE})` : e.detail;
}

// aggregate(entries) — { verdict: "pending"|"rerun"|"record", count, basis }.
// Any pending wins over any rerun request; a record is auto-accepted when any row is.
function aggregate(entries) {
  const by = { proof: [], auto: [], rerun: [], pending: [] };
  for (const e of entries) by[dispositionOf(e)].push(e);
  if (by.pending.length > 0) return { verdict: "pending", count: by.pending.length, basis: null };
  if (by.rerun.length > 0) return { verdict: "rerun", count: by.rerun.length, basis: null };
  return { verdict: "record", count: by.auto.length, basis: by.auto.length > 0 ? BASIS.AUTO : BASIS.PROOF };
}

// isBlockRow(e) — a row the user may accept (#3093 S6): an unverifiable or test-file-changed row, an inside
// exceeds-budget row, or a re-run row (a re-run can keep failing the same way, so it needs a way out).
// Its scope and digest bind the accept (commit gate).
function isBlockRow(e) {
  const d = dispositionOf(e);
  if (d === "rerun") return true;
  if (d !== "pending") return false;
  const isFv = e.class === FILE_VERDICT_CLASS;
  return unverifiable(e) || e.detail === EXCEEDS_BUDGET
    || (isFv && String(e.detail).replace(RENAME_SUFFIX_RE, "") === "test-file-changed");
}

// isDiffBound(e) — a row whose scope and digest the commit gate re-computes: a block row, or an outside row
// that would not be auto once a later edit put it inside the diff.
function isDiffBound(e) {
  return isBlockRow(e)
    || (e.scope === "outside" && dispositionOf(e) === "auto" && dispositionOf({ ...e, scope: "inside" }) !== "auto");
}

// sanitizeNote(text) — one line of at most NOTE_MAX chars, or null when nothing is left.
function sanitizeNote(text) {
  if (typeof text !== "string") return null;
  const one = text.replace(/[\r\n]+/g, " ").trim().slice(0, NOTE_MAX);
  return one === "" ? null : one;
}

module.exports = {
  BASIS, NOTE_MAX, AUTO_UNDETERMINED, DIFF_OUTSIDE, SCOPES,
  dispositionOf, unverifiable, autoCause, aggregate, isBlockRow, isDiffBound, sanitizeNote,
};
