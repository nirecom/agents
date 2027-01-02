"use strict";
// hooks/gate-session-handover/downstream.js — a session-downstream only reads until its ticket is established (#3334),
// so two sessions never work on the same task.

const { skillOf, recordsAnyStep } = require("./step-records");

const EDIT_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit", "editFiles"];
const TAKE_OVER_SKILL = "resume-session";
const EXIT = "`echo \"<<WORKFLOW_SESSION_HANDOVER_SKIPPED: {reason}>>\"`";

function works(input) {
  const skill = skillOf(input);
  if (skill) return skill !== TAKE_OVER_SKILL;
  return EDIT_TOOLS.includes(input.tool_name) || recordsAnyStep(input);
}

// downstream(input, {nowMs}) -> the refusal text, or null.
function downstream(input, { nowMs }) {
  const id = require("../lib/session-handover/local-record").read(input.session_id).as_downstream;
  if (!id) return null;
  const t = require("../lib/session-handover/ticket").read(id);
  if (!t || t.status === "established" || !works(input)) return null;
  const { inTime } = require("../lib/session-handover/pending");
  if (t.status === "cancelled" || !inTime(t, nowMs)) {
    return `[session-handover] The handover to this session did not finish, and the session-upstream goes on with the work. This session may end. To use it as an ordinary session, the user approves ${EXIT}.`;
  }
  return `[session-handover] This session has not taken over yet. Finish /resume-session --from ${t.upstream.sid} --ticket ${id} first; until then it may only read. To use it as an ordinary session instead, the user approves ${EXIT}.`;
}

module.exports = { downstream };
