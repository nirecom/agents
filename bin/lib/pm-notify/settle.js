"use strict";
// `bin/pm-notify settle --id <id> --result ack|timeout|offline` (#2942): ack records the delivery; timeout and
// offline file the notification into the PM's mailbox under the PM lock (the PM reads it with `inbox --pm`).
// The mailbox is the addressed PM's id (a rename never moves it); a note whose PM is not local is routed by a
// new owner lookup, and one whose PM cannot be found goes to unassigned.jsonl with the reason.

const C = require("./common");
const box = require("./mailbox");
const { withPmLock, PmLockBusy } = require("../../../hooks/pm-session/pm-lock");

const RESULTS = ["ack", "timeout", "offline"];

// boxOf(note, entries) -> {name, reason?}: the mailbox a not-acknowledged note goes to.
function boxOf(note, entries) {
  const to = C.addresseeOf(note);
  const g = to ? C.pmOfId(to, entries) : null;
  if (g && typeof g.pm.id === "string") return { name: g.pm.id };
  const ref = C.refOfIssue(note.issue);
  const r = ref ? C.decidedOwnerOf(ref, C.OWNER_TIMEOUT_MS, entries) : { ok: false, reason: "issue-unreadable" };
  if (r.ok && r.owner && r.owner.id) return { name: r.owner.id };
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (r.ok && C.unmigratedOwner(r.owner)) return { name: "unassigned", reason: C.MIGRATION_PENDING };
  // --- END temporary: pm.tag → pm.id migration ---
  return { name: "unassigned", reason: r.ok ? `no-owner (was ${to || "none"})` : r.reason };
}

// file(note) -> the box name; the caller handles PmLockBusy. The PM states are read inside the lock.
function file(note) {
  return withPmLock(() => {
    const to = boxOf(note, C.scan.listPmFiles());
    box.deliver(to.name, C.boxEntry(note, to.reason));
    return to.name;
  });
}

function settle(argv) {
  const o = C.parseFlags(argv, ["id", "result"]);
  if (!o.id || !RESULTS.includes(o.result)) C.fail(2, "usage: settle --id <id> --result ack|timeout|offline", ["REASON=usage"]);
  const sid = C.sessionOf();
  const note = C.readNotes(sid).notes.find((n) => n && n.id === o.id);
  if (!note) C.fail(1, `no notification ${o.id} in session ${sid}`, ["REASON=unknown-id"]);
  if (o.result === "ack") {
    C.updateNotes(sid, (ns) => C.patchNote(ns, o.id, { result: "ack", reason: undefined }));
    return ["RESULT=ack"];
  }
  let name;
  try { name = file(note); } catch (e) {
    if (e instanceof PmLockBusy) C.fail(1, e.message, ["REASON=pm-lock-busy"]);
    throw e;
  }
  C.updateNotes(sid, (ns) => C.patchNote(ns, o.id, { result: name === "unassigned" ? "unassigned" : "mailbox", box: name, reason: o.result }));
  return [`RESULT=${name === "unassigned" ? "unassigned" : "mailbox"}`, `BOX=${name}`];
}

module.exports = { settle, file, boxOf };
