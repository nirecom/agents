"use strict";
// Composition of the PM instructions block (#3019): issues -> role -> sections -> rendered text.
// buildInjection throws (SectionError for the md, anything else for state); getPmInstructionsInjection
// is the fail-open face for the hooks: null on every failure, one stderr line for an md failure.
// Only the hook face appends the QCD-KPI block; the CLI (bin/lib/pm-instructions) stays duties-only.

const { createDeadline } = require("../hook-deadline");
const { getClosesIssues } = require("../../workflow-state/session-facts");
const { TIMINGS, SectionError, loadSections, sectionsFor } = require("./sections");
const { resolveRole } = require("./role");
const { render } = require("./render");

const CLI_BUDGET_MS = 20000;

// compose(sessionId, opts) -> {role, text}; text is the duties block or null.
function compose(sessionId, opts) {
  const o = opts || {};
  const timing = o.timing || "session-start";
  if (!TIMINGS.includes(timing)) return { role: null, text: null };
  const issues = Array.isArray(o.issues) ? o.issues : getClosesIssues(sessionId);
  const deadline = o.deadline || createDeadline({ hookTimeoutMs: CLI_BUDGET_MS });
  const role = resolveRole(sessionId, { issues, deadline, reserveMs: o.reserveMs, cwd: o.cwd });
  if (!role.role) {
    if (role.reason) {
      try { process.stderr.write(`pm-instructions: ${role.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return { role: null, text: null };
  }
  const loaded = loadSections();
  const recipients = role.role === "pm" && role.level === "pml2" ? ["pm", "pml2"] : [role.role];
  return { role: role.role, text: render(role, timing, sectionsFor(recipients, timing, loaded)) };
}

// buildInjection(sessionId, {timing, issues, deadline, reserveMs, cwd}) -> string | null (duties only).
function buildInjection(sessionId, opts) {
  return compose(sessionId, opts).text;
}

// wasCut(text) -> true when capWithHeader cut the duties block: its last line is the header's truncation marker.
function wasCut(text) {
  const lines = text.split("\n");
  return lines.length > 1 && lines[lines.length - 1].startsWith(`${lines[0].slice(0, -1)} truncated at `);
}

// withQcdKpi(text) -> text followed by the QCD-KPI block (#3228 S8); text alone when that block fails, or
// when the duties block was cut, because a cut block has already used the whole MAX_BYTES budget.
function withQcdKpi(text) {
  if (wasCut(text)) return text;
  try {
    const block = require("../qcd-kpi/inject").renderQcdKpiBlock(new Date());
    return block ? `${text}\n${block}` : text;
  } catch {
    return text;
  }
}

// getPmInstructionsInjection — the hooks' face: duties (+ QCD-KPI for the PM role), null on failure.
function getPmInstructionsInjection(sessionId, opts) {
  try {
    const { role, text } = compose(sessionId, opts);
    return role === "pm" && text ? withQcdKpi(text) : text;
  } catch (e) {
    if (e instanceof SectionError) {
      try { process.stderr.write(`pm-instructions: ${e.reason}\n`); } catch (_) { /* fail-open */ }
    }
    return null;
  }
}

module.exports = { buildInjection, getPmInstructionsInjection };
