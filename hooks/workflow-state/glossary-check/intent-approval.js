"use strict";
// hooks/workflow-state/glossary-check/intent-approval.js — whether the intent.md bytes a glossary
// reader holds are the version approved with CONFIRM_INTENT, and the one text that says how to
// approve them again. Read by bin/lib/glossary-provenance.js and scope/sources.js.
// No single quote in the text: next-step wraps NEXT_HINT in them.

const INTENT_UNAPPROVED_CODE = "intent-glossary-unapproved";

function approvalRecordOf(sid) {
  try {
    const { readState } = require("../state-io");
    const { readPlanApproval } = require("../completion-approval");
    return readPlanApproval(readState(sid), "clarify_intent");
  } catch {
    return null;
  }
}

// intentApprovalOf(sid, firstSid, content) -> { ok: true, sha } | { ok: false, reason:
// "intent-unapproved" | "intent-modified" }. The record is the current session's, bound to firstSid.
function intentApprovalOf(sid, firstSid, content) {
  const rec = approvalRecordOf(sid);
  if (!rec || rec.source !== "confirm-sentinel" || typeof rec.artifact_sha256 !== "string" ||
    rec.artifact_sha256 === "" || rec.artifact_session_id !== firstSid) {
    return { ok: false, reason: "intent-unapproved" };
  }
  const { shaOfArtifactBuffer } = require("../completion-approval");
  const sha = shaOfArtifactBuffer(Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8"), "clarify_intent");
  return sha === rec.artifact_sha256 ? { ok: true, sha } : { ok: false, reason: "intent-modified" };
}

// reapprovalText(sid, rerun) — rerun: the check to run last, as the reader would type it.
function reapprovalText(sid, rerun) {
  return `correct the Glossary section of intent.md, run: check-glossary-drift --session ${sid || "<sid>"} --step clarify_intent --record, ` +
    `then run: next-step --gate, follow its GATE_ACTION and take CONFIRM_INTENT again, then re-run: ${rerun}`;
}

module.exports = { INTENT_UNAPPROVED_CODE, intentApprovalOf, reapprovalText };
