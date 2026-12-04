"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// `pm-state migrate-ids [--approve-residue <digest>]` and `pm-state migration-status` (KEY=VALUE lines).
// migrate-ids waits for the PM lock, migrates with no deadline, then prints MIGRATE_IDS=done|residue|busy,
// one RESIDUE_ITEM=<kind> <where> <value> loses=<what> per residue and RESIDUE_DIGEST (sha256, 16 hex).
// A matching digest excludes a mailbox / notification / owner-record residue; a pm-state residue (an unreadable
// state file included) never is. Code in a linked worktree aimed at the live state root prints
// MIGRATE_IDS=refused (exit 1) before taking the lock.
const crypto = require("crypto");
const PL = require("../../../pm-session/pm-lock");
const scan = require("../../../pm-session/scan");
const { listStateRoots } = require("../../../workflow-state/state-io/state-root");
const R = require("./record");
const L = require("./local");
const N = require("./notes");
const G = require("./worktree-guard");
const IDX = require("./index");

const MIGRATE_WAIT_MS = 30000;
const LOSES = { mailbox: "undelivered-mailbox-notes", notification: "notification-routing", "owner-record": "recorded-owner", "pm-state": "pm-id-of-this-pm-state" };

// residueItems() -> [{kind, where, value, loses}], one per (where, value), sorted by its line.
function residueItems() {
  const rep = scan.listPmFilesReportRaw();
  const entries = rep.entries;
  const items = rep.unreadable.map((f) => ({ kind: "pm-state", where: f, value: "unreadable", loses: [LOSES["pm-state"]] }));
  for (const g of L.groupsOf(entries)) {
    for (const e of g.members) {
      if (g.conflict || typeof e.pm.id !== "string") items.push({ kind: "pm-state", where: e.session_id, value: e.pm.id || e.pm.tag, loses: [LOSES["pm-state"]] });
    }
  }
  for (const t of L.pendingBoxes(entries)) items.push({ kind: "mailbox", where: `pm-mailbox/${t}.jsonl`, value: t, loses: [LOSES.mailbox] });
  const notes = new Map();
  for (const r of N.residueOf(entries)) {
    const k = `${r.where}\u0000${r.value.toLowerCase()}`;
    if (!notes.has(k)) { notes.set(k, { kind: r.kind, where: r.where, value: r.value, loses: [] }); items.push(notes.get(k)); }
    if (!notes.get(k).loses.includes(LOSES[r.kind])) notes.get(k).loses.push(LOSES[r.kind]);
  }
  return items.map((i) => Object.assign(i, { line: `RESIDUE_ITEM=${i.kind} ${i.where} ${i.value} loses=${i.loses.join(",")}` }))
    .sort((a, b) => (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));
}

const digestOf = (items) => crypto.createHash("sha256").update(items.map((i) => i.line).join("\n")).digest("hex").slice(0, 16);

function approveArg(argv) {
  const i = argv.indexOf("--approve-residue");
  return i >= 0 ? String(argv[i + 1] || "") : null;
}

function finish(patch) {
  const now = new Date().toISOString();
  const rec = R.status();
  R.write(Object.assign({ local_done_at: rec.local_done_at || now, notes_done_at: rec.notes_done_at || now, done_at: rec.done_at || now }, patch || {}));
  return { lines: ["MIGRATE_IDS=done"] };
}

const NEXT = "NEXT=after merge, cd to the main checkout and run node bin/pm-state migrate-ids there, or pin WORKFLOW_STATE_DIR and HOME/USERPROFILE to a temp dir to try this code";

function migrateIds(argv) {
  const approve = approveArg(argv || []);
  const g = G.guardOf({ roots: listStateRoots() });
  if (!g.ok) return { code: 1, lines: ["MIGRATE_IDS=refused", `REASON=code-in-linked-worktree ${g.codeRoot} would migrate the live state root ${g.root}`, NEXT] };
  try {
    return PL.withPmLock(() => {
      IDX.ensureLocal({ mode: "full" });
      const items = residueItems();
      if (items.length === 0) return finish();
      const digest = digestOf(items);
      if (approve === digest && !items.some((i) => i.kind === "pm-state")) {
        const excluded = [...new Set((R.status().excluded || []).concat(items.map((i) => i.value)))];
        return finish({ excluded });
      }
      return { code: 1, lines: ["MIGRATE_IDS=residue"].concat(items.map((i) => i.line), [`RESIDUE_DIGEST=${digest}`]) };
    }, { waitMs: MIGRATE_WAIT_MS });
  } catch (e) {
    if (e instanceof PL.PmLockBusy) return { code: 1, lines: ["MIGRATE_IDS=busy", `REASON=${e.message}`] };
    throw e;
  }
}

function migrationStatus() {
  const rec = R.status();
  const rep = scan.listPmFilesReportRaw();
  const entries = rep.entries;
  const flag = (v) => (v ? "1" : "0");
  // DONE=1 also needs nothing left to rewrite: old keys or an unreadable file after done_at turn it back to 0.
  const unreadable = rep.unreadable.length;
  const pending = N.pendingNotes(entries) + entries.filter((e) => typeof e.pm.id !== "string").length + unreadable;
  return {
    lines: [
      `LOCAL=${flag(rec.local_done_at)}`, `NOTES=${flag(rec.notes_done_at)}`, `DONE=${flag(rec.done_at && pending === 0)}`,
      `MAILBOX_PENDING=${L.pendingBoxes(entries).length}`, `CONFLICT=${L.groupsOf(entries).filter((g) => g.conflict).length}`,
      `RESIDUE=${new Set(N.residueOf(entries).map((r) => `${r.where}\u0000${r.value.toLowerCase()}`)).size}`,
      `UNREADABLE=${unreadable}`, `PENDING=${pending}`, `WORKTREE_GUARD=${flag(!G.guardOf({ roots: listStateRoots() }).ok)}`,
    ],
  };
}

module.exports = { migrateIds, migrationStatus, residueItems };
// --- END temporary: pm.tag → pm.id migration ---
