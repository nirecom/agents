"use strict";
// QCD-KPI block of the PM injection (#3228 S8): reads only the QCD-KPI ledger and lists the broken
// SOFT/HARD lines in priority order, one `unmeasured:` line, or the no-ledger line (ran / installed but never
// ran / not installed, from hooks/lib/nightly-jobs-files). Null when there is
// nothing to say. At most MAX_BYTES; lowest-priority rows drop first and the last line counts them, and an
// over-long `unmeasured:` line keeps its leading ids plus a `+N more` count instead of being dropped.
// Throws on an unreadable ledger; the caller (pm-instructions/inject.js) fails open.

const { loadDefaultEnv } = require("../load-env");
const { resolveConvLang } = require("../conv-lang");
const { isStale } = require("./cadence");
const { ledgerExists, readRows, latestById } = require("./ledger");
const { logExists, markerExists } = require("../nightly-jobs-files");

const MAX_BYTES = 2048;
const DEFAULT_MAX_SESSIONS = 5;
const NO_LEDGER = "no QCD-KPI ledger (nightly jobs not installed)";
const NO_LEDGER_RAN = "no QCD-KPI ledger (nightly jobs ran but wrote none; see nightly-jobs.jsonl)";
const NO_LEDGER_NEVER_RAN = "no QCD-KPI ledger (nightly jobs installed but never ran; check the scheduled task)";
// The only display table of the reference label; an unknown language falls back to `reference`.
// lang-check: ignore -- the Japanese reference label is user-facing output pinned by tests (functional data).
const REFERENCE_LABEL = { japanese: "参考値" };

function maxSessions() {
  loadDefaultEnv();
  const n = Number.parseInt(String(process.env.QCD_MAX_SESSIONS || ""), 10);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_SESSIONS;
}

function referenceLabel() {
  return REFERENCE_LABEL[resolveConvLang()] || "reference";
}

const priorityOf = (r) => (Number.isFinite(r.priority) ? r.priority : Number.MAX_SAFE_INTEGER);
const broken = (line) => !!(line && line.breached);
const shown = (v) => (v === null || v === undefined ? "n/a" : String(v));

function breachLine(r, label) {
  const kind = broken(r.hard) ? "HARD" : "SOFT";
  const line = kind === "HARD" ? r.hard : r.soft;
  const ref = line.reference ? ` ${label}` : "";
  const terms = Array.isArray(line.terms) ? line.terms.join(",") : "";
  const date = typeof r.measured_at === "string" ? r.measured_at.slice(0, 10) : "n/a";
  return `${r.kpi_id} ${kind}${ref} value=${shown(r.value)}${r.unit || ""} baseline=${shown(r.baseline)} line=${terms} owner=${shown(r.owner_pm)} measured=${date}`;
}

// classify(latest, now) -> {breaches: rows by priority, unmeasured: ["<id>(<reason>)"]}.
function classify(latest, now) {
  const breaches = [];
  const unmeasured = [];
  for (const r of Object.values(latest)) {
    if (r.status === "unmeasured") {
      unmeasured.push(`${r.kpi_id}(${r.reason || "unknown"})`);
      continue;
    }
    if (isStale(r.cadence, r.measured_at || null, now)) {
      unmeasured.push(`${r.kpi_id}(stale)`);
      continue;
    }
    if (r.jev_part === "unmeasured") unmeasured.push(`${r.kpi_id}(jev)`);
    if (broken(r.hard) || broken(r.soft)) breaches.push(r);
  }
  breaches.sort((a, b) => priorityOf(a) - priorityOf(b));
  return { breaches, unmeasured };
}

const bytes = (lines) => Buffer.byteLength(lines.join("\n"), "utf8");

// unmeasuredLine(ids, k) -> the `unmeasured:` line with the first k ids and a `+N more` count of the rest.
function unmeasuredLine(ids, k) {
  const more = ids.length - k;
  return `unmeasured: ${[...ids.slice(0, k), ...(more ? [`+${more} more`] : [])].join(", ")}`;
}

// The `unmeasured:` line with as many whole ids as fit in limit bytes; with none fitting it still counts them.
function cutUnmeasured(ids, limit) {
  let k = ids.length;
  while (k > 0 && bytes([unmeasuredLine(ids, k)]) > limit) k -= 1;
  return unmeasuredLine(ids, k);
}

// fit(header, body, unmeasured) -> lines within MAX_BYTES. The `unmeasured:` line keeps at most a quarter of
// the budget (cut at id boundaries), then body lines drop from the end and the last line counts them.
function fit(header, body, unmeasured) {
  const full = unmeasured.length ? [unmeasuredLine(unmeasured, unmeasured.length)] : [];
  if (bytes([header, ...body, ...full]) <= MAX_BYTES) return [header, ...body, ...full];
  const tail = unmeasured.length ? [cutUnmeasured(unmeasured, MAX_BYTES / 4)] : [];
  if (bytes([header, ...body, ...tail]) <= MAX_BYTES) return [header, ...body, ...tail];
  const kept = body.slice();
  let dropped = 0;
  const note = () => `(${dropped} more broken lines dropped)`;
  while (kept.length) {
    kept.pop();
    dropped += 1;
    if (bytes([header, ...kept, ...tail, note()]) <= MAX_BYTES) return [header, ...kept, ...tail, note()];
  }
  return [header, ...tail, note()];
}

// The job log is checked before the marker, so a host installed before the marker existed but whose runner ran
// is not shown as not installed.
function noLedgerLine() {
  if (logExists()) return NO_LEDGER_RAN;
  return markerExists() ? NO_LEDGER_NEVER_RAN : NO_LEDGER;
}

// renderQcdKpiBlock(now) -> string | null.
function renderQcdKpiBlock(now) {
  const header = `[qcd-kpi QCD_MAX_SESSIONS=${maxSessions()}]`;
  if (!ledgerExists()) return `${header}\n${noLedgerLine()}`;
  const { breaches, unmeasured } = classify(latestById(readRows().rows), now || new Date());
  if (!breaches.length && !unmeasured.length) return null;
  const label = referenceLabel();
  return fit(header, breaches.map((r) => breachLine(r, label)), unmeasured).join("\n");
}

module.exports = { MAX_BYTES, NO_LEDGER, NO_LEDGER_RAN, NO_LEDGER_NEVER_RAN, renderQcdKpiBlock };
