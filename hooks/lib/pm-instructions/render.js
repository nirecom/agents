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

// A ref of role.home (the cwd's origin repo, #3026) shows as #N, another repo's in full.
function factsOf(role) {
  const show = (ref) => refDisplay(ref, role.home);
  if (role.role === "pm") return [`${pmLabel(role)}; assigned issues: ${role.issues.map(show).join(" ") || "(none)"}`];
  return [...role.owners.map((o) => `Assigned PM of ${show(o.issue)}: ${pmLabel(o)}`), OWNER_LOOKUP];
}

// render(role, timing, sections) -> the block, or null when no section applies.
function render(role, timing, sections) {
  if (sections.length === 0) return null;
  const header = `[pm-instructions role=${role.role} timing=${timing}]`;
  const h2 = sections[0].entry.h2;
  const body = [
    ...factsOf(role),
    `Source: ${MD_REL} ## ${h2}`,
    "",
    ...sections.map((s) => `### ${s.entry.h3}\n\n${s.body}\n`),
  ].join("\n");
  return capWithHeader(body, header, MAX_BYTES);
}

module.exports = { MAX_BYTES, render };
