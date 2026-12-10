"use strict";
// Renders one PM instructions block (#3019): the header line, the per-session facts (PM name, id and issues,
// or each issue's assigned PM by name and id plus the owner lookup step), the source line and
// the section bodies, capped at MAX_BYTES on a UTF-8 boundary, or fitted to a caller's budget (#3056).

const { refDisplay } = require("../issue-identity");
const { capWithHeader } = require("../user-instructions");
const { HOOK_OUTPUT_MAX_BYTES, FULL_DUTIES } = require("../hook-output-budget");
const { MD_REL } = require("./sections");

const MAX_BYTES = HOOK_OUTPUT_MAX_BYTES;
const POINTER = `${FULL_DUTIES}; the PM block above was cut to fit the hook output budget.`;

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
    return role.level === "pml2" ? own.concat(scopeFact(role.scope)) : own;
  }
  return [...role.owners.map((o) => `Assigned PM of ${show(o.issue)}: ${pmLabel(o)}`), OWNER_LOOKUP];
}

// layout(role, timing, sections) -> {header, head: fact lines, groups: one line list per section}.
// Sections from more than one h2 (a PML2 PM's pm and pml2 bundles) carry their h2 line, since their h3s can share a name.
function layout(role, timing, sections) {
  const level = role.role === "pm" ? ` level=${role.level || "pml1"}` : "";
  const header = `[pm-instructions role=${role.role}${level} timing=${timing}]`;
  const h2s = [...new Set(sections.map((s) => s.entry.h2))];
  let h2 = null;
  const groups = sections.map((s) => {
    const lines = h2s.length > 1 && s.entry.h2 !== h2 ? [`## ${s.entry.h2}`, ""] : [];
    h2 = s.entry.h2;
    return { first: s.entry.h2 === h2s[0], lines: lines.concat([`### ${s.entry.h3}`, "", ...s.body.split("\n"), ""]) };
  });
  const head = [...factsOf(role), `Source: ${MD_REL} ${h2s.map((h) => `## ${h}`).join(", ")}`, ""];
  return { header, head, groups };
}

const bytes = (s) => Buffer.byteLength(s, "utf8");
const joinTrim = (lines) => lines.join("\n").trimEnd();

// build(l, kept, end) -> header, facts and each group's first kept[i] lines, then the end lines.
function build(l, kept, end) {
  const body = joinTrim([l.header, ...l.head, ...l.groups.flatMap((g, i) => g.lines.slice(0, kept[i]))]);
  return [body, ...end].join("\n");
}

// minimalBytes(role, timing, sections, tail) -> the byte size of the block cut to its minimal form (#3056):
// header, facts, Source, tail and pointer, plus the PML2 delta whole, which the cut never takes.
function minimalBytes(role, timing, sections, tail) {
  const l = layout(role, timing, sections);
  return bytes(build(l, l.groups.map((g) => (g.first ? 0 : g.lines.length)), [...(tail ? [tail] : []), POINTER]));
}

// fitWithin(l, budget, tail) -> the block within budget bytes: tail (the caller-sized QCD-KPI block) is kept,
// then the PML2 delta, then the PM session body, each as a line prefix; a cut ends with the pointer line.
// Under the minimal form it falls back to capWithHeader, the last guard.
function fitWithin(l, budget, tail) {
  const t = tail ? [tail] : [];
  const whole = build(l, l.groups.map((g) => g.lines.length), t);
  if (bytes(whole) <= budget) return whole;
  const end = [...t, POINTER];
  const kept = l.groups.map(() => 0);
  if (bytes(build(l, kept, end)) > budget) {
    return [capWithHeader([...l.head, ...l.groups.flatMap((g) => g.lines)].join("\n"), l.header, Math.max(0, budget)), ...t].join("\n");
  }
  const order = [...l.groups.keys()].sort((a, b) => Number(l.groups[a].first) - Number(l.groups[b].first));
  for (const i of order) {
    while (kept[i] < l.groups[i].lines.length) {
      kept[i] += 1;
      if (bytes(build(l, kept, end)) > budget) { kept[i] -= 1; break; }
    }
  }
  return build(l, kept, end);
}

// render(role, timing, sections, budget, tail) -> the block, or null when no section applies. Without budget,
// capped at MAX_BYTES as before #3056; with budget, fitted line-wise by fitWithin.
function render(role, timing, sections, budget, tail) {
  if (sections.length === 0) return null;
  const l = layout(role, timing, sections);
  if (budget === undefined || budget === null) return capWithHeader([...l.head, ...l.groups.flatMap((g) => g.lines)].join("\n"), l.header, MAX_BYTES);
  return fitWithin(l, budget, tail);
}

module.exports = { MAX_BYTES, POINTER, render, minimalBytes };
