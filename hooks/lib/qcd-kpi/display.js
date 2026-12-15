"use strict";
// The one display rule set of a QCD-KPI ledger row (#3228), shared by the injected block (hooks/lib/qcd-kpi/inject.js)
// and `bin/qcd-kpi show` (bin/lib/qcd-kpi/cli.js) so the two never disagree on a KPI's class or numbers.

// Drop ranks of a shown line: a reference HARD drops first, a non-reference HARD last.
const RANK = { refHard: 0, soft: 1, hard: 2 };

const broken = (line) => !!(line && line.breached);

// shownLine(kpi) -> {kind, line, rank} | null: the one line a KPI shows, non-reference HARD > SOFT > reference HARD;
// null when no line is broken.
function shownLine(kpi) {
  if (broken(kpi.hard) && !kpi.hard.reference) return { kind: "hard", line: kpi.hard, rank: RANK.hard };
  if (broken(kpi.soft)) return { kind: "soft", line: kpi.soft, rank: RANK.soft };
  if (broken(kpi.hard)) return { kind: "refHard", line: kpi.hard, rank: RANK.refHard };
  return null;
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

module.exports = { RANK, shownLine, formatNumber, jevMark };
