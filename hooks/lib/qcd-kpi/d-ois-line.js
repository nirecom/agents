"use strict";
// lang-check: ignore -- the Japanese wording below is user-facing output in the conversation language.
// The one line that tells the last measured D-OIS (#3383), shown to whoever decides on filing an issue: the QCD-KPI
// block, the filing dialogs and `bin/qcd-kpi d-ois-line`. It reads the ledger only and never measures. It states what
// the ledger holds, never why a value is missing or old: who measures and whether a timer runs are not known here.

const { resolveConvLang } = require("../conv-lang");
const { isStale } = require("./cadence");
const { shownLine, kindText, formatNumber } = require("./display");
const { ledgerExists, readRows } = require("./ledger");

const KPI_ID = "D-OIS";

const ENGLISH = {
  sep: ", ",
  reference: "reference",
  measured: (at) => `measured ${at}`,
  noTime: "measurement time unknown",
  old: "older than 48 hours, so not compared with its lines",
  later: (at, why) => `; a later run at ${at} gave no value (${why})`,
  failed: (at, why) => `no value; the last run at ${at} gave none (${why})`,
  none: "no value; nothing is recorded on this PC",
  unknownTime: "an unknown time",
  noReason: "no reason recorded",
  unreadable: (why) => `cannot be read${why ? ` (${why})` : ""}`,
  corrupt: (n) => `${n} broken ledger lines`,
};
const JAPANESE = {
  sep: "、",
  reference: "参考値",
  measured: (at) => `計測日時 ${at}`,
  noTime: "計測日時は不明",
  old: "48 時間より古い値のため、しきい値とは比べない",
  later: (at, why) => `。その後の ${at} の計測では値がない (${why})`,
  failed: (at, why) => `値がない。最後の ${at} の計測で値を得られなかった (${why})`,
  none: "値がない。この PC に記録がない",
  unknownTime: "日時不明",
  noReason: "理由の記録なし",
  unreadable: (why) => `読めない${why ? ` (${why})` : ""}`,
  corrupt: (n) => `台帳の壊れた行が ${n} 行`,
};
const wordsOf = (lang) => (lang === "japanese" ? JAPANESE : ENGLISH);

const oneLine = (v) => String(v).replace(/\s+/g, " ").trim();
const hasValue = (r) => typeof r.value === "number" && Number.isFinite(r.value);
const two = (n) => String(n).padStart(2, "0");

// localTime(iso) -> `YYYY-MM-DD HH:MM (UTC+09:00)` on this PC's clock, or null.
function localTime(iso) {
  const d = new Date(typeof iso === "string" ? iso : NaN);
  if (Number.isNaN(d.getTime())) return null;
  const off = -d.getTimezoneOffset();
  const zone = `UTC${off < 0 ? "-" : "+"}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())} (${zone})`;
}

function relation(row, w) {
  const s = shownLine(row);
  if (!s) return "within target";
  return `over ${kindText(s)}${s.line.reference ? ` (${w.reference})` : ""}`;
}

function valueText(row, now, w) {
  const value = `${formatNumber(row.value)}${row.unit ? ` ${oneLine(row.unit)}` : ""}`;
  const at = localTime(row.measured_at);
  if (at === null) return [value, w.noTime].join(w.sep);
  if (isStale("daily", row.measured_at, now)) return [value, w.measured(at), w.old].join(w.sep);
  return [value, relation(row, w), w.measured(at)].join(w.sep);
}

function describe(now, w) {
  if (!ledgerExists()) return w.none;
  const { rows, corrupt } = readRows();
  const own = rows.filter((r) => r.kpi_id === KPI_ID);
  if (own.length === 0) return corrupt > 0 ? w.unreadable(w.corrupt(corrupt)) : w.none;
  const last = own[own.length - 1];
  const valued = own.filter(hasValue).pop();
  const missing = (say) => say(localTime(last.measured_at) || w.unknownTime, last.reason ? oneLine(last.reason) : w.noReason);
  if (!valued) return missing(w.failed);
  return `${valueText(valued, now, w)}${valued === last ? "" : missing(w.later)}`;
}

// unreadableLine(lang, why) -> the line shown when the value cannot be had.
const unreadableLine = (lang, why) => `${KPI_ID}: ${wordsOf(lang).unreadable(why ? oneLine(why) : "")}`;

const referenceLabel = (lang) => wordsOf(lang).reference;

// dOisLine({now, lang}) -> one non-empty line, whatever the ledger holds; never throws. lang defaults to CONV_LANG;
// any other than "japanese" reads English.
function dOisLine({ now, lang } = {}) {
  let tongue = lang;
  try {
    if (tongue === undefined) tongue = resolveConvLang();
    return `${KPI_ID}: ${describe(now === undefined ? new Date() : new Date(now), wordsOf(tongue))}`;
  } catch (e) {
    return unreadableLine(tongue, (e && (e.code || e.message)) || "");
  }
}

module.exports = { dOisLine, unreadableLine, referenceLabel };
