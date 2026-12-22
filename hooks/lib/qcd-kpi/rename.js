"use strict";
// The one QCD-KPI rename table (#3328): an old id maps to its identifier id, and a pre-#3328 ledger row's `soft`
// line is the `warn` line. Every reader of the ledger and of a set goes through it; no ledger file is rewritten.

const RENAMES = Object.freeze({
  Q1: "D-OIS", Q2: "Q-XFD", Q3: "Q-CFR", Q4: "Q-ORC", Q5: "Q-ROP", Q6: "D-TTR",
  Q7: "C-UWT", D1: "D-CLT", C1: "C-RTT", C2: "C-RTR", C3: "C-TCR",
});

function canonicalId(id) {
  return Object.prototype.hasOwnProperty.call(RENAMES, id) ? RENAMES[id] : id;
}

// normalizeRow(row) -> a new row with the canonical kpi_id and `warn` in place of `soft`; the input is untouched.
function normalizeRow(row) {
  const out = Object.assign({}, row);
  if (typeof out.kpi_id === "string") out.kpi_id = canonicalId(out.kpi_id);
  if (Object.prototype.hasOwnProperty.call(out, "soft")) {
    if (!Object.prototype.hasOwnProperty.call(out, "warn")) out.warn = out.soft;
    delete out.soft;
  }
  return out;
}

module.exports = { RENAMES, canonicalId, normalizeRow };
