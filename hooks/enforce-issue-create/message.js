"use strict";
// The refusal text: what was refused, and the sanctioned ways forward.

function blockMessage(reason) {
  return [
    `[enforce-issue-create] Blocked: ${reason}.`,
    "File issues through /issue-create: it reviews the draft and dispatches it with --final-artifact <path>.",
    "When no review was completed, /issue-create asks the user to approve filing without one; a new draft or a later user input needs a new answer.",
    "An incident is the one direct form: gh issue create --label type:incident.",
    "A graphql call is judged by its query: write it literally (no --input, @file or $VAR) so the hook can read it.",
    "To suspend enforcement for this session, use WORKFLOW_OFF (/enforce-workflow-off).",
  ].join("\n") + "\n";
}

module.exports = { blockMessage };
