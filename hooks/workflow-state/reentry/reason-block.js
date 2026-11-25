"use strict";
// Wording of the RESET_FROM gate's answers (#2852, #3143). The ask block gives the user what the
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
  const recent = rows.slice(-RECENT_ROWS);
  if (recent.length > 0) {
    lines.push(`recent resets (last ${recent.length}):`);
    for (const row of recent) lines.push(`- #${d(row.seq)} ${d(row.at)} -> ${d(row.from_step)} ${d(row.reason)}`);
  }
  return lines.join("\n");
}

module.exports = { resetRows, allowReason, askReason };
