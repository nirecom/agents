"use strict";
// WARN promotion (#3328 S5): a non-reference WARN broken through PROMOTE_AFTER_DAYS local calendar days is shown as
// HARD. Only measure decides it and writes the result as the row's `warn`; the injected block and show only display it.
// The run walks the id's normalized series back: an unmeasured row passes through; an unbroken, empty or reference
// row, or a row of another definition_hash, ends it.

const PROMOTE_AFTER_DAYS = 7;

const broken = (line) => !!(line && line.breached);

// localDay(iso) -> the host-local calendar day as a whole number, so a DST hour never shifts the count.
function localDay(iso) {
  const d = new Date(iso);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

function endsRun(r, hash) {
  return r.status === "empty" || !broken(r.warn) || !!r.warn.reference || r.definition_hash !== hash;
}

// warnState(series, current) -> {breached, terms, reference, since, promoted}; series is oldest first without current.
function warnState(series, current) {
  const w = current.warn || {};
  const out = { breached: broken(w), terms: Array.isArray(w.terms) ? w.terms.slice() : [], reference: !!w.reference, since: null, promoted: false };
  if (!out.breached || out.reference) return out;
  let since = current.measured_at;
  for (let i = (series || []).length - 1; i >= 0; i--) {
    const r = series[i];
    if (r.status === "unmeasured") continue;
    if (endsRun(r, current.definition_hash)) break;
    since = r.measured_at;
  }
  out.since = since;
  out.promoted = localDay(since) + PROMOTE_AFTER_DAYS <= localDay(current.measured_at);
  return out;
}

module.exports = { PROMOTE_AFTER_DAYS, warnState };
