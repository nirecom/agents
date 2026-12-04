"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// Reading an old tag (case-insensitive) as a PM: the legacy_tags of a migrated entry, then the tag /
// retired_tags of an unmigrated one. Never by PM name; an excluded value (record.excluded) reaches no PM.
const R = require("./record");

const arr = (v) => (Array.isArray(v) ? v : []);
const low = (v) => (typeof v === "string" ? v.toLowerCase() : null);

// lookup(value, entries, excluded?) -> the entries an old tag names, migrated ones first.
function lookup(value, entries, excluded) {
  const v = low(value);
  if (!v || (excluded || R.excludedSet()).has(v)) return [];
  const migrated = entries.filter((e) => typeof e.pm.id === "string" && arr(e.pm.legacy_tags).some((t) => low(t) === v));
  if (migrated.length > 0) return migrated;
  return entries.filter((e) => typeof e.pm.id !== "string" && [e.pm.tag].concat(arr(e.pm.retired_tags)).some((t) => low(t) === v));
}

// idMap(entries, excluded?) -> Map<lower value, PM id> of every migrated entry's id and legacy_tags; a value
// two different PM ids claim is left out (it stays a residue).
function idMap(entries, excluded) {
  const ex = excluded || R.excludedSet();
  const out = new Map();
  const torn = new Set();
  for (const e of entries) {
    if (typeof e.pm.id !== "string") continue;
    for (const t of [e.pm.id].concat(arr(e.pm.legacy_tags))) {
      const k = low(t);
      if (!k || ex.has(k) || torn.has(k)) continue;
      if (out.has(k) && out.get(k) !== e.pm.id) { out.delete(k); torn.add(k); continue; }
      out.set(k, e.pm.id);
    }
  }
  return out;
}

module.exports = { lookup, idMap };
// --- END temporary: pm.tag → pm.id migration ---
