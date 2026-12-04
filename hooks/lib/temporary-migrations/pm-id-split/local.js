"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// Phase A: every PM state gets a PM id. Entries are grouped into PMs by union-find over their lower-case
// tag / retired_tags / rename_pending / id / legacy_tags and their sid / upstream_session_id (never the name).
// A group with two ids is CONFLICT and left unwritten. Old tags and ids are separate key spaces (tag: / id:),
// so an id-shaped old tag is an ordinary name and never joins the PM whose id it equals.
const fs = require("fs");
const path = require("path");
const io = require("../../../workflow-state/state-io");
const { StateLockTimeoutError } = require("../../../workflow-state/state-io/state-lock");
const scan = require("../../../pm-session/scan");
const { newPmId } = require("../../../pm-session/pm-id");
const MB = require(path.join(__dirname, "..", "..", "..", "..", "bin", "lib", "pm-notify", "mailbox.js"));
const R = require("./record");

const arr = (v) => (Array.isArray(v) ? v : []);
class Skip extends Error {}

// oldTagsOf(pm) -> the tags that named this entry, in order: tag, retired_tags, rename_pending, legacy_tags.
function oldTagsOf(pm) {
  const rp = pm.rename_pending && typeof pm.rename_pending === "object" ? pm.rename_pending : {};
  return [pm.tag].concat(arr(pm.retired_tags), [rp.from, rp.to], arr(pm.legacy_tags)).filter((t) => typeof t === "string" && t);
}

function keysOf(e) {
  const ks = [`sid:${e.session_id}`].concat(oldTagsOf(e.pm).map((t) => `tag:${t.toLowerCase()}`));
  if (typeof e.pm.id === "string" && e.pm.id) ks.push(`id:${e.pm.id.toLowerCase()}`);
  if (typeof e.pm.upstream_session_id === "string" && e.pm.upstream_session_id) ks.push(`sid:${e.pm.upstream_session_id}`);
  return ks;
}

// groupsOf(entries) -> [{members, id, tags, conflict}]; tags: every old tag of the group, deduplicated
// case-insensitively, the id left out.
function groupsOf(entries) {
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); }
    return k;
  };
  for (const e of entries) {
    const ks = keysOf(e);
    for (const k of ks) { const a = find(ks[0]); const b = find(k); if (a !== b) parent.set(a, b); }
  }
  const by = new Map();
  for (const e of entries) {
    const r = find(`sid:${e.session_id}`);
    if (!by.has(r)) by.set(r, []);
    by.get(r).push(e);
  }
  return [...by.values()].map((members) => {
    const ids = [...new Set(members.map((e) => e.pm.id).filter((v) => typeof v === "string" && v))];
    const id = ids.length === 1 ? ids[0] : null;
    const tags = [];
    for (const t of members.flatMap((e) => oldTagsOf(e.pm))) {
      if (t !== id && !tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
    }
    const conflict = ids.length > 1;
    return { members, id, tags, conflict };
  });
}

// rewrite(sid, id, legacyTags, timeoutMs) -> true when the state now holds the PM id.
function rewrite(sid, id, legacyTags, timeoutMs) {
  let already = false;
  try {
    io.updateTopLevel(sid, (rec) => {
      const pm = rec.pm;
      if (!pm || typeof pm !== "object" || Array.isArray(pm)) throw new Skip();
      if (typeof pm.id === "string") { already = true; throw new Skip(); }
      const rest = Object.assign({}, pm);
      for (const k of ["tag", "retired_tags", "rename_pending"]) delete rest[k];
      rec.pm = Object.assign({ id, name: pm.tag }, rest, { legacy_tags: legacyTags.slice() });
    }, { timeoutMs });
    return true;
  } catch (e) {
    if (e instanceof Skip) return already;
    if (e instanceof StateLockTimeoutError) return false;
    throw e;
  }
}

const boxExists = (tag) => { try { return fs.existsSync(MB.boxPath(tag)); } catch (_) { return false; } };

// pendingBoxes(entries, excluded?) -> the lower-case legacy tags of migrated entries whose mailbox is left.
function pendingBoxes(entries, excluded) {
  const ex = excluded || R.excludedSet();
  const out = new Map();
  for (const e of entries) {
    if (typeof e.pm.id !== "string") continue;
    for (const t of arr(e.pm.legacy_tags)) if (!ex.has(t.toLowerCase()) && !out.has(t.toLowerCase()) && boxExists(t)) out.set(t.toLowerCase(), t);
  }
  return [...out.values()];
}

// phaseA({deadline, timeoutMs}) -> {cut}; local_done_at is written when nothing is left. A state file that cannot
// be read counts as left: it may be a PM state, so it waits until fixed or deleted. A cut listing writes nothing:
// grouping a partial listing could give one PM two ids.
function phaseA(ctx) {
  const listed = scan.listPmFilesReportRaw({ deadline: ctx.deadline });
  if (listed.cut) return { cut: true };
  const entries = listed.entries;
  const used = scan.usedValues(entries);
  const reserved = new Set();
  let cut = false;
  for (const g of groupsOf(entries)) {
    if (g.conflict) continue;
    let id = g.id;
    let all = true;
    const todo = g.members.filter((m) => typeof m.pm.id !== "string");
    // The deadline is checked between PMs only: a PM cut half-written would read as two PMs.
    if (todo.length > 0 && Date.now() >= ctx.deadline) { cut = true; break; }
    for (const e of todo) {
      if (!id) { id = newPmId({ used, reserved }); reserved.add(id); }
      if (!rewrite(e.session_id, id, g.tags, ctx.timeoutMs)) all = false;
    }
    if (!all || !id) continue;
    for (const t of g.tags) {
      if (R.excludedSet().has(t.toLowerCase()) || !boxExists(t)) continue;
      // A cut here resumes next run: the group's entries hold the id, so only its mailboxes are left.
      if (Date.now() >= ctx.deadline) { cut = true; break; }
      try { MB.moveMailbox(t, id); } catch (_) { /* counted as MAILBOX_PENDING */ }
    }
    if (cut) break;
  }
  if (cut) return { cut };
  const rep = scan.listPmFilesReportRaw({ deadline: ctx.deadline });
  if (rep.cut) return { cut: true };
  const after = rep.entries;
  const clean = rep.unreadable.length === 0 && after.every((e) => typeof e.pm.id === "string") && !groupsOf(after).some((g) => g.conflict) && pendingBoxes(after).length === 0;
  if (clean && !R.status().local_done_at) R.write({ local_done_at: new Date().toISOString() });
  return { cut };
}

module.exports = { groupsOf, pendingBoxes, phaseA };
// --- END temporary: pm.tag → pm.id migration ---
