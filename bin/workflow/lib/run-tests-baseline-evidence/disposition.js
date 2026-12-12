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
// #2956 table 1: a file-level verdict (no case lines to compare) is auto for these details only;
// new-case-failure-on-branch is never in the allow-list, so it stays pending.
const FILE_VERDICT_CLASS = "file-verdict-preexisting";
const AUTO_FILE_VERDICT = new Set(["test-file-changed", "no-case-records"]);
const RENAME_SUFFIX_RE = /-via-rename:.*$/;

const BASIS = { PROOF: "baseline-preexisting", AUTO: "baseline-auto-accepted" };
const NOTE_MAX = 200;

// dispositionOf({ class, detail }) — "proof" | "auto" | "rerun" | "pending".
function dispositionOf(e) {
  if (PROOF_CLASSES.includes(e.class)) return "proof";
  if (AUTO_CLASSES.includes(e.class)) return "auto";
  if (e.class === FILE_VERDICT_CLASS) {
    return AUTO_FILE_VERDICT.has(String(e.detail).replace(RENAME_SUFFIX_RE, "")) ? "auto" : "pending";
  }
  if (e.class !== "undetermined") return "pending";
  if (AUTO_UNDETERMINED.has(e.detail)) return "auto";
  // A re-run request holds under a rename source too; auto stays exact so a suffixed auto detail is pending.
  const base = String(e.detail).replace(RENAME_SUFFIX_RE, "");
  if (RERUN_UNDETERMINED.has(base) || RERUN_STATE_RE.test(base)) return "rerun";
  return "pending";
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

// The #3067 allowlist. #3072 replaced it with base_observation (isApprovable (b)); it stays only as the
// oracle of the boundary tests, which check that (b) over decide's outputs is exactly this set.
const APPROVABLE_UNDETERMINED = new Set(["unrunnable-at-base", "ambiguous-exit-124", "ambiguous-exit-142"]);
// Named exceptions of (b): a rename-sourced detail keeps #3067's fail-closed; compare-failed observed nothing.
const NOT_APPROVABLE_UNDETERMINED = new Set(["compare-failed"]);
// A state detail outside RERUN_STATE_RE (dispositionOf's rerun) was never in #3067's allowlist either.
const STATE_AT_BASE_RE = /^state-[\s\S]*-at-base$/;

// isApprovable({ class, detail, base_observation }) — a row the user may approve without a base observation:
// (a) a re-run request (rename suffix stripped), or (b) a pending undetermined row whose base ran but
// never completed (base_observation=not-observed), minus the named exceptions.
function isApprovable(e) {
  const d = dispositionOf(e);
  if (d === "rerun") return true;
  if (d !== "pending" || e.class !== "undetermined" || e.base_observation !== "not-observed") return false;
  return !RENAME_SUFFIX_RE.test(String(e.detail)) && !NOT_APPROVABLE_UNDETERMINED.has(e.detail)
    && !STATE_AT_BASE_RE.test(String(e.detail));
}

// isApprovableKind(e) — isApprovable with the observation set aside (as if not-observed): the rows an
// unknown observation keeps from approval (approval.js turns them into the re-run message).
function isApprovableKind(e) {
  return isApprovable(Object.assign({}, e, { base_observation: "not-observed" }));
}

// approvable(entries) — { ok, rows, blocking }: ok only when every row is proof, auto or approvable
// and at least one row is approvable; blocking lists the unapprovable pending rows.
function approvable(entries) {
  const rows = [];
  const blocking = [];
  for (const e of entries) {
    if (isApprovable(e)) rows.push(e);
    else if (dispositionOf(e) === "pending") blocking.push(e);
  }
  return { ok: rows.length > 0 && blocking.length === 0, rows, blocking };
}

// sanitizeNote(text) — one line of at most NOTE_MAX chars, or null when nothing is left.
function sanitizeNote(text) {
  if (typeof text !== "string") return null;
  const one = text.replace(/[\r\n]+/g, " ").trim().slice(0, NOTE_MAX);
  return one === "" ? null : one;
}

module.exports = {
  BASIS, NOTE_MAX, AUTO_UNDETERMINED, APPROVABLE_UNDETERMINED,
  dispositionOf, aggregate, isApprovable, isApprovableKind, approvable, sanitizeNote,
};
