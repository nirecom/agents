"use strict";
// Baseline of one KPI measurement. fixed: the set value. tracking: restored from the newest measured row of
// the same id and definition_hash, moved only in the good direction; with no such row, this measurement.
// A set version change that keeps a row's meaning therefore keeps its baseline.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// resolveBaseline(row, prevRow|null, value, definitionHash) -> number | null
function resolveBaseline(row, prevRow, value, definitionHash) {
  if (row.baseline && row.baseline.mode === "fixed") return row.baseline.value;
  const usable = prevRow && prevRow.status === "measured" && prevRow.definition_hash === definitionHash && isNum(prevRow.baseline);
  const prev = usable ? prevRow.baseline : null;
  if (!isNum(value)) return prev;
  if (prev === null) return value;
  return row.good === "up" ? Math.max(prev, value) : Math.min(prev, value);
}

module.exports = { resolveBaseline };
