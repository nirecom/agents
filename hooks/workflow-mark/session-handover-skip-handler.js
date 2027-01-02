"use strict";
// SESSION_HANDOVER_SKIPPED (#3334): the user keeps the work in this session.
//   echo "<<WORKFLOW_SESSION_HANDOVER_SKIPPED: <reason>>>"
// A session-upstream withdraws its handover; a session-downstream that is not established becomes an ordinary session.

const { SESSION_HANDOVER_SKIPPED_RE_DQ, SESSION_HANDOVER_SKIPPED_LOOKSLIKE_RE } = require("../lib/sentinel-patterns");
const { sanitizeLine } = require("../lib/output-sanitize");
const { validateSkipReason } = require("./skip-reason");
const ticket = require("../lib/session-handover/ticket");
const local = require("../lib/session-handover/local-record");

const LABEL = "WORKFLOW_SESSION_HANDOVER_SKIPPED";
const FORM = "echo \"<<WORKFLOW_SESSION_HANDOVER_SKIPPED: <reason>>>\" (<reason> must not contain >)";

function startSettler(id) {
  try { require("../lib/session-handover/relay").start({ kind: "settle", ticketId: id }); } catch { /* the Stop of any session settles it */ }
}

// emptyState(sid) — the copied events must go, so this writes the whole file: writeState would keep those on disk.
function emptyState(sid) {
  const core = require("../workflow-state/state-io/core");
  const { withStateLock } = require("../workflow-state/state-io/state-lock");
  withStateLock(sid, () => {
    const own = (core.readRawState(sid) || {}).session_start_context;
    const fresh = core.createInitialState(sid, core.getCurrentContext());
    if (own) fresh.session_start_context = own;
    core.writeStateLocked(sid, fresh);
  });
}

// keepUpstream(sid) -> {ok, text}.
function keepUpstream(sid) {
  const { openTickets } = require("../lib/session-handover/pending");
  const t = openTickets({ nowMs: Date.now() }).find((x) => x.upstream.sid === sid && x.status === "issued");
  if (t) {
    const r = ticket.withdraw(t.ticket_id, { nowMs: Date.now() });
    if (!r.ok) return { ok: false, text: `the handover can no longer be taken back (${r.reason})` };
    local.giveUp(sid, { signal: t.signal, outcome: "skipped", ticketId: t.ticket_id });
    startSettler(t.ticket_id);
  } else {
    const { signal } = require("../lib/session-handover/signal").signalOf(sid);
    if (!signal) return { ok: false, text: "no handover is due for this session" };
    local.giveUp(sid, { signal, outcome: "skipped" });
  }
  return { ok: true, text: "the work goes on in this session; the handover may be offered again after the next compaction" };
}

// releaseDownstream(sid, id) -> {ok, text}. `released` is written first: a settler that sees the ticket cancelled would
// otherwise stop this session.
function releaseDownstream(sid, id) {
  const t = ticket.read(id);
  if (t && t.status === "established") return { ok: false, text: "this session has already taken over; nothing holds it back" };
  if (t) {
    ticket.update(id, (cur) => { cur.downstream.released = true; });
    const r = ticket.cancel(id, { reason: "user-skipped", nowMs: Date.now() });
    if (!r.ok && r.reason !== "already-cancelled") return { ok: false, text: `the handover could not be cancelled (${r.reason})` };
  }
  emptyState(sid);
  local.update(sid, () => ({ as_downstream: undefined }));
  if (t) startSettler(id);
  return { ok: true, text: "the handover is cancelled and this is an ordinary session with an empty workflow state; the session-upstream goes on with its work" };
}

function handle(ctx) {
  const { cmd, sessionId, pushMessage, pushUnapplied } = ctx;
  const m = cmd.match(SESSION_HANDOVER_SKIPPED_RE_DQ);
  if (!m) {
    if (!SESSION_HANDOVER_SKIPPED_LOOKSLIKE_RE.test(cmd)) return false;
    pushUnapplied(`workflow-mark: malformed ${LABEL} — a reason is required. Expected: ${FORM}; state unchanged.`);
    return true;
  }
  const v = validateSkipReason(sanitizeLine(m[1]));
  if (!v.ok) {
    pushUnapplied(`workflow-mark: ${LABEL} rejected — ${v.msg} State unchanged.`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
    return true;
  }
  try {
    const id = local.read(sessionId).as_downstream;
    const taking = id && (ticket.read(id) || {}).status !== "established";
    const r = taking ? releaseDownstream(sessionId, id) : keepUpstream(sessionId);
    if (r.ok) pushMessage(`[workflow] ${LABEL}: ${r.text} (${v.reason}).`);
    else pushUnapplied(`workflow-mark: ${LABEL} rejected — ${r.text}. State unchanged.`);
  } catch (e) {
    pushUnapplied(`workflow-mark: ${LABEL} did not finish — ${e.message}. Emit it again.`);
  }
  return true;
}

module.exports = { handle };
