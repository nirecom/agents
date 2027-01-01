"use strict";
// QCD-KPI block of the PM injection (#3228 S8): the header, the D-OIS line (./d-ois-line.js, #3383: always there), the
// broken WARN/HARD lines in priority order, one `spike:` line, one `unmeasured:` line, or the no-ledger line (ran /
// installed but never ran / not installed). At most MAX_BYTES, dropping by fit() and naming each dropped KPI on the
// `omitted:` line (#3331); an over-long `unmeasured:` or `omitted:` line keeps its leading items plus a `+N more`
// count. Level pml2 adds the KPI list line and the session census. Row display rules: ./display.js.
// A PC not expected to measure (../cron-jobs/expected.js) gets no no-ledger line, no stale value and no old failure:
// there they are no fault to act on. An unreadable ledger leaves the header, the D-OIS line and the KPI list line.

const { loadDefaultEnv } = require("../load-env");
const { resolveConvLang } = require("../conv-lang");
const { dOisLine, referenceLabel } = require("./d-ois-line");
const { isStale } = require("./cadence");
const { ledgerExists, readRows, latestById } = require("./ledger");
const { kpiListLine } = require("./kpi-list");
const { RANK, shownLine, kindText, formatNumber, jevMark, text, measuredAt, omittedItem } = require("./display");
const { readSpike, spikeLine } = require("./spike");
const { logExists, markerExists } = require("../cron-jobs/files");
const { takeCensus } = require("../session-census");

const MAX_BYTES = 2048;
const NO_LEDGER = "no QCD-KPI ledger (cron jobs not installed)";
const NO_LEDGER_RAN = "no QCD-KPI ledger (cron jobs ran but wrote none; see cron-jobs.jsonl)";
const NO_LEDGER_NEVER_RAN = "no QCD-KPI ledger (cron jobs installed but never ran; check the scheduled task)";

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

// expectedHere(now, holder, pmState) -> whether this PC should be measuring; when that cannot be told, the faults stay
// shown.
function expectedHere(now, holder, pmState) {
  if (holder && holder.expected !== undefined) return holder.expected;
  let expected = true;
  try { ({ expected } = require("../cron-jobs/expected").measurementExpected({ now, pmState })); } catch { /* unknown */ }
  if (holder) holder.expected = expected;
  return expected;
}

const priorityOf = (r) => (Number.isFinite(r.priority) ? r.priority : Number.MAX_SAFE_INTEGER);
const broken = (line) => !!(line && line.breached);
const num = (v) => formatNumber(v) ?? text(v);

function breachLine(r, label) {
  const s = shownLine(r);
  const { line } = s;
  const ref = line.reference ? ` ${label}` : "";
  const terms = Array.isArray(line.terms) ? line.terms.join(",") : "";
  return `${r.kpi_id} ${kindText(s)}${ref} value=${num(r.value)}${r.unit ? ` ${r.unit}` : ""} baseline=${num(r.baseline)} line=${terms} owner=${text(r.owner_pm)} measured=${measuredAt(r)}${jevMark(r)}`;
}

// classify(latest, now, expected) -> {breaches: rows by priority, unmeasured: ["<id>(<reason>)"]}. An empty row (no
// item in its window) says nothing unless stale; a stale row of any kind says nothing unless expected.
function classify(latest, now, expected) {
  const breaches = [];
  const unmeasured = [];
  for (const r of Object.values(latest)) {
    const stale = isStale(r.cadence, r.measured_at || null, now);
    if (stale && !expected) continue;
    if (r.status === "unmeasured") {
      unmeasured.push(`${r.kpi_id}(${r.reason || "unknown"})`);
      continue;
    }
    if (stale) {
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

// listLines(label, items, limit) -> [`<label>: <items>`] with as many whole leading items as fit in limit bytes and a
// `+N more` count of the rest (with none fitting it still counts them), or [] without items.
function listLines(label, items, limit) {
  if (!items.length) return [];
  const line = (k) => `${label}: ${[...items.slice(0, k), ...(k < items.length ? [`+${items.length - k} more`] : [])].join(", ")}`;
  let k = items.length;
  while (k > 0 && bytes([line(k)]) > limit) k -= 1;
  return [line(k)];
}

// lastIndex(rows, pred) -> the index of the last row matching pred, or -1.
function lastIndex(rows, pred) {
  for (let i = rows.length - 1; i >= 0; i--) if (pred(rows[i])) return i;
  return -1;
}

const DROP_ORDER = [RANK.spikeBetter, RANK.refHard, RANK.warn, RANK.spikeWorse];

// dropSteps(body, parts, keepHard) -> the {rows, parts} states from everything kept to nothing left to drop, one more
// drop each: body lines and spike parts by DROP_ORDER, each rank from its end (#3056, #3328), then the non-reference
// HARD lines from the end, which keepHard never drops.
function dropSteps(body, parts, keepHard) {
  const steps = [{ rows: body, parts }];
  for (;;) {
    const cur = steps[steps.length - 1];
    const rank = DROP_ORDER.find((k) => cur.rows.some((r) => r.rank === k) || cur.parts.some((p) => p.rank === k));
    if (rank === undefined && (keepHard || !cur.rows.length)) return steps;
    const key = rank === RANK.spikeBetter || rank === RANK.spikeWorse ? "parts" : "rows";
    const i = rank === undefined ? cur.rows.length - 1 : lastIndex(cur[key], (r) => r.rank === rank);
    steps.push({ ...cur, [key]: cur[key].filter((_, j) => j !== i) });
  }
}

// fit(header, body, spike, unmeasured, max, keepHard) -> lines within max bytes; body is [{line, rank, item}] by
// priority, spike is {parts: [{text, rank}], dataShort} folded into one `spike:` line after the body. The first of
// dropSteps wins that fits with every dropped row named on the `omitted:` line (#3331) and the `unmeasured:` line cut to
// a quarter of max. When the names alone overrun max, the `omitted:` line is cut too but keeps a quarter of max; with
// keepHard it is never cut, even past max. Dropped spike parts have no id and are only counted.
function fit(header, body, spike, unmeasured, max, keepHard) {
  const render = (s, um, om) => {
    const line = spikeLine(s.parts.map((p) => p.text), spike.dataShort);
    const gone = spike.parts.length - s.parts.length;
    return [header, ...s.rows.map((r) => r.line), ...(line ? [line] : []), ...um, ...(gone ? [`(${gone} more broken lines dropped)`] : []), ...om];
  };
  // The dropped rows, the weightiest class first, so a cut `omitted:` line loses the least.
  const names = (s) => body.filter((r) => !s.rows.includes(r)).sort((a, b) => b.rank - a.rank).map((r) => r.item);
  const omitted = (s, limit) => listLines("omitted", names(s), limit);
  const steps = dropSteps(body, spike.parts, keepHard);
  const um = listLines("unmeasured", unmeasured, max / 4);
  for (const u of [listLines("unmeasured", unmeasured, Infinity), um]) {
    const whole = render(steps[0], u, []);
    if (bytes(whole) <= max) return whole;
  }
  const roomIn = (lines) => max - bytes(lines) - 1;
  for (const s of steps) {
    const out = render(s, um, omitted(s, Infinity));
    if (bytes(out) <= max) return out;
  }
  const cut = keepHard ? undefined : steps.find((s) => roomIn(render(s, um, [])) >= max / 4);
  if (cut) return render(cut, um, omitted(cut, roomIn(render(cut, um, []))));
  // Nothing left to drop: the names go before the unmeasured ids, which are cut to the bytes left.
  const last = steps[steps.length - 1];
  const om = omitted(last, keepHard ? Infinity : roomIn(render(last, listLines("unmeasured", unmeasured, 0), [])));
  return render(last, listLines("unmeasured", unmeasured, roomIn(render(last, [], om))), om);
}

// The job log is checked before the marker, so a host installed before the marker existed but whose runner ran
// is not shown as not installed.
function noLedgerLine() {
  if (logExists()) return NO_LEDGER_RAN;
  return markerExists() ? NO_LEDGER_NEVER_RAN : NO_LEDGER;
}

// ledgerLines(head, at, room, o) -> the header and the lines that depend on the ledger, within room bytes by fit().
function ledgerLines(head, at, room, o) {
  const expected = expectedHere(at, o.censusHolder, o.pmState);
  if (!ledgerExists()) return expected ? [head, noLedgerLine()] : [head];
  const { breaches, unmeasured } = classify(latestById(readRows().rows), at, expected);
  const spike = readSpike(at);
  if (spike.stale && expected) unmeasured.push("spike(stale)");
  const label = referenceLabel(resolveConvLang());
  return fit(head, breaches.map((r) => ({ line: breachLine(r, label), rank: shownLine(r).rank, item: omittedItem(r) })), spike, unmeasured, room, !!o.keepHard);
}

// renderQcdKpiBlock(now, {maxBytes, keepHard, level, censusHolder, pmState}) -> string. maxBytes defaults to MAX_BYTES; keepHard
// keeps every non-reference HARD line even past maxBytes (the PM block's minimal form, #3056). The D-OIS line and, at
// level pml2, the KPI list line follow the header, never dropped but counted in maxBytes. censusHolder: see header();
// it also keeps the expectedHere() answer. pmState false reads no PM record at the default level (parts.js).
function renderQcdKpiBlock(now, opts) {
  const o = opts || {};
  loadDefaultEnv();
  const at = now || new Date();
  const max = Number.isFinite(o.maxBytes) ? Math.max(0, o.maxBytes) : MAX_BYTES;
  const head = header(o.level, o.censusHolder);
  const list = o.level === "pml2" ? kpiListLine() : null;
  const fixed = [dOisLine({ now: at }), ...(list ? [list] : [])];
  let lines = [head];
  try {
    lines = ledgerLines(head, at, Math.max(0, max - bytes(fixed) - 1), o);
  } catch { /* an unreadable ledger: the D-OIS line says so */ }
  return [lines[0], ...fixed, ...lines.slice(1)].join("\n");
}

module.exports = { MAX_BYTES, NO_LEDGER, NO_LEDGER_RAN, NO_LEDGER_NEVER_RAN, renderQcdKpiBlock };
