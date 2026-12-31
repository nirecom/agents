"use strict";
// `bin/pm-notify next` (#2942, #3205): hands out the next pending or undelivered notification of the calling session.
// The owner is looked up again on every try (owner, 2000 ms), so a resend reaches the current PM. A reopen is dropped
// once its issue is not OPEN, a merge while its PR is not MERGED (without a PR it is sent as unconfirmed), any note
// with no owner; an undecidable one (several holders included) stays undelivered with its reason. When the owner
// differs from the first owner record (a detach done outside the workflow), a detach note for the first owner is added.
// Prints `SEND` with ID/PM_ID/PM_NAME/SESSION/ISSUE/POINT/PR and the message between MESSAGE_BEGIN and MESSAGE_END,
// and marks the note sending, or nothing when none is left. A note still `sending` (an interrupted send) is handed out
// again; the PM drops the repeat by id. A note whose issue cannot be read reaches unassigned.jsonl at close.

const C = require("./common");
const { prStatesOf } = require("./pr-state");
const { batchedGraphql, refKey } = require("../forge-issue-links");

// forgeStateOf(ref) -> "OPEN" | "CLOSED" | null (unreadable).
function forgeStateOf(ref) {
  const r = batchedGraphql([ref], { fields: "number state", readNode: (n) => ({ ok: true, state: n.state || null }) }, { timeoutMs: C.OWNER_TIMEOUT_MS });
  const v = r.ok ? r.results[refKey(ref.repo, ref.number)] : null;
  return v && v.ok ? v.state : null;
}

// stateStop(note, ref) -> {drop} or {undecidable} when the forge says the point does not hold or cannot tell, else null.
function stateStop(note, ref) {
  if (note.point === "reopen") {
    const st = forgeStateOf(ref);
    if (!st) return { undecidable: "forge-state-unread" };
    return st === "OPEN" ? null : { drop: `forge-state-changed: ${st}` };
  }
  const pr = note.point === "merge" ? C.prOf(note) : null;
  if (!pr) return null;
  const st = prStatesOf([pr], { deadlineAt: Date.now() + C.OWNER_TIMEOUT_MS })[refKey(pr.repo, pr.number)];
  if (typeof st !== "string") return { undecidable: "pr-state-unread" };
  return st === "MERGED" ? null : { drop: "pr-not-merged" };
}

// targetOf(note, ref, ctx) -> {send:{id, name, session}} | {drop: reason} | {undecidable: reason}, plus
// record/detach when the owner answer is new or differs from the first owner record. ctx: {entries, records, forgeState}.
function targetOf(note, ref, ctx) {
  const to = C.toOf(note);
  if (to) {
    const g = C.pmOfId(to, ctx.entries);
    if (!g || typeof g.pm.id !== "string") return { undecidable: `pm-not-local: ${to}` };
    if (g.pm.archived_at) return { drop: "pm-ended" };
    return { send: { id: g.pm.id, name: C.S.nameOf(g.pm), session: g.session_id } };
  }
  const stop = ctx.forgeState ? stateStop(note, ref) : null;
  if (stop) return stop;
  const r = C.decidedOwnerOf(ref, C.OWNER_TIMEOUT_MS, ctx.entries);
  if (!r.ok) return { undecidable: r.reason };
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (C.unmigratedOwner(r.owner)) return { undecidable: C.MIGRATION_PENDING };
  // --- END temporary: pm.tag → pm.id migration ---
  const id = r.owner ? r.owner.id : null;
  const out = r.owner ? { send: { id, name: r.owner.name, session: r.owner.session_id } } : { drop: "no-owner" };
  const key = C.keyOf(ref);
  const first = C.recordedPmOf(ctx.records[key], ctx.entries);
  if (first === undefined || first !== id) out.record = { pm_id: id, at: new Date().toISOString() };
  if (first && first !== id) out.detach = first;
  return out;
}

// apply(notes, records, note, t, sid) — writes targetOf's answer into the notes and records.
function apply(notes, records, note, t, sid) {
  const key = C.keyOf(C.refOfIssue(note.issue));
  if (t.record) records[key] = t.record;
  if (t.detach) notes.push(C.newNote("detach", note.issue, sid, { to_pm_id: t.detach }));
  if (t.drop) C.patchNote(notes, note.id, { result: "dropped", reason: t.drop });
  else if (t.undecidable) C.patchNote(notes, note.id, { result: "undelivered", reason: t.undecidable });
  else C.patchNote(notes, note.id, { result: "sending", pm_id: t.send.id, session: t.send.session, reason: undefined });
}

function next(argv) {
  C.parseFlags(argv, []);
  const sid = C.sessionOf();
  const entries = C.scan.listPmFiles();
  const { notes, records } = C.readNotes(sid);
  for (const note of notes) {
    if (!note || !C.OPEN_RESULTS.includes(note.result)) continue;
    const ref = C.refOfIssue(note.issue);
    if (!ref) {
      if (note.result !== "undelivered" || note.reason !== "issue-unreadable") {
        C.updateNotes(sid, (ns) => C.patchNote(ns, note.id, { result: "undelivered", reason: "issue-unreadable" }));
      }
      continue;
    }
    const t = targetOf(note, ref, { entries, records, forgeState: true });
    C.updateNotes(sid, (ns, rs) => apply(ns, rs, note, t, sid));
    if (t.record) records[C.keyOf(ref)] = t.record;
    if (t.send) {
      const pr = C.prOf(note);
      return ["SEND", `ID=${note.id}`, `PM_ID=${t.send.id}`, `PM_NAME=${t.send.name || t.send.id}`, `SESSION=${t.send.session}`, `ISSUE=${note.issue}`, `POINT=${note.point}`,
        `PR=${pr ? C.prText(pr) : "-"}`, "MESSAGE_BEGIN", ...C.messageLines(note), "MESSAGE_END"];
    }
  }
  return [];
}

module.exports = { next, targetOf, apply };
