"use strict";
// standingOf({downstreamSid, upstreamSid, inherit}) -> the text that tells a resumed session who it is (#3125).
// Built from the state files alone, after the adoption: a progress file may tell of a dismissal that concerns another
// session, and a session that read it first believed it. inherit: the inherit_result of the view, or null.

const { SESSION_ID_VALID_RE } = require("../../../hooks/workflow-state/state-io");

const validSid = (sid) => typeof sid === "string" && SESSION_ID_VALID_RE.test(sid);

// successorOf(sid, pm) -> the session that holds the PM now, or null.
function successorOf(sid, pm) {
  const S = require("../../../hooks/pm-session/schema");
  const current = require("../../../hooks/pm-session/scan").currentOf(S.pmKeyOf(pm));
  const now = current ? current.session_id : pm.successor_session_id;
  return now && now !== sid ? now : null;
}

// roleLines(sid, upstreamSid) -> the role word of `bin/pm-state role`, and what it means for this session.
function roleLines(sid, upstreamSid) {
  const { roleOf, roleText } = require("../../../hooks/pm-session/role");
  const role = roleText(roleOf(sid));
  const head = `Its role is ${role}.`;
  if (role === "workflow") return [head, "It is no PM session."];
  const { pm } = require("../../../hooks/workflow-state/state-io").readRawState(sid);
  if (role === "retired") {
    const next = successorOf(sid, pm);
    return [head, next ? `The PM is now session ${next}; do not act as the PM here.` : "The PM has ended; do not act as the PM here."];
  }
  return [head, pm.upstream_session_id === upstreamSid ? `It is the PM now, taken over from session ${upstreamSid}.` : "It is the PM."];
}

function takeoverLine(upstreamSid, inherit) {
  if (!validSid(upstreamSid)) return "The session-upstream that was named has no valid id, so nothing was taken over.";
  if (!inherit) return `Nothing is known of the session-upstream ${upstreamSid}, so nothing was taken over.`;
  if (inherit.ok === true) return `It took over the workflow state of the session-upstream ${upstreamSid}.`;
  return `It did not take over the workflow state of the session-upstream ${upstreamSid}; inherit_result says why.`;
}

function standingOf({ downstreamSid, upstreamSid, inherit }) {
  const lines = [];
  if (validSid(downstreamSid)) {
    lines.push(`This session is ${downstreamSid}.`);
    try { lines.push(...roleLines(downstreamSid, upstreamSid)); } catch { lines.push("Its role cannot be read; ask `bin/pm-state role`."); }
  } else {
    lines.push("The id of this session is unknown.");
  }
  lines.push(takeoverLine(upstreamSid, inherit));
  lines.push("The progress file and the handoff records speak of earlier sessions; where they differ, this text holds.");
  return lines.join(" ");
}

module.exports = { standingOf };
