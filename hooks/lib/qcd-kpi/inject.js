"use strict";
// QCD-KPI block of the PM injection (#3228 S8): reads only the QCD-KPI ledger and lists the broken
// SOFT/HARD lines in priority order, one `unmeasured:` line, or the no-ledger line (ran / installed but never
// ran / not installed, from hooks/lib/nightly-jobs-files). Null when there is
// nothing to say. One line per KPI; at most MAX_BYTES: reference HARD rows, then SOFT, then HARD drop lowest priority
// first and the last line counts them, and an over-long `unmeasured:` line keeps its leading ids plus a `+N more`
// count instead of being dropped. Level pml2 adds the KPI list line after the header, outside the byte limit.
// Throws on an unreadable ledger; the caller (pm-instructions/inject.js) fails open.

const { loadDefaultEnv } = require("../load-env");
const { resolveConvLang } = require("../conv-lang");
const { isStale } = require("./cadence");
const { ledgerExists, readRows, latestById } = require("./ledger");
const { kpiListLine } = require("./kpi-list");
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

// Drop ranks of a shown line: a reference HARD drops first, a non-reference HARD last.
const RANK = { refHard: 0, soft: 1, hard: 2 };

// shownLine(r) -> {kind, line, rank}: the one line a KPI shows, non-reference HARD > SOFT > reference HARD.
function shownLine(r) {
  if (broken(r.hard) && !r.hard.reference) return { kind: "HARD", line: r.hard, rank: RANK.hard };
  if (broken(r.soft)) return { kind: "SOFT", line: r.soft, rank: RANK.soft };
  return { kind: "HARD", line: r.hard, rank: RANK.refHard };
}

function breachLine(r, label) {
  const { kind, line } = shownLine(r);
  const ref = line.reference ? ` ${label}` : "";
  const terms = Array.isArray(line.terms) ? line.terms.join(",") : "";
  const date = typeof r.measured_at === "string" ? r.measured_at.slice(0, 10) : "n/a";
  return `${r.kpi_id} ${kind}${ref} value=${shown(r.value)}${r.unit ? ` ${r.unit}` : ""} baseline=${shown(r.baseline)} line=${terms} owner=${shown(r.owner_pm)} measured=${date}`;
}

// classify(latest, now) -> {breaches: rows by priority, unmeasured: ["<id>(<reason>)"]}. An empty row (no item in
// its window) says nothing unless stale.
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
    if (r.status === "empty") continue;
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

// lastIndex(rows, pred) -> the index of the last row matching pred, or -1.
function lastIndex(rows, pred) {
  for (let i = rows.length - 1; i >= 0; i--) if (pred(rows[i])) return i;
  return -1;
}

// fit(header, body, unmeasured, max, keepHard) -> lines within max bytes; body is [{line, rank}] by priority.
// The `unmeasured:` line keeps at most a quarter of max (cut at id boundaries), then lines drop from the end
// lowest rank first (#3056) and the last line counts them; keepHard never drops a non-reference HARD line.
function fit(header, body, unmeasured, max, keepHard) {
  const text = (rows) => rows.map((r) => r.line);
  const full = unmeasured.length ? [unmeasuredLine(unmeasured, unmeasured.length)] : [];
  if (bytes([header, ...text(body), ...full]) <= max) return [header, ...text(body), ...full];
  const tail = unmeasured.length ? [cutUnmeasured(unmeasured, max / 4)] : [];
  if (bytes([header, ...text(body), ...tail]) <= max) return [header, ...text(body), ...tail];
  const kept = body.slice();
  let dropped = 0;
  const note = () => `(${dropped} more broken lines dropped)`;
  for (;;) {
    const ranked = (rank) => lastIndex(kept, (r) => r.rank === rank);
    const weak = ranked(RANK.refHard) >= 0 ? ranked(RANK.refHard) : ranked(RANK.soft);
    const i = weak >= 0 ? weak : (keepHard ? -1 : kept.length - 1);
    if (i < 0) return [header, ...text(kept), ...tail, ...(dropped ? [note()] : [])];
    kept.splice(i, 1);
    dropped += 1;
    if (bytes([header, ...text(kept), ...tail, note()]) <= max) return [header, ...text(kept), ...tail, note()];
  }
}

// The job log is checked before the marker, so a host installed before the marker existed but whose runner ran
// is not shown as not installed.
function noLedgerLine() {
  if (logExists()) return NO_LEDGER_RAN;
  return markerExists() ? NO_LEDGER_NEVER_RAN : NO_LEDGER;
}

// renderQcdKpiBlock(now, {maxBytes, keepHard, level}) -> string | null. maxBytes defaults to MAX_BYTES; keepHard
// keeps every non-reference HARD line even past maxBytes (the PM block's minimal form, #3056). Level pml2 puts
// the KPI list line after the header, never dropped but counted in maxBytes, and then never returns null; an
// unreadable list leaves the old output.
function renderQcdKpiBlock(now, opts) {
  const o = opts || {};
  const max = Number.isFinite(o.maxBytes) ? Math.max(0, o.maxBytes) : MAX_BYTES;
  const header = `[qcd-kpi QCD_MAX_SESSIONS=${maxSessions()}]`;
  const list = o.level === "pml2" ? kpiListLine() : null;
  const listed = (lines) => (list ? [lines[0], list, ...lines.slice(1)] : lines).join("\n");
  if (!ledgerExists()) return listed([header, noLedgerLine()]);
  const { breaches, unmeasured } = classify(latestById(readRows().rows), now || new Date());
  if (!breaches.length && !unmeasured.length) return list ? listed([header]) : null;
  const label = referenceLabel();
  const room = list ? Math.max(0, max - bytes([list]) - 1) : max;
  return listed(fit(header, breaches.map((r) => ({ line: breachLine(r, label), rank: shownLine(r).rank })), unmeasured, room, !!o.keepHard));
}

module.exports = { MAX_BYTES, NO_LEDGER, NO_LEDGER_RAN, NO_LEDGER_NEVER_RAN, renderQcdKpiBlock };
