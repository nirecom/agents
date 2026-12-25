"use strict";
// bin/lib/review-baseline/scope.js — the scope of the next loop round from the recorded version and
// the round record (#2929). Pure; the loop reads it through `review-baseline scope`.

const isObj = (r) => r !== null && typeof r === "object";
const isLegacy = (r) => isObj(r) && !("reentry" in r) && Number.isInteger(r.loop_cycle);
const reentryOf = (r) => (isLegacy(r) ? 0 : r.reentry);
const inWindow = (r, openAt) => !openAt || (typeof r.at === "string" && r.at >= openAt);
const isExtraDelta = (r) => isObj(r) && !isLegacy(r) && r.scope === "extra-delta";
const roundKey = (r) => (isLegacy(r) ? `legacy:${r.loop_cycle}/${r.row_no}` : r.round);
const currentRows = (rows, reentry, openAt) =>
  (rows || []).filter((r) => isObj(r) && reentryOf(r) === (reentry || 0) && inWindow(r, openAt));

// roundBudgetLeft({rows, reentry, openAt}) -> whether the loop can still run a round of this reentry and
// window. The cap is the last row's own `cap`; rows recorded before `cap` existed count as used up.
function roundBudgetLeft({ rows, reentry, openAt }) {
  const cur = currentRows(rows, reentry, openAt);
  if (!cur.length) return true;
  if (cur.some(isExtraDelta)) return false;
  const caps = cur.map((r) => r.cap).filter((c) => Number.isInteger(c) && c > 0);
  if (!caps.length) return false;
  if (cur[cur.length - 1].exit === 0) return true;
  return new Set(cur.map(roundKey)).size < caps[caps.length - 1];
}

// decideLoopScope({recorded, versionRun, changed, rows, reentry, openAt}) -> {scope} | {error, exit: 11}.
// versionRun: the run that recorded the version. Without its row the verdict of that version is lost, and an
// earlier row (an approval of another version) must not answer for it; a missing versionRun is the same error.
function decideLoopScope({ recorded, versionRun, changed, rows, reentry, openAt }) {
  if (!recorded) return { scope: "full" };
  const all = (rows || []).filter(isObj);
  if (!all.length) return { error: "a review version is recorded but the round record has no row", exit: 11 };
  if (!versionRun || !all.some((r) => r.run_id === versionRun)) {
    return { error: "a review version is recorded but the round record has no row of the round that reviewed it", exit: 11 };
  }
  if (!changed) return { scope: "unchanged" };
  const cur = currentRows(all, reentry, openAt);
  if (!cur.length) return { scope: "delta" };
  if (cur.some(isExtraDelta)) return { scope: "extra-exhausted" };
  return { scope: cur[cur.length - 1].exit === 0 ? "extra-delta" : "delta" };
}

module.exports = { decideLoopScope, roundBudgetLeft };
