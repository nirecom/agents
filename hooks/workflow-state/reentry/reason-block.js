"use strict";
// Wording of the RESET_FROM gate's answers (#2852, #3143, #3038). The ask block gives the user what the
// approval needs: this reset, why it asks, how many resets came before and the recent history.

const { toDisplayLine: d } = require("../../lib/display-line");
const { REENTRY_LIMIT } = require("./constants");

const RECENT_ROWS = 5;

// resetRows(events) -> [{ seq, at, from_step, reason }] of the recorded reset events.
function resetRows(events) {
  return (events || []).filter((e) => e && e.kind === "reset").map((e) => ({
    seq: e.seq, at: typeof e.at === "string" ? e.at : "", from_step: e.from_step, reason: String(e.reason || ""),
  }));
}

// lastReview(sid, step, view) -> {row, residual}: the latest row of the step's record formats in the
// current window and whether it left concerns; residual null when a record cannot be read.
function lastReview(sid, step, view) {
  const { rowsFor, windowFor, lastRowIn, residualOf } = require("./round-record");
  const events = (view && view.events) || [];
  const win = windowFor(view, events, step);
  let row = null;
  let residual = false;
  for (const rows of Object.values(rowsFor(sid, step))) {
    if (rows === null) return { row, residual: null };
    const last = lastRowIn(rows, win);
    if (last && (!row || String(last.at || "") >= String(row.at || ""))) row = last;
    residual = residual || residualOf(rows, win);
  }
  return { row, residual: row ? residual : null };
}

// noteOf(events, step) -> the reentry note recorded after the step's anchor, or null.
function noteOf(events, step) {
  const { anchorOf } = require("./anchor");
  const a = anchorOf(events, step);
  const from = a ? Number(a.seq) || 0 : -Infinity;
  const notes = events.filter((e) => e && e.kind === "reentry_note" && e.step === step && (Number(e.seq) || 0) > from);
  return notes.length ? notes[notes.length - 1] : null;
}

// limitFactLines(result) — #3267 S10: per limit step, whether its last review left concerns, the open HIGH
// count, the files changed after that review and the reentry note. Any read failure says unknown.
function limitFactLines(result) {
  const f = result && result.facts;
  const limit = Array.isArray(result && result.limit) ? result.limit : [];
  if (!f || !f.sid || !limit.length) return [];
  const { changedSince } = require("./changed-files");
  const events = (f.view && Array.isArray(f.view.events)) ? f.view.events : [];
  return limit.map((step) => {
    try {
      const { row, residual } = lastReview(f.sid, step, f.view);
      const high = row && Number.isInteger(row.open_high) ? row.open_high : "unknown";
      const files = row && row.head && f.repoDir ? changedSince(f.repoDir, row.head) : null;
      const changed = files === null ? "not listed" : `${files.length}${files.length ? ` (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", ..." : ""})` : ""}`;
      const note = noteOf(events, step);
      return `- ${d(step)}: concerns left at the last review: ${residual === null ? "unknown" : residual ? "yes" : "no"}; ` +
        `open HIGH: ${d(high)}; files changed after it: ${d(changed)}; reentry note: ${note ? d(`${note.cause} / searched: ${note.searched}`) : "not recorded"}`;
    } catch {
      return `- ${d(step)}: the last review cannot be read`;
    }
  });
}

function allowReason(target) {
  return `RESET_FROM_${target}: no step reaches the reentry limit (${REENTRY_LIMIT}) with this reset.`;
}

// askReason(target, reason, result) — the multi-line block shown with the permission prompt.
function askReason(target, reason, result) {
  const rows = Array.isArray(result && result.rows) ? result.rows : [];
  const lines = [
    `RESET_FROM_${d(target)} needs your approval: ${d(String(reason || "").trim())}`,
    `why: ${d((result && result.why) || "unknown")}`,
    `reset count: ${rows.length} before this one`,
  ];
  // #3038 S2-3: a structural ask that also hits the limit shows both; one approval crosses both.
  if (result && result.structural) {
    const limit = Array.isArray(result.limit) ? result.limit : [];
    lines.push(
      `structural reason: ${d(result.structural)}`,
      `reentry limit (${REENTRY_LIMIT}) reached by this reset: ${d(limit.join(", "))}`,
      "approving this ask approves both: the structural reason above and another reentry of those steps.",
    );
  }
  const facts = limitFactLines(result);
  if (facts.length) lines.push("steps at the reentry limit after this reset:", ...facts);
  const recent = rows.slice(-RECENT_ROWS);
  if (recent.length > 0) {
    lines.push(`recent resets (last ${recent.length}):`);
    for (const row of recent) lines.push(`- #${d(row.seq)} ${d(row.at)} -> ${d(row.from_step)} ${d(row.reason)}`);
  }
  return lines.join("\n");
}

module.exports = { resetRows, allowReason, askReason };
