"use strict";
// The lines SessionStart prints about what this session did or did not inherit.
//
// Extracted from hooks/session-start.js so #2218's cross-session route can be
// named at every refusal: an ancestor that was found and refused, and a
// crash-resume with no lineage at all, both now have `/resume-session --from`
// as an answer instead of an unexplained silence.

function adoptCommands(sessionId, upstreamSid) {
  return [
    "It is NOT inherited automatically. If this session continues that work:",
    "  interactive     : run /workflow-init and choose \"adopt\"",
    `  non-interactive : node bin/workflow/adopt-session-state --session ${sessionId} --from ${upstreamSid}`,
    `  across worktrees: /resume-session --from ${upstreamSid}`,
  ];
}

function isRefusal(decision) {
  return decision === "context-mismatch"
    || (typeof decision === "string" && decision.indexOf("not-resumable:") === 0);
}

// buildInheritanceNotice({ sessionId, sessionSource, inheritedFromSessionId,
//   inheritanceResult, inheritCandidateSid, inheritDecision, adoptCandidate }) → [line, ...]
function buildInheritanceNotice(input) {
  const o = input || {};
  if (o.inheritedFromSessionId) {
    const lines = [
      `Inherited workflow steps from session ${o.inheritedFromSessionId} ` +
      `(fork lineage, SessionStart source=${o.sessionSource})`,
    ];
    // What was held back and why (#2633-1): a reverted stage must be visible here,
    // or the session resumes not knowing it has to re-approve.
    if (o.inheritanceResult) {
      try {
        const { describeGranularInheritance } = require("../workflow-state/inheritance/apply");
        lines.push(describeGranularInheritance(o.inheritanceResult));
      } catch (_) { /* fail-open: the status block below still shows the pending steps */ }
    }
    return lines;
  }
  if (o.inheritDecision === "timed-out") {
    return [
      "The workflow steps of the session this one continues could not be inherited in time. " +
      `To carry them over, run /resume-session${o.inheritCandidateSid ? ` --from ${o.inheritCandidateSid}` : ""}.`,
    ];
  }
  if (o.inheritCandidateSid && isRefusal(o.inheritDecision)) {
    // An ancestor WAS found and deliberately refused. Silence here would read as
    // "no prior work existed", which is the opposite of the truth.
    return [
      `Prior session ${o.inheritCandidateSid} is in this session's lineage but was ` +
      `not inherited (${o.inheritDecision}).`,
    ].concat(adoptCommands(o.sessionId, o.inheritCandidateSid));
  }
  if (o.inheritDecision === "startup-no-lineage" && o.adoptCandidate) {
    return [
      `A recent session ${o.adoptCandidate.sessionId} on this cwd+branch has workflow state ` +
      `(last activity ${o.adoptCandidate.last_activity}).`,
    ].concat(adoptCommands(o.sessionId, o.adoptCandidate.sessionId));
  }
  return [];
}

module.exports = { buildInheritanceNotice };
