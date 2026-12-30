"use strict";
// hooks/lib/workflow-exits.js — the two user exits every guard of the session close names (#3382).

const TWO_EXITS_TEXT = "Two exits end this requirement, both approved by the user: WORKFLOW_OFF (/enforce-workflow-off) " +
  "or a workflow abort (/workflow-abort-accepted).";

// isWorkflowEnded(sid) -> true when the user took one of them.
function isWorkflowEnded(sid) {
  return require("./session-markers").isWorkflowOff(sid) || require("../workflow-state/workflow-abort").isWorkflowAborted(sid);
}

module.exports = { TWO_EXITS_TEXT, isWorkflowEnded };
