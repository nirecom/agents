"use strict";
// roleOf(sid) -> "pml2" | "pml1" | {role: "retired", level} | "workflow": the session's PM role from the PM state
// alone (#3056 p3 S3); a session name is never read. retired: an archived PM or an old generation (successor set),
// at the level of its own last PML2 record. Otherwise the current PML2 rule (pml2.levelOf) decides.
// roleText(role) -> the one-word form `bin/pm-state role` prints (ROLE=).

const S = require("./schema");

const rawOf = (sid) => require("../workflow-state/state-io").readRawState(sid);

// ownLevel(pm) -> "pml2" when the PM's own record still names a repo or holds the mark, else "pml1".
function ownLevel(pm) {
  const r = pm && pm.pml2;
  if (!r || typeof r !== "object") return "pml1";
  return (Array.isArray(r.repos) && r.repos.length > 0) || (r.all && typeof r.all === "object") ? "pml2" : "pml1";
}

function roleOf(sid, deps) {
  const state = ((deps && deps.readRawState) || rawOf)(sid);
  if (!S.hasPmMark(state)) return "workflow";
  const pm = state.pm;
  if (pm.archived_at || pm.successor_session_id) return { role: "retired", level: ownLevel(pm) };
  if (!pm.pml2) return "pml1";
  const scan = require("./scan");
  const entries = scan.listPmFilesRaw();
  if (!scan.isCurrentGeneration(sid, entries)) return { role: "retired", level: ownLevel(pm) };
  return require("./pml2").levelOf(S.pmKeyOf(pm), scan.listActivePms(entries));
}

const roleText = (role) => (role && typeof role === "object" ? role.role : role);

module.exports = { roleOf, roleText, ownLevel };
