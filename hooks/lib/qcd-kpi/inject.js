"use strict";
// QCD-KPI block of the PM injection (#3228 S8): reads only the QCD-KPI ledger and the spike result (./spike.js) and
// lists the broken WARN/HARD lines in priority order, one `spike:` line, one `unmeasured:` line, or the no-ledger line
// (ran / installed but never ran / not installed, from hooks/lib/nightly-jobs-files). Null when there is nothing to
// say. One line per KPI; at most MAX_BYTES, dropping by fit() and counting the drops on the last line; an over-long
// `unmeasured:` line keeps its leading ids plus a `+N more` count instead of being dropped. Level pml2 adds the KPI
// list line after the header, counted in the byte limit, and its header carries the session census
// (hooks/lib/session-census.js). Row display rules: ./display.js.
// Throws on an unreadable ledger; the caller (pm-instructions/inject.js) fails open.

const { loadDefaultEnv } = require("../load-env");
const { resolveConvLang } = require("../conv-lang");
const { isStale } = require("./cadence");
const { ledgerExists, readRows, latestById } = require("./ledger");
const { kpiListLine } = require("./kpi-list");
const { RANK, shownLine, kindText, formatNumber, jevMark } = require("./display");
const { readSpike, spikeLine } = require("./spike");
const { logExists, markerExists } = require("../nightly-jobs-files");
const { takeCensus } = require("../session-census");

const MAX_BYTES = 2048;
const NO_LEDGER = "no QCD-KPI ledger (nightly jobs not installed)";
const NO_LEDGER_RAN = "no QCD-KPI ledger (nightly jobs ran but wrote none; see nightly-jobs.jsonl)";
const NO_LEDGER_NEVER_RAN = "no QCD-KPI ledger (nightly jobs installed but never ran; check the scheduled task)";
// The only display table of the reference label; an unknown language falls back to `reference`.
// lang-check: ignore -- the Japanese reference label is user-facing output pinned by tests (functional data).
const REFERENCE_LABEL = { japanese: "参考値" };

// header(level, holder) -> `[qcd-kpi]`, or at level pml2 the census header; holder (one per assembly) keeps the
// census so the forms of one PM block take it once.
function header(level, holder) {
  if (level !== "pml2") return "[qcd-kpi]";
  let c = holder && holder.census;
  if (!c) {
    c = takeCensus();
    if (holder) holder.census = c;
  }
  if (c.unknown) return `[qcd-kpi qcd_max_fixer_sessions=unknown max=${c.max}]`;
  const reserved = c.reserved ? ` reserved=${c.reserved}` : "";
  const unstated = c.unstated ? ` unstated=${c.unstated}` : "";
  return `[qcd-kpi qcd_max_fixer_sessions=${c.qcdMaxFixerSessions} max=${c.max} workflow=${c.workflow} pm=${c.pm}${reserved}${unstated}]`;
}

function referenceLabel() {
  return REFERENCE_LABEL[resolveConvLang()] || "reference";
}

const priorityOf = (r) => (Number.isFinite(r.priority) ? r.priority : Number.MAX_SAFE_INTEGER);
const broken = (line) => !!(line && line.breached);
const shown = (v) => (v === null || v === undefined ? "n/a" : String(v));
const num = (v) => formatNumber(v) ?? shown(v);

function breachLine(r, label) {
  const s = shownLine(r);
  const { line } = s;
  const ref = line.reference ? ` ${label}` : "";
  const terms = Array.isArray(line.terms) ? line.terms.join(",") : "";
  const date = typeof r.measured_at === "string" ? r.measured_at.slice(0, 10) : "n/a";
  return `${r.kpi_id} ${kindText(s)}${ref} value=${num(r.value)}${r.unit ? ` ${r.unit}` : ""} baseline=${num(r.baseline)} line=${terms} owner=${shown(r.owner_pm)} measured=${date}${jevMark(r)}`;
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
    if (r.jev_part === "unmeasured" && !jevMark(r)) unmeasured.push(`${r.kpi_id}(jev)`);
    if (broken(r.hard) || broken(r.warn)) breaches.push(r);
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

const DROP_ORDER = [RANK.spikeBetter, RANK.refHard, RANK.warn, RANK.spikeWorse];

// fit(header, body, spike, unmeasured, max, keepHard) -> lines within max bytes; body is [{line, rank}] by priority,
// spike is {parts: [{text, rank}], dataShort} folded into one `spike:` line after the body. The `unmeasured:` line
// keeps at most a quarter of max (cut at id boundaries), then body lines and spike parts drop by DROP_ORDER, each
// rank from its end (#3056, #3328), and the last line counts them; non-reference HARD lines drop last, from the end,
// and keepHard never drops them.
function fit(header, body, spike, unmeasured, max, keepHard) {
  const render = (rows, parts, tail) => {
    const s = spikeLine(parts.map((p) => p.text), spike.dataShort);
    return [header, ...rows.map((r) => r.line), ...(s ? [s] : []), ...tail];
  };
  const full = unmeasured.length ? [unmeasuredLine(unmeasured, unmeasured.length)] : [];
  if (bytes(render(body, spike.parts, full)) <= max) return render(body, spike.parts, full);
  const tail = unmeasured.length ? [cutUnmeasured(unmeasured, max / 4)] : [];
  if (bytes(render(body, spike.parts, tail)) <= max) return render(body, spike.parts, tail);
  const kept = body.slice();
  const parts = spike.parts.slice();
  let dropped = 0;
  const note = () => `(${dropped} more broken lines dropped)`;
  for (;;) {
    const rank = DROP_ORDER.find((k) => kept.some((r) => r.rank === k) || parts.some((p) => p.rank === k));
    const from = rank === undefined ? null : (rank === RANK.spikeBetter || rank === RANK.spikeWorse ? parts : kept);
    const i = from ? lastIndex(from, (r) => r.rank === rank) : (keepHard ? -1 : kept.length - 1);
    if (i < 0) return render(kept, parts, [...tail, ...(dropped ? [note()] : [])]);
    (from || kept).splice(i, 1);
    dropped += 1;
    if (bytes(render(kept, parts, [...tail, note()])) <= max) return render(kept, parts, [...tail, note()]);
  }
}

// The job log is checked before the marker, so a host installed before the marker existed but whose runner ran
// is not shown as not installed.
function noLedgerLine() {
  if (logExists()) return NO_LEDGER_RAN;
  return markerExists() ? NO_LEDGER_NEVER_RAN : NO_LEDGER;
}

// renderQcdKpiBlock(now, {maxBytes, keepHard, level, censusHolder}) -> string | null. maxBytes defaults to
// MAX_BYTES; keepHard keeps every non-reference HARD line even past maxBytes (the PM block's minimal form, #3056).
// Level pml2 puts the KPI list line after the header, never dropped but counted in maxBytes, and then never returns
// null; an unreadable list leaves the old output. censusHolder: see header().
function renderQcdKpiBlock(now, opts) {
  const o = opts || {};
  loadDefaultEnv();
  const max = Number.isFinite(o.maxBytes) ? Math.max(0, o.maxBytes) : MAX_BYTES;
  const head = header(o.level, o.censusHolder);
  const list = o.level === "pml2" ? kpiListLine() : null;
  const listed = (lines) => (list ? [lines[0], list, ...lines.slice(1)] : lines).join("\n");
  if (!ledgerExists()) return listed([head, noLedgerLine()]);
  const at = now || new Date();
  const { breaches, unmeasured } = classify(latestById(readRows().rows), at);
  const spike = readSpike(at);
  if (spike.stale) unmeasured.push("spike(stale)");
  if (!breaches.length && !unmeasured.length && !spikeLine(spike.parts.map((p) => p.text), spike.dataShort)) return list ? listed([head]) : null;
  const label = referenceLabel();
  const room = list ? Math.max(0, max - bytes([list]) - 1) : max;
  return listed(fit(head, breaches.map((r) => ({ line: breachLine(r, label), rank: shownLine(r).rank })), spike, unmeasured, room, !!o.keepHard));
}

module.exports = { MAX_BYTES, NO_LEDGER, NO_LEDGER_RAN, NO_LEDGER_NEVER_RAN, renderQcdKpiBlock };
