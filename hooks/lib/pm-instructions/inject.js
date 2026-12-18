"use strict";
// Composition of the PM instructions block (#3019): issues -> role -> sections -> rendered text.
// buildInjection throws (SectionError for the md, anything else for state); getPmInstructionsInjection
// is the fail-open face for the hooks: null on every failure, one stderr line for an md failure.
// Only the hook face appends the QCD-KPI block; the CLI (bin/lib/pm-instructions) stays duties-only.

const { createDeadline } = require("../hook-deadline");
const { getClosesIssues } = require("../../workflow-state/session-facts");
const { TIMINGS, SectionError, loadSections, sectionsFor } = require("./sections");
const { resolveRole } = require("./role");
const { render, minimalBytes } = require("./render");

const CLI_BUDGET_MS = 20000;

// resolve(sessionId, opts) -> {role, timing, sections}; role is the resolved role object or null.
function resolve(sessionId, opts) {
  const o = opts || {};
  const timing = o.timing || "session-start";
  if (!TIMINGS.includes(timing)) return { role: null };
  const issues = Array.isArray(o.issues) ? o.issues : getClosesIssues(sessionId);
  const deadline = o.deadline || createDeadline({ hookTimeoutMs: CLI_BUDGET_MS });
  const role = resolveRole(sessionId, { issues, deadline, reserveMs: o.reserveMs, cwd: o.cwd });
  if (!role.role) {
    if (role.reason) {
      try { process.stderr.write(`pm-instructions: ${role.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return { role: null };
  }
  const loaded = loadSections();
  const recipients = role.role === "pm" && role.level === "pml2" ? ["pm", "pml2"] : [role.role];
  return { role, timing, sections: sectionsFor(recipients, timing, loaded) };
}

// buildInjection(sessionId, {timing, issues, deadline, reserveMs, cwd}) -> string | null (duties only).
function buildInjection(sessionId, opts) {
  const r = resolve(sessionId, opts);
  return r.role ? render(r.role, r.timing, r.sections) : null;
}

// qcdKpi(level, opts) -> the QCD-KPI block (#3228 S8) for that PM level, or null when it fails or has nothing to say.
function qcdKpi(level, opts) {
  try {
    return require("../qcd-kpi/inject").renderQcdKpiBlock(new Date(), Object.assign({ level }, opts));
  } catch {
    return null;
  }
}

// pmFace(r) -> {role: "pm", minimalBytes, renderWithin(budget)}: the PM block is the duties then the QCD-KPI
// block. The minimal form (QCD-KPI HARD lines, the PML2 KPI list line and the PML2 delta included) goes first,
// then the QCD-KPI rest, then the PM session body (render.js). One censusHolder makes the three forms one assembly,
// so the PML2 session census runs at most once (#3228).
function pmFace(r) {
  const level = r.role.level;
  const censusHolder = {};
  const full = qcdKpi(level, { censusHolder });
  const min = qcdKpi(level, { maxBytes: 0, keepHard: true, censusHolder });
  const minimal = minimalBytes(r.role, r.timing, r.sections, min);
  const bare = minimalBytes(r.role, r.timing, r.sections, null);
  const renderWithin = (budget) => {
    const room = budget - bare - 1;
    const qcd = !full || Buffer.byteLength(full, "utf8") <= room ? full : (qcdKpi(level, { maxBytes: room, keepHard: true, censusHolder }) || min);
    return render(r.role, r.timing, r.sections, budget, qcd);
  };
  return { role: "pm", minimalBytes: minimal, renderWithin };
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
// (+ the QCD-KPI block for the PM role unless the duties block was cut to MAX_BYTES), null on failure.
function getPmInstructionsInjection(sessionId, opts) {
  try {
    const r = resolve(sessionId, opts);
    const text = r.role ? render(r.role, r.timing, r.sections) : null;
    if (!text || r.role.role !== "pm" || wasCut(text)) return text;
    const block = qcdKpi(r.role.level);
    return block ? `${text}\n${block}` : text;
  } catch (e) {
    if (e instanceof SectionError) {
      try { process.stderr.write(`pm-instructions: ${e.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return null;
  }
}

module.exports = { buildInjection, preparePmInjection, getPmInstructionsInjection };
