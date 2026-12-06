"use strict";
// Renders one PM instructions block (#3019): the header line, the per-session facts (PM name, id and issues,
// or each issue's assigned PM by name and id plus the owner lookup step), the source line and
// the section bodies, capped at MAX_BYTES on a UTF-8 boundary.

const { refDisplay } = require("../issue-identity");
const { capWithHeader } = require("../user-instructions");
const { MD_REL } = require("./sections");

const MAX_BYTES = 8192;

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

// render(role, timing, sections) -> the block, or null when no section applies. Sections from more than one
// h2 (a PML2 PM's pm and pml2 bundles) carry their h2 line, since their h3s can share a name.
function render(role, timing, sections) {
  if (sections.length === 0) return null;
  const level = role.role === "pm" ? ` level=${role.level || "pml1"}` : "";
  const header = `[pm-instructions role=${role.role}${level} timing=${timing}]`;
  const h2s = [...new Set(sections.map((s) => s.entry.h2))];
  const parts = [];
  let h2 = null;
  for (const s of sections) {
    if (h2s.length > 1 && s.entry.h2 !== h2) parts.push(`## ${s.entry.h2}\n`);
    h2 = s.entry.h2;
    parts.push(`### ${s.entry.h3}\n\n${s.body}\n`);
  }
  const body = [
    ...factsOf(role),
    `Source: ${MD_REL} ${h2s.map((h) => `## ${h}`).join(", ")}`,
    "",
    ...parts,
  ].join("\n");
  return capWithHeader(body, header, MAX_BYTES);
}

module.exports = { MAX_BYTES, render };
