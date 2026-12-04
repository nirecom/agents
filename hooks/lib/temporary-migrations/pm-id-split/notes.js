"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// Phase B: the old keys of other sessions' notes become PM ids: pm_notifications[].to_tag → to_pm_id,
// pm_notifications[].tag → pm_id, pm_owner_records[*].tag → pm_id. A value no migrated PM claims is a
// residue and stays as written. Only state files whose raw text names one of the two keys are read.
const fs = require("fs");
const path = require("path");
const io = require("../../../workflow-state/state-io");
const { listStateRoots } = require("../../../workflow-state/state-io/state-root");
const { SESSION_ID_VALID_RE } = require("../../../workflow-state/state-io/core");
const { StateLockTimeoutError } = require("../../../workflow-state/state-io/state-lock");
const scan = require("../../../pm-session/scan");
const A = require("./alias");
const R = require("./record");

class Skip extends Error {}
const RENAMES = [["to_tag", "to_pm_id"], ["tag", "pm_id"]];

// targets(deadline?) -> [{sid, state}] of every readable state file holding notes (the first root wins per sid);
// null when the listing reached deadline first.
function targets(deadline) {
  const until = typeof deadline === "number" ? deadline : Infinity;
  const seen = new Map();
  for (const root of listStateRoots()) {
    let names;
    try { names = fs.readdirSync(root); } catch (_) { continue; }
    for (const name of names) {
      if (Date.now() >= until) return null;
      const sid = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
      if (!SESSION_ID_VALID_RE.test(sid) || seen.has(sid)) continue;
      try {
        const raw = fs.readFileSync(path.join(root, name), "utf8");
        if (raw.includes('"pm_notifications"') || raw.includes('"pm_owner_records"')) seen.set(sid, { sid, state: JSON.parse(raw) });
      } catch (_) { /* unreadable: not a target */ }
    }
  }
  return [...seen.values()];
}

// convert(state, map) -> {changed, residue: [{kind, value}]}; rewrites state in place. A null map only
// reports every old key as a residue.
function convert(state, map) {
  let changed = false;
  const residue = [];
  const move = (obj, pairs, kind) => {
    for (const [from, to] of pairs) {
      if (!obj || typeof obj !== "object" || !(from in obj)) continue;
      // New code already wrote the new key on this record: it is the newer value, so only the old key goes.
      if (map && to in obj) { delete obj[from]; changed = true; continue; }
      const v = obj[from];
      const id = !map ? undefined : v === null ? null : map.get(String(v).toLowerCase());
      if (id === undefined) { residue.push({ kind, value: String(v) }); continue; }
      obj[to] = id;
      delete obj[from];
      changed = true;
    }
  };
  for (const n of Array.isArray(state.pm_notifications) ? state.pm_notifications : []) move(n, RENAMES, "notification");
  const recs = state.pm_owner_records && typeof state.pm_owner_records === "object" ? Object.values(state.pm_owner_records) : [];
  for (const r of recs) move(r, [["tag", "pm_id"]], "owner-record");
  return { changed, residue };
}

// residueOf(entries?) -> [{kind, where: sid, value}] of every old value no migrated PM claims (excluded ones left out).
function residueOf(entries) {
  const ex = R.excludedSet();
  const map = A.idMap(entries || scan.listPmFilesRaw(), ex);
  const out = [];
  for (const t of targets()) {
    for (const r of convert(t.state, map).residue) if (!ex.has(r.value.toLowerCase())) out.push(Object.assign({ where: t.sid }, r));
  }
  return out;
}

// pendingNotes(entries) -> the number of state files still holding an old key a migrated PM claims.
function pendingNotes(entries) {
  const map = A.idMap(entries, R.excludedSet());
  return targets().filter((t) => convert(t.state, map).changed).length;
}

function rewrite(sid, map, timeoutMs) {
  try {
    io.updateTopLevel(sid, (rec) => {
      if (!rec.pm_notifications && !rec.pm_owner_records) throw new Skip();
      if (!convert(rec, map).changed) throw new Skip();
    }, { timeoutMs });
    return true;
  } catch (e) {
    if (e instanceof Skip) return true;
    if (e instanceof StateLockTimeoutError) return false;
    throw e;
  }
}

// phaseB({deadline, timeoutMs}) -> {cut}; notes_done_at is written only when nothing is left, every PM state
// is readable and a re-scan in the same PM lock still finds no old key. A cut listing rewrites nothing: a partial
// PM listing could map a value two PMs claim.
function phaseB(ctx) {
  const ex = R.excludedSet();
  const pms = scan.listPmFilesReportRaw({ deadline: ctx.deadline });
  const list = pms.cut ? null : targets(ctx.deadline);
  if (!list) return { cut: true };
  const map = A.idMap(pms.entries, ex);
  let left = 0;
  for (const t of list) {
    const probe = convert(JSON.parse(JSON.stringify(t.state)), map);
    left += probe.residue.filter((r) => !ex.has(r.value.toLowerCase())).length;
    if (!probe.changed) continue;
    if (Date.now() >= ctx.deadline) return { cut: true };
    if (!rewrite(t.sid, map, ctx.timeoutMs)) left += 1;
  }
  if (left > 0 || pms.unreadable.length > 0 || R.status().notes_done_at) return { cut: false };
  const recheck = targets(ctx.deadline);
  if (!recheck) return { cut: true };
  const again = recheck.some((t) => convert(t.state, null).residue.some((r) => r.value === "null" || !ex.has(r.value.toLowerCase())));
  if (!again) R.write({ notes_done_at: new Date().toISOString() });
  return { cut: false };
}

module.exports = { targets, convert, residueOf, pendingNotes, phaseB };
// --- END temporary: pm.tag → pm.id migration ---
