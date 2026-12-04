"use strict";
// `bin/pm-notify detach --issue <ref> --phase before|after` (#2942, #3205): brackets a dispatch that may take a child
// off its meta parent (issue-create-dispatch.sh make-parent --children). before stores the owner answer as the
// issue's owner record; after compares the current answer with it and, when the PM differs (by PM id), records a
// detach notification addressed to the former PM (to_pm_id). An undecidable answer keeps the record. Fail-open: exit 0.

const C = require("./common");

function detach(argv) {
  const o = C.parseFlags(argv, ["issue", "phase"]);
  if (!o.issue || (o.phase !== "before" && o.phase !== "after")) C.fail(2, "usage: detach --issue <ref> --phase before|after", ["REASON=usage"]);
  const sid = C.sessionOf();
  const ref = C.refOf(o.issue);
  const key = C.keyOf(ref);
  const r = C.ownerOf(ref);
  if (!r.ok) return ["RESULT=undecidable", `REASON=${r.reason}`];
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (C.unmigratedOwner(r.owner)) return ["RESULT=undecidable", `REASON=${C.MIGRATION_PENDING}`];
  // --- END temporary: pm.tag → pm.id migration ---
  const id = r.owner ? r.owner.id : null;
  const at = new Date().toISOString();
  return C.updateNotes(sid, (notes, records) => {
    const first = C.recordedPmOf(records[key]);
    records[key] = { pm_id: id, at };
    if (o.phase === "before" || !first || first === id) return ["RESULT=recorded", `OWNER_ID=${id || ""}`];
    const note = C.newNote("detach", C.issueOf(ref), sid, { to_pm_id: first });
    notes.push(note);
    return ["RESULT=detach", `ID=${note.id}`, `TO_PM_ID=${first}`];
  });
}

module.exports = { detach };
