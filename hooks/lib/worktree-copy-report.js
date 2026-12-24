"use strict";
// Bounded form of the copyInclude() result (#2826), and the reader of its exact totals.

// The JSON stays within 64 KiB (4 KiB is left for the fixed fields) because it travels in one environment
// variable: Linux caps one at 128 KiB, and 130,000 characters were measured to arrive whole on Windows.
const LIST_BUDGET_BYTES = { copied: 32 * 1024, denied: 14 * 1024, errors: 14 * 1024 };
const ERROR_MAX_CHARS = 300;

function listOf(report, key) {
  return report && Array.isArray(report[key]) ? report[key] : [];
}

function fitList(items, budget) {
  let left = budget;
  return items.filter((item) => {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (size > left) return false;
    left -= size;
    return true;
  });
}

function shortenError(text) {
  return text.length > ERROR_MAX_CHARS ? `${text.slice(0, ERROR_MAX_CHARS)}…(truncated)` : text;
}

function boundCopyReport(result) {
  return {
    copied: fitList(result.copied, LIST_BUDGET_BYTES.copied),
    denied: fitList(result.denied, LIST_BUDGET_BYTES.denied),
    errors: fitList(result.errors.map(shortenError), LIST_BUDGET_BYTES.errors),
    recursionBlocked: result.recursionBlocked,
    totals: {
      copied: result.copied.length,
      skipped: result.skipped.length,
      denied: result.denied.length,
      errors: result.errors.length,
    },
  };
}

function reportTotal(report, key) {
  const listed = listOf(report, key).length;
  const total = report && report.totals ? report.totals[key] : undefined;
  return Number.isInteger(total) && total >= 0 ? Math.max(total, listed) : listed;
}

module.exports = { boundCopyReport, reportTotal };
