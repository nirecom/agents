"use strict";
// Baseline of one KPI measurement. fixed: the set value. tracking: restored from the newest measured row of
// the same id and set version, moved only in the good direction; with no such row, this measurement.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// resolveBaseline(row, prevRow|null, value, setVersion) -> number | null
function resolveBaseline(row, prevRow, value, setVersion) {
  if (row.baseline && row.baseline.mode === "fixed") return row.baseline.value;
  const usable = prevRow && prevRow.status === "measured" && prevRow.kpi_set_version === setVersion && isNum(prevRow.baseline);
  const prev = usable ? prevRow.baseline : null;
  if (!isNum(value)) return prev;
  if (prev === null) return value;
  return row.good === "up" ? Math.max(prev, value) : Math.min(prev, value);
}

module.exports = { resolveBaseline };
