"use strict";
// Cross-session view of every PM state file (#2941, #3205): PM ids, PM names, issue owners, generations.
// Covers every listStateRoots root. The generations of one PM share S.pmKeyOf(pm) (the PM id); the current
// generation is the file with the largest pm.current_since (never mtime), a tie going to the larger sid.
// Only the current generation of an active PM owns issues.

const fs = require("fs");
const path = require("path");
const { listStateRoots } = require("../workflow-state/state-io/state-root");
const { SESSION_ID_VALID_RE } = require("../workflow-state/state-io/core");
const S = require("./schema");

const MIGRATION = "../lib/temporary-migrations/pm-id-split";
const arr = (v) => (Array.isArray(v) ? v : []);

// listPmFilesReportRaw() -> {entries: [{session_id, file, pm}], unreadable: [path]}, one entry per sid (the
// first root listing it wins); a state file that cannot be read or parsed goes to unreadable. No migration.
function listPmFilesReportRaw(opts) {
  const seen = new Map();
  const unreadable = [];
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  // opts.deadline (the migration's): past it the listing stops and the report carries cut: true (entries partial).
  const deadline = opts && typeof opts.deadline === "number" ? opts.deadline : Infinity;
  // --- END temporary: pm.tag → pm.id migration ---
  for (const root of listStateRoots()) {
    let names;
    try { names = fs.readdirSync(root); } catch (_) { continue; }
    for (const name of names) {
      // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
      // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
      if (Date.now() >= deadline) return { entries: [...seen.values()], unreadable, cut: true };
      // --- END temporary: pm.tag → pm.id migration ---
      if (!name.endsWith(".json")) continue;
      const sid = name.slice(0, -".json".length);
      if (!SESSION_ID_VALID_RE.test(sid) || seen.has(sid)) continue;
      const file = path.join(root, name);
      let state;
      try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) {
        if (e.code !== "ENOENT") unreadable.push(file);
        continue;
      }
      if (!S.hasPmMark(state)) continue;
      let listed = typeof state.pm.id === "string";
      // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
      // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
      listed = listed || typeof state.pm.tag === "string";
      // --- END temporary: pm.tag → pm.id migration ---
      // A PM mark with no identifier cannot be judged: report it instead of reading it as "no PM" (fail-closed).
      if (listed) seen.set(sid, { session_id: sid, file, pm: state.pm });
      else unreadable.push(file);
    }
  }
  return { entries: [...seen.values()], unreadable };
}

const listPmFilesRaw = () => listPmFilesReportRaw().entries;

// listPmFilesReport() -> {entries, unreadable}; listPmFiles() -> its entries (the array contract is unchanged).
function listPmFilesReport() {
  const rep = listPmFilesReportRaw();
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (require(MIGRATION).ensureLocal({ mode: "auto", entries: rep.entries })) return listPmFilesReportRaw();
  // --- END temporary: pm.tag → pm.id migration ---
  return rep;
}

const listPmFiles = () => listPmFilesReport().entries;

const sinceMs = (e) => {
  const t = Date.parse(e.pm.current_since);
  return Number.isNaN(t) ? -Infinity : t;
};
const newer = (a, b) => sinceMs(a) > sinceMs(b) || (sinceMs(a) === sinceMs(b) && a.session_id > b.session_id);

// currentGenerations(entries) -> Map<S.pmKeyOf(pm), current entry>.
function currentGenerations(entries) {
  const out = new Map();
  for (const e of entries) {
    const k = S.pmKeyOf(e.pm);
    if (k === null) continue;
    const cur = out.get(k);
    if (!cur || newer(e, cur)) out.set(k, e);
  }
  return out;
}

// generationOfId(id, entries?) -> the current generation of the PM whose PM id (or pmKeyOf) is id, or null.
function generationOfId(id, entries) {
  if (typeof id !== "string" || id === "") return null;
  return currentGenerations(entries || listPmFiles()).get(id) || null;
}

// currentOf(ref, entries?) -> the current generation of the PM ref names (a pmKeyOf key, or resolvePmRef's input).
function currentOf(ref, entries) {
  if (typeof ref !== "string" || ref === "") return null;
  const all = entries || listPmFiles();
  const gens = currentGenerations(all);
  if (gens.has(ref)) return gens.get(ref);
  const hit = resolvePmRef(ref, all).pm;
  return hit ? gens.get(S.pmKeyOf(hit.pm)) || null : null;
}

function isCurrentGeneration(sid, entries) {
  const all = entries || listPmFiles();
  const me = all.find((e) => e.session_id === sid);
  if (!me) return false;
  const cur = currentGenerations(all).get(S.pmKeyOf(me.pm));
  return Boolean(cur) && cur.session_id === sid;
}

// listPms(entries?) -> the current generation of every PM, ended ones included:
// [{id, name, session_id, issues, file, pm, archived}].
function listPms(entries) {
  return [...currentGenerations(entries || listPmFiles()).values()].map((e) => (
    { id: typeof e.pm.id === "string" ? e.pm.id : null, name: S.nameOf(e.pm), session_id: e.session_id, issues: arr(e.pm.issues), file: e.file, pm: e.pm, archived: Boolean(e.pm.archived_at) }
  ));
}

// listActivePms(entries?) -> listPms without the ended PMs.
const listActivePms = (entries) => listPms(entries).filter((p) => !p.archived);

// nameInUse(name, entries?, {exceptId?}) -> the active PM (listPms shape) whose current PM name equals name
// (case-insensitive), or null; exceptId leaves that PM out (a rename checks against the others).
function nameInUse(name, entries, opts) {
  const except = (opts || {}).exceptId;
  return listActivePms(entries).find((p) => S.sameTag(p.name, name) && (except === undefined || S.pmKeyOf(p.pm) !== except)) || null;
}

// usedValues(entries) -> Set of every lower-case value a PM id must not equal: the id, the name and every
// old tag of every entry.
function usedValues(entries) {
  const out = new Set();
  const add = (v) => { if (typeof v === "string" && v) out.add(v.toLowerCase()); };
  for (const e of entries) {
    const pm = e.pm;
    add(pm.id); add(pm.name);
    // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
    // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
    add(pm.tag);
    for (const t of arr(pm.legacy_tags).concat(arr(pm.retired_tags))) add(t);
    if (pm.rename_pending && typeof pm.rename_pending === "object") { add(pm.rename_pending.from); add(pm.rename_pending.to); }
    // --- END temporary: pm.tag → pm.id migration ---
  }
  return out;
}

const idInUse = (value, entries) => typeof value === "string" && usedValues(entries || listPmFiles()).has(value.toLowerCase());

// pickCurrent(hits, all) -> the current generation of the best hit: an active PM first, then the newest.
function pickCurrent(hits, all) {
  if (hits.length === 0) return null;
  const best = hits.reduce((a, b) => {
    if (Boolean(a.pm.archived_at) !== Boolean(b.pm.archived_at)) return a.pm.archived_at ? b : a;
    return newer(b, a) ? b : a;
  });
  return currentGenerations(all).get(S.pmKeyOf(best.pm)) || best;
}

// resolvePmRef(value, candidates?) -> {pm: entry, shadowed?: {id, name, session_id}} | {pm: null}.
// 1: an exact PM id; 2: a PM name (case-insensitive); 3: a legacy tag (temporary). When 1 hits and another
// PM's name equals value too, that PM is reported as shadowed (still reachable by its own id).
function resolvePmRef(value, candidates) {
  if (typeof value !== "string" || value === "") return { pm: null };
  const all = candidates || listPmFiles();
  const byId = pickCurrent(all.filter((e) => e.pm.id === value), all);
  if (byId) {
    const other = pickCurrent(all.filter((e) => S.pmKeyOf(e.pm) !== value && S.sameTag(S.nameOf(e.pm), value)), all);
    return other ? { pm: byId, shadowed: { id: other.pm.id || null, name: S.nameOf(other.pm), session_id: other.session_id } } : { pm: byId };
  }
  const byName = pickCurrent(all.filter((e) => typeof e.pm.name === "string" && S.sameTag(e.pm.name, value)), all);
  if (byName) return { pm: byName };
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  const byLegacy = pickCurrent(require(`${MIGRATION}/alias`).lookup(value, all), all);
  if (byLegacy) return { pm: byLegacy };
  // --- END temporary: pm.tag → pm.id migration ---
  return { pm: null };
}

// assignedAt(pm, ref, homeRepo) -> when ref was last given to pm: the at of the last init/add entry
// holding it, unless a later remove holding it reset it; inherit entries do not count. Falls back
// to pm.current_since when no such entry is left.
function assignedAt(pm, ref, homeRepo) {
  let at = null;
  for (const e of (pm && Array.isArray(pm.assignment_log) ? pm.assignment_log : [])) {
    if (!e || typeof e !== "object" || !Array.isArray(e.issues)) continue;
    if (!e.issues.some((i) => i && typeof i === "object" && S.sameIssue(i, ref, homeRepo))) continue;
    if (e.op === "init" || e.op === "add") at = typeof e.at === "string" ? e.at : at;
    else if (e.op === "remove") at = null;
  }
  return at || (pm && typeof pm.current_since === "string" ? pm.current_since : null);
}

// directHoldersOf(ref, opts) -> [{id, name, session_id, assigned_at}] of every active PM (current
// generation) whose list holds ref, in no order the caller may rely on.
// opts.homeRepo resolves a ref without a repo; opts.entries reuses one listing.
function directHoldersOf(ref, opts) {
  const o = opts || {};
  return listActivePms(o.entries)
    .filter((p) => p.issues.some((i) => S.sameIssue(i, ref, o.homeRepo)))
    .map((p) => ({ id: p.id, name: p.name, session_id: p.session_id, assigned_at: assignedAt(p.pm, ref, o.homeRepo) }));
}

module.exports = {
  listPmFiles, listPmFilesRaw, listPmFilesReport, listPmFilesReportRaw, currentGenerations, generationOfId, currentOf,
  isCurrentGeneration, listPms, listActivePms, nameInUse, usedValues, idInUse, resolvePmRef, assignedAt, directHoldersOf,
};
