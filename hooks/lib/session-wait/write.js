"use strict";
// The one writer of the session wait state (#3228), shared by bin/pm-state wait and the /session-wait typed command.
// Permission is judged before this point (authority.js through the guard hook, or the user's own typed command).

const io = require("../../workflow-state/state-io");

const NOT_WORKFLOW = "not-a-workflow-session";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// isSessionId(sid) -> true for a Claude Code session id (a UUID) the state store also accepts; the CLI's argument check.
const isSessionId = (sid) => typeof sid === "string" && UUID_RE.test(sid) && io.SESSION_ID_VALID_RE.test(sid);

const isWorkflowSession = (state) => Boolean(state && state.steps && state.steps.workflow_init
  && state.steps.workflow_init.status === "complete");

// append(targetSid, build) -> {ok:true} | {ok:false, reason}; build(view) -> the event or null (nothing to write).
// The state is read first so a session with no state file gets none; the builder checks again inside the lock.
function append(targetSid, build) {
  if (typeof targetSid !== "string" || !io.SESSION_ID_VALID_RE.test(targetSid)) return { ok: false, reason: "invalid-session-id" };
  if (!isWorkflowSession(io.readState(targetSid))) return { ok: false, reason: NOT_WORKFLOW };
  let refused = false;
  io.appendEvents(targetSid, (_events, view) => {
    if (!isWorkflowSession(view)) { refused = true; return []; }
    const e = build(view);
    return e ? [Object.assign({ provenance: "declared", origin: "session-wait" }, e)] : [];
  });
  return refused ? { ok: false, reason: NOT_WORKFLOW } : { ok: true };
}

// setWait(targetSid, refs, by): refs [{repo:"owner/repo", number}] replace any wait the session had.
function setWait(targetSid, refs, by) {
  const copy = (refs || []).map((r) => ({ repo: r.repo, number: r.number }));
  return append(targetSid, () => ({ kind: "session_wait_set", refs: copy, by }));
}

// clearWait(targetSid, by): with no wait standing it appends nothing and still succeeds.
function clearWait(targetSid, by) {
  return append(targetSid, (view) => (view.session_wait ? { kind: "session_wait_clear", by } : null));
}

// refsOf(tokens, home) -> {ok:true, refs:[{repo, number}]} | {ok:false, reason}: 1..SESSION_WAIT_REFS_MAX refs given
// as N, #N, r#N or owner/repo#N, resolved against home (the caller's cwd origin).
function refsOf(tokens, home) {
  const { parseIssueFlagValue } = require("../parse-closes-issues");
  const W = require("../../pm-session/writer-common");
  const list = Array.isArray(tokens) ? tokens : [];
  if (list.length === 0) return { ok: false, reason: "no-ref: name at least one issue ref" };
  if (list.length > io.SESSION_WAIT_REFS_MAX) return { ok: false, reason: `too-many-refs: at most ${io.SESSION_WAIT_REFS_MAX}` };
  const refs = [];
  for (const t of list) {
    const ref = parseIssueFlagValue(String(t));
    if (!ref) return { ok: false, reason: `not-an-issue-ref: ${t}` };
    try { refs.push(W.normalizeRef(ref, home)); } catch (e) {
      if (e instanceof W.Refusal) return { ok: false, reason: String(e.message) };
      throw e;
    }
  }
  return { ok: true, refs };
}

module.exports = { setWait, clearWait, refsOf, isWorkflowSession, isSessionId, NOT_WORKFLOW };
