"use strict";
// hooks/workflow-state/release-parts/plan-form.js — reads the release parts out of a detail plan (#2581).
// `## Delivery plan` defines them; the same headings under `## Steps` only mark which steps belong to which part.

const HEADING_RE = /^### Release part(?:\s|$)/;
const PART_RE = /^### Release part (\d+): (\S.*)$/;
const ESTIMATE_RE = /^- Estimate \(min\/likely\/max\): tests (\d+)\/(\d+)\/(\d+), other (\d+)\/(\d+)\/(\d+)$/;

class PlanFormError extends Error {
  constructor(line, message) {
    super(`detail plan line ${line}: ${message}`);
    this.name = "PlanFormError";
    this.line = line;
  }
}

// scan(text) -> [{text, line, section, heading}]: each line with its `## ` section and the `### ` heading it is under.
function scan(text) {
  let fence = null;
  let section = "";
  let heading = null;
  return String(text).split(/\r?\n/).map((raw, i) => {
    const line = raw.trimEnd();
    const mark = /^\s*(`{3,}|~{3,})/.exec(line);
    const fenced = fence !== null || mark !== null;
    if (mark && fence === null) fence = mark[1];
    else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && line.trim() === mark[1]) fence = null;
    if (!fenced && /^##? /.test(line)) { section = line; heading = null; }
    if (!fenced && line.startsWith("### ")) heading = i + 1;
    return { text: line, line: i + 1, section, heading, fenced };
  });
}

const inSection = (lines, name) => lines.filter((l) => l.section === `## ${name}` && !l.fenced);

// headingsOf(lines) -> [{number, name, line}] of one section; numbers must be 1, 2, 3 … in order when `ordered`.
function headingsOf(lines) {
  const seen = new Set();
  return lines.filter((l) => HEADING_RE.test(l.text)).map((l) => {
    const m = PART_RE.exec(l.text);
    if (!m) throw new PlanFormError(l.line, "write the heading as `### Release part <n>: <name>`");
    const number = Number(m[1]);
    if (seen.has(number)) throw new PlanFormError(l.line, `release part ${number} is there twice`);
    seen.add(number);
    return { number, name: m[2], line: l.line };
  });
}

function estimateOf(lines) {
  const hit = lines.filter((l) => l.text.startsWith("- Estimate"));
  if (hit.length === 0) return null;
  const m = ESTIMATE_RE.exec(hit[0].text);
  const [a, b] = m ? [m.slice(1, 4).map(Number), m.slice(4, 7).map(Number)] : [];
  const rising = (v) => v[0] <= v[1] && v[1] <= v[2];
  if (hit.length > 1 || !m || !rising(a) || !rising(b)) {
    throw new PlanFormError(hit[hit.length - 1].line, "write one `- Estimate (min/likely/max): tests <a>/<b>/<c>, other <a>/<b>/<c>` with rising integers");
  }
  const range = ([min, likely, max]) => ({ min, likely, max });
  return { tests: range(a), other: range(b) };
}

function filesOf(lines, head) {
  const at = lines.findIndex((l) => l.text === "- Files:");
  if (at === -1) throw new PlanFormError(head.line, `release part ${head.number} needs a \`- Files:\` list`);
  const files = [];
  for (const l of lines.slice(at + 1)) {
    const m = /^\s+- (.+)$/.exec(l.text);
    if (!m) break;
    const file = m[1].trim().replace(/^`(.*)`$/, "$1").replace(/\\/g, "/");
    if (/[*?[\]{}]/.test(file) || /^(\/|[A-Za-z]:|~)/.test(file) || file.split("/").includes("..")) {
      throw new PlanFormError(l.line, "write a path relative to the repo, without a glob");
    }
    files.push(file);
  }
  if (files.length === 0) throw new PlanFormError(lines[at].line, `release part ${head.number} lists no file`);
  return files;
}

function partOf(lines, head) {
  const own = lines.filter((l) => l.heading === head.line);
  const old = own.filter((l) => l.text.startsWith("- Removes old side:")).map((l) => /^- Removes old side: (yes|no)$/.exec(l.text));
  if (old.length !== 1 || !old[0]) throw new PlanFormError(head.line, `release part ${head.number} needs one \`- Removes old side: yes\` or \`no\``);
  const estimate = estimateOf(own);
  if (!estimate) throw new PlanFormError(head.line, `release part ${head.number} needs an \`- Estimate (min/likely/max):\` line`);
  return { number: head.number, name: head.name, files: filesOf(own, head), removes_old_side: old[0][1] === "yes", estimate };
}

// parsePlanForm(text) -> {parts: [{number, name, files, removes_old_side, estimate}], estimate}. Throws PlanFormError.
function parsePlanForm(text) {
  const lines = scan(text);
  const plan = inSection(lines, "Delivery plan");
  const heads = headingsOf(plan);
  heads.forEach((h, i) => {
    if (h.number !== i + 1) throw new PlanFormError(h.line, `release part ${h.number} must be number ${i + 1}`);
  });
  const steps = headingsOf(inSection(lines, "Steps"));
  for (const s of steps) {
    const def = heads.find((h) => h.number === s.number);
    if (!def || def.name !== s.name) throw new PlanFormError(s.line, `release part ${s.number} under ## Steps does not match ## Delivery plan`);
  }
  const missing = heads.find((h) => !steps.some((s) => s.number === h.number));
  if (missing) throw new PlanFormError(missing.line, `release part ${missing.number} has no heading under ## Steps`);
  return { parts: heads.map((h) => partOf(plan, h)), estimate: estimateOf(plan.filter((l) => l.heading === null)) };
}

// textOfPart(text, number) -> the plan without what stands under the other release parts' headings.
function textOfPart(text, number) {
  parsePlanForm(text);
  const lines = scan(text);
  const others = new Set([...headingsOf(inSection(lines, "Delivery plan")), ...headingsOf(inSection(lines, "Steps"))]
    .filter((h) => h.number !== number).map((h) => h.line));
  return lines.filter((l) => !others.has(l.heading)).map((l) => l.text).join("\n");
}

module.exports = { PlanFormError, parsePlanForm, textOfPart };
