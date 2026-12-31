"use strict";
// The one display rule set of a QCD-KPI ledger row (#3228), shared by the injected block (hooks/lib/qcd-kpi/inject.js)
// and `bin/qcd-kpi show` (bin/lib/qcd-kpi/cli.js) so the two never disagree on a KPI's class or numbers.

// Drop ranks of the block's parts, lowest first: a spike part on the better side, a reference HARD, a WARN, a spike
// part on the worse side; a non-reference HARD (a promoted WARN included) drops last.
const RANK = { spikeBetter: 0, refHard: 1, warn: 2, spikeWorse: 3, hard: 4 };

const broken = (line) => !!(line && line.breached);

// shownLine(kpi) -> {kind, line, rank, promoted?} | null: the one line a KPI shows, non-reference HARD > promoted
// WARN (shown as HARD) > WARN > reference HARD; null when no line is broken.
function shownLine(kpi) {
  if (broken(kpi.hard) && !kpi.hard.reference) return { kind: "hard", line: kpi.hard, rank: RANK.hard };
  if (broken(kpi.warn) && kpi.warn.promoted && !kpi.warn.reference) return { kind: "hard", line: kpi.warn, rank: RANK.hard, promoted: true };
  if (broken(kpi.warn)) return { kind: "warn", line: kpi.warn, rank: RANK.warn };
  if (broken(kpi.hard)) return { kind: "refHard", line: kpi.hard, rank: RANK.refHard };
  return null;
}

// kindText(s) -> the class word of a shown line: `HARD`, `WARN`, or `HARD (WARN since YYYY-MM-DD)` when promoted.
function kindText(s) {
  if (s.promoted) return `HARD (WARN since ${typeof s.line.since === "string" ? s.line.since.slice(0, 10) : "n/a"})`;
  return s.kind === "warn" ? "WARN" : "HARD";
}

// formatNumber(v) -> string | null: two significant digits below 1 in magnitude, else one decimal; null for a
// non-finite or non-number value (the caller picks its own null text).
function formatNumber(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const a = Math.abs(v);
  if (a > 0 && a < 1) return String(Number(v.toPrecision(2)));
  return String(Math.round(v * 10) / 10);
}

// jevMark(kpi) -> " jev=unmeasured" for a KPI with a value whose Jev part is still unmeasured, else "".
function jevMark(kpi) {
  return kpi.jev_part === "unmeasured" && typeof kpi.value === "number" && Number.isFinite(kpi.value) ? " jev=unmeasured" : "";
}

const text = (v) => (v === null || v === undefined ? "n/a" : String(v));
// measuredAt(kpi) -> the full ledger time, so it can be passed on as it is (`growth --measured-at`); "n/a" without one.
const measuredAt = (kpi) => (typeof kpi.measured_at === "string" ? kpi.measured_at : "n/a");

// omittedItem(kpi) -> `<id> <WARN|HARD> owner=<PM id> at=<measured_at>`: what a broken KPI leaves in the `omitted:`
// line (#3331) when its own line is dropped; a promoted WARN is HARD, as on its own line.
function omittedItem(kpi) {
  return `${kpi.kpi_id} ${shownLine(kpi).kind === "warn" ? "WARN" : "HARD"} owner=${text(kpi.owner_pm)} at=${measuredAt(kpi)}`;
}

module.exports = { RANK, shownLine, kindText, formatNumber, jevMark, text, measuredAt, omittedItem };
