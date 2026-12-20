"use strict";
// The prose-read part of hooks/block-case-markers.js (#1452): the session's WORKFLOW_OFF (never
// WORKTREE_OFF) lets the check through with a notice; the block reason's heading and guidance.

const { languageOf, proseReadGuidance } = require("../test-gates/prose-read");

const PROSE_READ_HEADING = "[block-case-markers] Test file(s) read a prompt or docs .md as text:";
const PROSE_READ_GUIDANCE_EDIT = proseReadGuidance("Edit");
const PROSE_READ_BYPASS_NOTICE = "WARN: prose-read check bypassed by the session's WORKFLOW_OFF code=PROSE_READ_BYPASSED";

// proseReadOff(input) — the hook input's session carries WORKFLOW_OFF; a probe error is false.
function proseReadOff(input) {
  try {
    const { resolveSessionId } = require("../../workflow-state");
    const { isWorkflowOff } = require("../session-markers");
    const sid = resolveSessionId({ sessionIdFromInput: input.session_id, transcriptPath: input.transcript_path });
    return !!sid && isWorkflowOff(sid);
  } catch {
    return false;
  }
}

// isProseReadCandidate(c) — a language-match candidate the prose-read check judges.
const isProseReadCandidate = (c) => languageOf(c.rel, c.post) !== null;

module.exports = { PROSE_READ_HEADING, PROSE_READ_GUIDANCE_EDIT, PROSE_READ_BYPASS_NOTICE, proseReadOff, isProseReadCandidate };
