"use strict";
// Renders one PM instructions block (#3019): the header line, the per-session facts (PM name, id and issues,
// or each issue's assigned PM by name and id plus the owner lookup step), the source line and
// the section bodies, capped at MAX_BYTES on a UTF-8 boundary, or fitted to a caller's budget (#3056).

const { refDisplay } = require("../issue-identity");
const { capWithHeader } = require("../user-instructions");
const { HOOK_OUTPUT_MAX_BYTES, FULL_DUTIES } = require("../hook-output-budget");
const { mdRelOf } = require("./sections");

const MAX_BYTES = HOOK_OUTPUT_MAX_BYTES;
const POINTER = `${FULL_DUTIES}; the PM block above was cut to fit the hook output budget.`;
// The last line of a cut block whose cut lines were queued for the next hook outputs (#3056 p3); POINTER
// replaces it when the queue write fails.
const TEASER = "PM duties continue in the next hook output.";

// pmLabel(x) -> "PM <name> (id <id>)": the name for people, the id for comparing; one alone when the other is unset.
function pmLabel(x) {
  const name = x.name || x.id || "(unknown)";
  return x.id && x.id !== name ? `PM ${name} (id ${x.id})` : `PM ${name}`;
}

// A workflow session outlives its PM's session: after a PM hand-over (`/resume-session --from`) an injected
// session id points at the ended generation, so the block names the PM and tells how to look the session up.
const OWNER_LOOKUP = "Before each contact, run `node \"$AGENTS_MAIN_ROOT/bin/pm-state\" owner --issue <N>` and use the session_id it prints now; never reuse an earlier one.";

// scopeFact(scope) -> the PML2 record's scope line; the record may name more repos than the PM wins.
function scopeFact(scope) {
  if (!scope) return [];
  const all = scope.all ? ` all=yes excluded=${scope.excluded.join(",") || "-"}` : "";
  return [`PML2 record: repos=${scope.repos.join(",") || "-"}${all}; check one repo with \`bin/pm-state pml2 --repo <repo>\``];
}

// A ref of role.home (the cwd's origin repo, #3026) shows as #N, another repo's in full.
function factsOf(role) {
  const show = (ref) => refDisplay(ref, role.home);
  if (role.role === "pm") {
    const own = [`${pmLabel(role)}; assigned issues: ${role.issues.map(show).join(" ") || "(none)"}`];
    return (role.level === "pml2" ? own.concat(scopeFact(role.scope)) : own).concat(role.waitSummary ? [role.waitSummary] : []);
  }
  return [...role.owners.map((o) => `Assigned PM of ${show(o.issue)}: ${pmLabel(o)}`), OWNER_LOOKUP];
}

// sourceOf(sections, h2s) -> "<file> ## <h2>, ..." with the file written before the first H2 it holds (#3328).
function sourceOf(sections, h2s) {
  let file = null;
  return h2s.map((h) => {
    const f = mdRelOf(sections.find((s) => s.entry.h2 === h).entry);
    const at = f === file ? `## ${h}` : `${f} ## ${h}`;
    file = f;
    return at;
  }).join(", ");
}

// layout(role, timing, sections) -> {header, head: fact lines, groups: one line list per section}.
// For a PM the first section of each h2 carries the h2 line at every level, so the PM session body lines
// (parts.js) do not change with the level (#3056 p3); a workflow session keeps the h2 line only across h2s.
function layout(role, timing, sections) {
  const level = role.role === "pm" ? ` level=${role.level || "pml1"}` : "";
  const header = `[pm-instructions role=${role.role}${level} timing=${timing}]`;
  const h2s = [...new Set(sections.map((s) => s.entry.h2))];
  const showH2 = role.role === "pm" || h2s.length > 1;
  let h2 = null;
  const groups = sections.map((s) => {
    const lines = showH2 && s.entry.h2 !== h2 ? [`## ${s.entry.h2}`, ""] : [];
    h2 = s.entry.h2;
    return { first: s.entry.h2 === h2s[0], lines: lines.concat([`### ${s.entry.h3}`, "", ...s.body.split("\n"), ""]) };
  });
  const facts = factsOf(role);
  const head = [...facts, `Source: ${sourceOf(sections, h2s)}`, ""];
  const waits = role.waitSummary && Array.isArray(role.waitLines) ? role.waitLines : [];
  return { header, head, groups, waits, waitsAt: facts.length };
}

// withWaits(l) -> l with the session wait detail lines (#3228) right after the summary fact; only a whole block shows them.
const withWaits = (l) => (l.waits.length === 0 ? l
  : Object.assign({}, l, { head: [...l.head.slice(0, l.waitsAt), ...l.waits, ...l.head.slice(l.waitsAt)] }));

const bytes = (s) => Buffer.byteLength(s, "utf8");
// joinTrim(lines) -> the lines joined without their trailing blank lines; a kept line keeps its own bytes,
// so a cut never changes the last kept line.
function joinTrim(lines) {
  let n = lines.length;
  while (n > 0 && lines[n - 1].trim() === "") n -= 1;
  return lines.slice(0, n).join("\n");
}

// build(l, kept, tail, end) -> header, facts, the PML2 delta groups, tail (the QCD-KPI block), then the PM
// session groups, each group cut to its first kept[i] lines, then the end lines. The PM session body comes
// last so a cut of the block is one line prefix and the cut lines are one suffix (#3056 p3).
function build(l, kept, tail, end) {
  const pick = (first) => l.groups.flatMap((g, i) => (g.first === first ? g.lines.slice(0, kept[i]) : []));
  const body = joinTrim([l.header, ...l.head, ...pick(false), ...(tail ? [tail] : []), ...pick(true)]);
  return [body, ...end].join("\n");
}

const minimalKept = (l) => l.groups.map((g) => (g.first ? 0 : g.lines.length));

// minimalBytes(role, timing, sections, tail) -> the byte size of the block cut to its minimal form (#3056):
// header, facts, Source, tail and pointer, plus the PML2 delta whole, which the cut never takes.
function minimalBytes(role, timing, sections, tail) {
  const l = layout(role, timing, sections);
  return bytes(build(l, minimalKept(l), tail, [POINTER]));
}

// keepPrefix(l, kept, fits) -> kept with the PM session groups grown line by line while fits(kept) holds;
// the first group that stops short ends the growth, so the kept lines stay one prefix.
function keepPrefix(l, kept, fits) {
  for (const i of l.groups.keys()) {
    if (!l.groups[i].first) continue;
    while (kept[i] < l.groups[i].lines.length) {
      kept[i] += 1;
      if (!fits(kept)) { kept[i] -= 1; return kept; }
    }
  }
  return kept;
}

// fitWithin(l, budget, tail) -> the block within budget bytes: tail (the caller-sized QCD-KPI block) and the
// PML2 delta are kept, then the PM session body as a line prefix; a cut ends with the pointer line.
// Under the minimal form it falls back to capWithHeader, the last guard.
function fitWithin(l, budget, tail) {
  const whole = build(withWaits(l), l.groups.map((g) => g.lines.length), tail, []);
  if (bytes(whole) <= budget) return whole;
  const kept = minimalKept(l);
  if (bytes(build(l, kept, tail, [POINTER])) > budget) {
    return [capWithHeader([...l.head, ...l.groups.flatMap((g) => g.lines)].join("\n"), l.header, Math.max(0, budget)), ...(tail ? [tail] : [])].join("\n");
  }
  return build(l, keepPrefix(l, kept, (k) => bytes(build(l, k, tail, [POINTER])) <= budget), tail, [POINTER]);
}

// qcdPrefix(l, budget, full, min) -> the longest line prefix of the QCD-KPI block full that keeps every line of
// min (its HARD lines) and fits the minimal form with the teaser, min itself when no such prefix fits, or null.
function qcdPrefix(l, budget, full, min) {
  const fits = (tail) => bytes(build(l, minimalKept(l), tail, [TEASER])) <= budget;
  const q = full.split("\n");
  const must = new Set((min || "").split("\n"));
  let from = 1;
  q.forEach((line, i) => { if (must.has(line)) from = i + 1; });
  for (let k = q.length; k >= from; k -= 1) if (fits(q.slice(0, k).join("\n"))) return q.slice(0, k).join("\n");
  return min && fits(min) ? min : null;
}

// partsWithin(l, budget, full, min) -> {text, rest} | null: text is the block within budget bytes, ending
// with the teaser when cut; rest is the cut lines in render order (the QCD-KPI lines past text's, then the
// PM session lines past text's). null when even the minimal form with the teaser does not fit.
function partsWithin(l, budget, full, min) {
  const all = l.groups.map((g) => g.lines.length);
  const whole = build(withWaits(l), all, full, []);
  if (bytes(whole) <= budget) return { text: whole, rest: [] };
  const tail = !full || bytes(build(l, minimalKept(l), full, [TEASER])) <= budget ? full : qcdPrefix(l, budget, full, min);
  if (full && tail === null) return null;
  if (!full && bytes(build(l, minimalKept(l), null, [TEASER])) > budget) return null;
  // A cut QCD-KPI block takes no PM session line after it, or the text would skip the cut QCD-KPI lines.
  const kept = tail === full ? keepPrefix(l, minimalKept(l), (k) => bytes(build(l, k, tail, [TEASER])) <= budget) : minimalKept(l);
  const shown = new Set(tail ? tail.split("\n") : []);
  const qRest = tail === full || !full ? [] : full.split("\n").filter((line) => !shown.has(line));
  const pmRest = l.groups.flatMap((g, i) => (g.first ? g.lines.slice(kept[i]) : []));
  return { text: build(l, kept, tail, [TEASER]), rest: l.waits.concat(qRest, pmRest) };
}

// render(role, timing, sections, budget, tail) -> the block, or null when no section applies. Without budget,
// capped at MAX_BYTES as before #3056; with budget, fitted line-wise by fitWithin.
function render(role, timing, sections, budget, tail) {
  if (sections.length === 0) return null;
  const l = layout(role, timing, sections);
  if (budget === undefined || budget === null) return capWithHeader([...l.head, ...l.groups.flatMap((g) => g.lines)].join("\n"), l.header, MAX_BYTES);
  return fitWithin(l, budget, tail);
}

// renderPart0(role, timing, sections, tail, end) -> part 0 (#3056 p3 S1-2): the minimal form, tail (the QCD-KPI
// HARD lines) and the end line (the parts notice), or the pointer when end is null; null when no section applies.
function renderPart0(role, timing, sections, tail, end) {
  if (sections.length === 0) return null;
  const l = layout(role, timing, sections);
  return build(l, minimalKept(l), tail, [end || POINTER]);
}

// renderParts(role, timing, sections, budget, full, min) -> {text, rest} (partsWithin) | null.
function renderParts(role, timing, sections, budget, full, min) {
  if (sections.length === 0) return null;
  return partsWithin(layout(role, timing, sections), budget, full, min);
}

module.exports = { MAX_BYTES, POINTER, TEASER, render, renderParts, renderPart0, minimalBytes };
