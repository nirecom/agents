"use strict";

// Fragment entry check (#2450): in a group dir tests/<cat>/<group>/ holding a git -C write,
// every file's first code line must be the fragment mark for that group or the helper guard.

const { gitCalls, callAxisLines } = require("./fixture-git");

// Callers pass only paths already scoped to shell tests by main.js (TESTS_RE / the shell scan).
const GROUP_RE = /(?:^|\/)(tests\/[^/]+\/([^/]+))\/.+$/;
const FRAGMENT_RE = /^\[ "\$\{TEST_FIXTURE_GROUP:-\}" = "([^"]+)" \] \|\| \{ echo "[^"]*" >&2; exit 1; \}$/;
const HELPER_RE = /^if \[ "\$\{BASH_SOURCE\[0\]\}" = "\$0" \]; then echo "[^"]*" >&2; exit 1; fi$/;

// groupOf(shown) → { key, name } of the group dir holding the file, or null.
function groupOf(shown) {
  const m = GROUP_RE.exec(shown);
  return m ? { key: m[1], name: m[2] } : null;
}

// scopeKey(shown) — the unit a staged path pulls in: its whole group, or the file alone.
const scopeKey = (shown) => groupOf(shown)?.key ?? shown;

function entryChecked(lines, group) {
  const first = lines.find((l) => !l.heredoc && !l.comment && l.code.trim() !== "");
  if (!first) return false;
  const text = first.text.trim();
  const m = FRAGMENT_RE.exec(text);
  return m ? m[1] === group : HELPER_RE.test(text);
}

// fixtureAxes(entries) → G- lines for entries [{ shown, lines }] (each judged as given).
function fixtureAxes(entries) {
  const out = [];
  const groups = new Map();
  for (const e of entries) {
    const calls = gitCalls(e.lines);
    out.push(...callAxisLines(e.shown, calls));
    const g = groupOf(e.shown);
    if (!g) continue;
    if (!groups.has(g.key)) groups.set(g.key, { name: g.name, writes: false, members: [] });
    const rec = groups.get(g.key);
    rec.members.push(e);
    if (calls.some((c) => c.write && c.hasC)) rec.writes = true;
  }
  for (const { name, writes, members } of groups.values()) {
    if (!writes) continue;
    for (const e of members) {
      if (!entryChecked(e.lines, name)) out.push(`G-fragment-no-entry-check: ${e.shown}`);
    }
  }
  return out;
}

module.exports = { fixtureAxes, scopeKey };
