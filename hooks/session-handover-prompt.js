#!/usr/bin/env node
"use strict";
// UserPromptSubmit hook of the automatic session handover (#3334): a prompt to a session being handed over is never lost,
// a restarted session-upstream learns why it goes on, and the session-downstream makes itself known to its ticket.

const ticket = require("./lib/session-handover/ticket");
const local = require("./lib/session-handover/local-record");
const { inTime, openTickets } = require("./lib/session-handover/pending");
const { parseRestartPrompt, reasonText } = require("./lib/session-handover/restart");

const TAKE_OVER_RE = /^\/resume-session\s+--from\s+(\S+)\s+--ticket\s+(\S+)\s*$/;
const say = (text) => `[session-handover] ${text}`;
const iso = (ms) => new Date(ms).toISOString();

function movedTo(t) {
  const { name, attach_id: attachId } = t.downstream;
  const how = attachId ? ` (claude attach ${attachId})` : "";
  return { block: say(`This session was handed over to ${name || "a new session"}${how}. Write there; this message was not sent.`) };
}

function sendSettler(id, d) {
  try { d.relay({ kind: "settle", ticketId: id }); } catch { /* the Stop of any session settles it */ }
}

// cancelled(t, reason, d) -> the ticket after it was cancelled and its settler sent, whatever it became meanwhile.
function cancelled(t, reason, d) {
  if (ticket.cancel(t.ticket_id, { reason, nowMs: d.now() }).ok) sendSettler(t.ticket_id, d);
  return ticket.read(t.ticket_id) || t;
}

// restarted(id, sid, d) — the prompt that wakes the session-upstream. Under another ID it woke a copy, which must not work.
function restarted(id, sid, d) {
  let t = ticket.read(id);
  if (!t) return null;
  if (sid !== t.upstream.sid) {
    ticket.update(id, (cur) => { if (cur.restart.copies.includes(sid)) return false; cur.restart.copies.push(sid); return true; });
    return { block: say("This is a copy of the session to restart. Close it; the work does not go on here.") };
  }
  if (t.status === "issued") t = cancelled(t, "interrupted", d);
  if (t.status === "established") return movedTo(t);
  ticket.update(id, (cur) => { cur.restart.done_at = cur.restart.done_at || iso(d.now()); });
  const why = `This session was stopped for a handover to a new session. The handover failed: ${reasonText(t.reason)}.`;
  if (t.session_type === "pm") return { context: say(`${why} Go on as the PM of this session.`) };
  return { context: say(`${why} Its checkout is ${t.upstream.checkout}; work there. Run \`node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session ${sid}\` and go on with what it answers.`) };
}

function claim(fromSid, ticketId, sid, d) {
  if (!ticket.checkTicket({ ticketId, fromSid, sid, nowMs: d.now() }).ok) return;
  local.update(sid, () => ({ as_downstream: ticketId }));
  ticket.update(ticketId, (t) => { t.downstream.sid = sid; });
}

// toUpstream(sid, d) — any other prompt: it takes the session back while that is possible, and is refused after that.
function toUpstream(sid, d) {
  const done = ticket.list().find((t) => t.upstream.sid === sid && t.status === "established");
  if (done) return movedTo(done);
  for (const t of openTickets({ nowMs: d.now() }).filter((x) => x.upstream.sid === sid && x.status === "issued")) {
    if (t.stop.requested_at && inTime(t, d.now())) return movedTo(t);
    if (cancelled(t, "user-prompt", d).status === "established") return movedTo(t);
  }
  return null;
}

// run(input, {now, relay}?) -> Promise<{block} | {context} | null>.
async function run(input, deps) {
  const d = deps || require("./lib/session-handover/deps").defaults();
  const sid = input && input.session_id;
  if (!sid) return null;
  const prompt = String(input.prompt || "").trim();
  const id = parseRestartPrompt(prompt);
  if (id) return restarted(id, sid, d);
  const m = prompt.match(TAKE_OVER_RE);
  if (m) claim(m[1], m[2], sid, d);
  return toUpstream(sid, d);
}

async function main() {
  const read = require("./lib/read-stdin").readHookInput();
  const out = read.kind === "ok" ? await run(read.input) : null;
  if (!out) return;
  process.stdout.write(JSON.stringify(out.block ? { decision: "block", reason: out.block }
    : { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: out.context } }));
}

if (require.main === module) main().catch(() => {});

module.exports = { run };
