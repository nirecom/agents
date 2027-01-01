"use strict";
// Composition of the PM instructions block (#3019): issues -> role -> sections -> rendered text.
// buildInjection throws (SectionError for the md, anything else for state); getPmInstructionsInjection
// is the fail-open face for the hooks: null on every failure, one stderr line for an md failure.
// Only the hook face appends the QCD-KPI block; the CLI (bin/lib/pm-instructions) stays duties-only.

const { createDeadline } = require("../hook-deadline");
const { getClosesIssues } = require("../../workflow-state/session-facts");
const { TIMINGS, SectionError, loadSections, sectionsFor } = require("./sections");
const { resolveRole } = require("./role");
const { render, renderParts, renderPart0, minimalBytes } = require("./render");

const CLI_BUDGET_MS = 20000;

// resolve(sessionId, opts) -> {role, timing, sections}; role is the resolved role object or null.
function resolve(sessionId, opts) {
  const o = opts || {};
  const timing = o.timing || "session-start";
  if (!TIMINGS.includes(timing)) return { role: null };
  const issues = Array.isArray(o.issues) ? o.issues : getClosesIssues(sessionId);
  const deadline = o.deadline || createDeadline({ hookTimeoutMs: CLI_BUDGET_MS });
  const role = resolveRole(sessionId, { issues, deadline, reserveMs: o.reserveMs, cwd: o.cwd, local: o.local });
  if (!role.role) {
    if (role.reason) {
      try { process.stderr.write(`pm-instructions: ${role.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return { role: null };
  }
  const loaded = loadSections();
  const recipients = role.role === "pm" && role.level === "pml2" ? ["pm", "pml2"] : [role.role];
  return { role, timing, sections: sectionsFor(recipients, timing, loaded), deadline, reserveMs: o.reserveMs || 0, local: o.local };
}

// waitsOf(r, censusHolder) -> {summary, lines} of the session waits the PM owns (#3228); fail-open to unknown.
function waitsOf(r, censusHolder) {
  try {
    return require("../session-wait/list").waitLinesOf(r.role, { censusHolder, deadline: r.deadline, reserveMs: r.reserveMs, local: r.local });
  } catch {
    return { summary: null, lines: [] };
  }
}

// buildInjection(sessionId, {timing, issues, deadline, reserveMs, cwd}) -> string | null (duties only).
function buildInjection(sessionId, opts) {
  const r = resolve(sessionId, opts);
  return r.role ? render(r.role, r.timing, r.sections) : null;
}

const orNull = (make) => {
  try { return make(); } catch { return null; }
};

// qcdKpi(level, opts) -> the QCD-KPI block (#3228 S8) for that PM level, or null when it fails.
const qcdKpi = (level, opts) => orNull(() => require("../qcd-kpi/inject").renderQcdKpiBlock(new Date(), Object.assign({ level }, opts)));

const dOis = () => orNull(() => require("../qcd-kpi/d-ois-line").dOisLine({ now: new Date() }));

// lateNotice() -> the line on a request to change the repo primary host that is still unsent (#3383), or null.
const lateNotice = () => orNull(() => require("../cron-jobs/enqueue").pendingNotice({
  now: new Date(), root: require("../cron-jobs/files").mainCheckout(), lang: require("../conv-lang").resolveConvLang(),
}));

const joined = (...blocks) => blocks.filter(Boolean).join("\n") || null;

// pmFace(r) -> {role: "pm", minimalBytes, renderWithin(budget)}: the PM block is the duties then the QCD-KPI
// block. The minimal form (the D-OIS line, QCD-KPI HARD and `omitted:` lines, the PML2 KPI list line, the late notice
// and the PML2 delta) goes first, then the QCD-KPI rest, then the PM session body (render.js). One censusHolder makes
// the three forms one assembly, so the session census runs at most once (#3228). The wait summary is a fact line; its
// detail lines are waitLead.
// withWaitsOf(resolved, censusHolder) -> {r, waits}: resolved with the PM's wait summary and detail lines on its role.
function withWaitsOf(resolved, censusHolder) {
  const waits = waitsOf(resolved, censusHolder);
  return { waits, r: Object.assign({}, resolved, { role: Object.assign({}, resolved.role, { waitSummary: waits.summary, waitLines: waits.lines }) }) };
}

function pmFace(resolved) {
  const level = resolved.role.level;
  const censusHolder = {};
  const { r, waits } = withWaitsOf(resolved, censusHolder);
  const notice = lateNotice();
  const noticeBytes = notice ? Buffer.byteLength(notice, "utf8") + 1 : 0;
  const full = joined(qcdKpi(level, { censusHolder }), notice);
  const min = joined(qcdKpi(level, { maxBytes: 0, keepHard: true, censusHolder }), notice);
  const minimal = minimalBytes(r.role, r.timing, r.sections, min);
  // The bytes around the QCD-KPI block, measured with a 1-byte block: without one the blank line before it is trimmed.
  const around = minimalBytes(r.role, r.timing, r.sections, "x") - 1;
  // qcdWithin(room) -> the QCD-KPI block rebuilt for room bytes, so a line dropped here too is on its `omitted:` line.
  const qcdWithin = (room) => joined(qcdKpi(level, { maxBytes: room - noticeBytes, keepHard: true, censusHolder }), notice) || min;
  const renderWithin = (budget) => {
    const room = budget - around;
    const qcd = !full || Buffer.byteLength(full, "utf8") <= room ? full : qcdWithin(room);
    return render(r.role, r.timing, r.sections, budget, qcd);
  };
  // renderParts(budget) -> {text, rest}: rest holds the cut lines for the continuation queue (#3056 p3);
  // under the minimal form with the teaser, the pointer-ended renderWithin with an empty rest.
  const parts = (budget) => renderParts(r.role, r.timing, r.sections, budget, full, qcdWithin) || { text: renderWithin(budget), rest: [] };
  // part0(end) -> the minimal form ending with end, or the pointer (#3056 p3 S1-2). Its `omitted:` line stays: when
  // the queue cannot take parts 1..n, nothing else names the broken WARN lines (#3331).
  const part0 = (end) => renderPart0(r.role, r.timing, r.sections, min, end);
  return { role: "pm", minimalBytes: minimal, renderWithin, renderParts: parts, part0, waitLead: waits.lines };
}

// preparePmInjection(sessionId, opts) -> the PM face (pmFace) for a PM, the duties string for a workflow
// session, null on failure or when no role applies.
function preparePmInjection(sessionId, opts) {
  try {
    const r = resolve(sessionId, opts);
    if (!r.role || r.sections.length === 0) return null;
    return r.role.role === "pm" ? pmFace(r) : render(r.role, r.timing, r.sections);
  } catch (e) {
    if (e instanceof SectionError) {
      try { process.stderr.write(`pm-instructions: ${e.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return null;
  }
}

// wasCut(text) -> true when capWithHeader cut the duties block: its last line is the header's truncation marker.
function wasCut(text) {
  const lines = text.split("\n");
  return lines.length > 1 && lines[lines.length - 1].startsWith(`${lines[0].slice(0, -1)} truncated at `);
}

// getPmInstructionsInjection — the one-string face (the periodic reinject, the library probes): duties
// and, for the PM role, the QCD-KPI block (only its D-OIS line when the duties block was cut to MAX_BYTES) and the
// late notice; null on failure.
function getPmInstructionsInjection(sessionId, opts) {
  try {
    const resolved = resolve(sessionId, opts);
    const censusHolder = {};
    const r = resolved.role && resolved.role.role === "pm" ? withWaitsOf(resolved, censusHolder).r : resolved;
    const text = r.role ? render(r.role, r.timing, r.sections) : null;
    if (!text || r.role.role !== "pm") return text;
    return joined(text, wasCut(text) ? dOis() : qcdKpi(r.role.level, { censusHolder }), lateNotice());
  } catch (e) {
    if (e instanceof SectionError) {
      try { process.stderr.write(`pm-instructions: ${e.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return null;
  }
}

module.exports = { buildInjection, preparePmInjection, getPmInstructionsInjection };
