"use strict";
// bin/lib/codex-review-loop/review-rounds.js — reading of the step-wide review record (#2938, #3143
// schema v2: one row per (reentry, round); #2929 v3 adds scope). Pure functions over rows; file I/O lives in review-rounds-store.js.

const path = require("path");
const { REENTRY_CAUSES } = require(path.join(__dirname, "..", "..", "..", "hooks", "workflow-state", "reentry", "constants"));

// NON_APPROVED_VERDICT per format — mirrors the Parameters tables of skills/_shared/codex-review-loop.md.
// #3077: outline has two non-approvals (no viable alternative / every other reason), so its entry is a list.
const NON_APPROVED_VERDICT = {
  "outline-plan": Object.freeze(["MISSING_ALTERNATIVE", "NEEDS_REVISION"]),
  "detail-plan": "NEEDS_REVISION",
  "security-plan": "NEEDS_REVISION",
  "test-review": "NEEDS_REVISION",
  "pm-review": "NOT_OK",
};
// The pm-review round cap (#3144 S3-4) — mirrors the pm-review column of the same Parameters table.
const PM_REVIEW_CAP = 2;

// #2929 Step 7: the v3 review scope of a row; an extra-delta round is outside the round cap.
const SCOPES = Object.freeze(["full", "delta", "extra-delta"]);

const isNonApproved = (verdict, format) => verdict === "NEEDS_REVISION" || [].concat(NON_APPROVED_VERDICT[format]).includes(verdict);

const isObj = (r) => r !== null && typeof r === "object";
// A pre-#3143 (v1) row: one round of reentry 0, keyed by its own loop_cycle / row_no.
const isLegacy = (r) => isObj(r) && !("reentry" in r) && Number.isInteger(r.loop_cycle) && Number.isInteger(r.row_no);

function wellFormed(r) {
  if (isLegacy(r)) return true;
  if (!isObj(r) || !Number.isInteger(r.reentry) || r.reentry < 0 || !Number.isInteger(r.round) || r.round < 1) return false;
  return r.reentry === 0 ? r.reentry_cause === "" : REENTRY_CAUSES.includes(r.reentry_cause);
}

const isExtraDelta = (r) => isObj(r) && !isLegacy(r) && r.scope === SCOPES[2];
const reentryOf = (r) => (isLegacy(r) ? 0 : r.reentry);
const keyOf = (r) => (isLegacy(r) ? `legacy:${r.loop_cycle}/${r.row_no}` : `${r.reentry}/${r.round}`);
const inWindow = (r, openAt) => !openAt || (typeof r.at === "string" && r.at >= openAt);

// dedup(rows, openAt) -> {uniq, duplicates, bad}: the well-formed rows at or after openAt, first per key.
function dedup(rows, openAt) {
  const seen = new Set();
  const uniq = [];
  let duplicates = 0;
  let bad = 0;
  for (const r of rows) {
    if (!wellFormed(r)) { bad += 1; continue; }
    if (!inWindow(r, openAt)) continue;
    if (seen.has(keyOf(r))) { duplicates += 1; continue; }
    seen.add(keyOf(r));
    uniq.push(r);
  }
  return { uniq, duplicates, bad };
}

// roundsInWindow(rows, openAt) -> the distinct rows of the window, whatever their reentry.
const roundsInWindow = (rows, openAt) => dedup(rows, openAt).uniq;

// roundsInReentry(rows, reentry, openAt) -> the distinct rounds of reentry in the window.
const roundsInReentry = (rows, reentry, openAt) => roundsInWindow(rows, openAt).filter((r) => reentryOf(r) === reentry);

// summarizeRows(rows, {openAt, unreadable}) — counts by (reentry, round); repeats are duplicate_rows.
function summarizeRows(rows, opts) {
  const o = opts || {};
  const { uniq, duplicates, bad } = dedup(rows, o.openAt);
  const byScope = {};
  for (const r of uniq) {
    const s = isExtraDelta(r) ? SCOPES[2] : SCOPES.includes(r.scope) ? r.scope : "full";
    byScope[s] = (byScope[s] || 0) + 1;
  }
  return {
    rows: uniq.length,
    by_scope: byScope,
    by_source: {
      codex: uniq.filter((r) => r.source === "codex").length,
      cc_fallback: uniq.filter((r) => r.source === "cc-fallback").length,
    },
    fingerprints: uniq.map((r) => ({
      reentry: reentryOf(r), round: isLegacy(r) ? r.row_no : r.round, fingerprint: r.fingerprint === undefined ? null : r.fingerprint,
    })),
    last: uniq.length ? uniq[uniq.length - 1] : null,
    duplicate_rows: duplicates,
    unreadable_rows: bad + (o.unreadable || 0),
  };
}

function summarize({ sid, format }) {
  const { readRows } = require("./review-rounds-store");
  const { parsed, unreadable } = readRows(sid, format);
  return summarizeRows(parsed, { unreadable });
}

module.exports = {
  NON_APPROVED_VERDICT, PM_REVIEW_CAP, SCOPES, isNonApproved, isLegacy, isExtraDelta, summarizeRows, summarize,
  roundsInReentry, roundsInWindow,
};
