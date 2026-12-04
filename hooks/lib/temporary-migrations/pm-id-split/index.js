"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// ensureLocal({mode, entries?}) -> true when a migration run took place (the caller re-lists).
//   auto   (scan.listPmFiles): nothing after done_at, nor while this process holds the PM lock or a state
//          lock; else one PM lock attempt (busy: left to the next run, reading goes through the alias).
//   locked (writer dispatch): the caller holds the PM lock.   full (migrate-ids): no deadline, default lock wait.
// auto / locked share LOCAL_MIGRATION_MS for phase A and B together (listings and mailbox moves included; a cut
// leaves the rest to the next run) and try each state lock for 1 ms.
const PL = require("../../../pm-session/pm-lock");
const SL = require("../../../workflow-state/state-io/state-lock");
const scan = require("../../../pm-session/scan");
const R = require("./record");
const L = require("./local");
const N = require("./notes");
const G = require("./worktree-guard");
const { listStateRoots } = require("../../../workflow-state/state-io/state-root");

const LOCAL_MIGRATION_MS = 300;

function needed(rec, entries) {
  if (!rec.local_done_at || (entries || scan.listPmFilesRaw()).some((e) => typeof e.pm.id !== "string")) return true;
  return !rec.notes_done_at;
}

function run(mode) {
  const full = mode === "full";
  const ctx = { deadline: full ? Infinity : Date.now() + LOCAL_MIGRATION_MS, timeoutMs: full ? undefined : 1 };
  const a = L.phaseA(ctx);
  if (!a.cut) N.phaseB(ctx);
  return true;
}

function ensureLocal(opts) {
  const o = opts || {};
  const mode = o.mode || "auto";
  // Code in a linked worktree never migrates the live state root, in any mode; reads go through the alias.
  if (!G.guardOf({ roots: listStateRoots() }).ok) return false;
  const rec = R.status();
  // full runs even after done_at: a pre-migration session may have written old keys since.
  if (mode === "full") return run(mode);
  if (rec.done_at) return false;
  if (mode === "auto" && (PL.isHeld() || SL.anyHeld())) return false;
  try {
    if (!needed(rec, o.entries)) return false;
    if (mode === "locked") return run(mode);
    return PL.withPmLock(() => run(mode), { tryOnce: true });
  } catch (_) {
    return false;
  }
}

module.exports = { LOCAL_MIGRATION_MS, ensureLocal };
// --- END temporary: pm.tag → pm.id migration ---
