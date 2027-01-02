"use strict";
// hooks/lib/session-handover/restart.js — makes the session-upstream of a failed handover go on, exactly once (#3334).
// The marker of the ticket is removed when it goes on, and when the three tries are used up; otherwise a later Stop
// tries again.

const ticket = require("./ticket");
const { liveEntry } = require("./stop-check");

const MAX_RESTARTS = 3;
const RETRY_MS = 60 * 1000;
const START_MS = 60 * 1000;
const EXIT_MS = 30 * 1000;
const POLL_MS = 500;
// The Stop hook of the session-upstream is ended by its own timeout before this, counted from the establishment limit;
// a live hook_pid after it belongs to another process.
const HOOK_GONE_MS = 90 * 1000;

const REASONS = Object.freeze({
  "deadline-passed": "the session-downstream did not take over in time",
  "launch-failed": "the session-downstream could not be started",
  "copy-failed": "the workflow state could not be copied in full",
  "next-step-moved": "the two sessions do not agree on the next step",
  "stop-failed": "the session-upstream could not be stopped",
  "not-stopped": "the end of the session-upstream could not be confirmed",
  "reassign-failed": "the WIP or the PM could not be handed over",
  "interrupted": "the session-downstream broke off in the middle of the handover",
  "user-prompt": "the user wrote to the session-upstream",
  "user-skipped": "the user chose not to hand over",
});
// reasonText(code) -> a fixed sentence. An unknown code is never shown: the text is also put on a command line.
const reasonText = (code) => (Object.hasOwn(REASONS, code) ? REASONS[code] : "the handover did not finish");

const PROMPT_RE = /^\[session-handover\] restart (\S+):/;
// restartPrompt(ticket) -> the message that wakes the session-upstream. No character that a shell reads inside "...".
const restartPrompt = (t) => `[session-handover] restart ${t.ticket_id}: the handover to a new session failed (${reasonText(t.reason)}). Go on with the work in this session.`;
const parseRestartPrompt = (prompt) => { const m = PROMPT_RE.exec(String(prompt || "").trim()); return m && ticket.isTicketId(m[1]) ? m[1] : null; };
const manualCommand = (t) => `claude --resume ${t.upstream.sid} --bg "${restartPrompt(t)}"`;

const iso = (ms) => new Date(ms).toISOString();

// slotFree(t, nowMs) -> whether the next try may begin.
const slotFree = (t, nowMs) => t.restart.count < MAX_RESTARTS && !(nowMs - Date.parse(t.restart.last_at) < RETRY_MS);

// takeSlot(id, nowMs) -> whether this process may try now. Taken under the ticket lock, so one of two settlers passes.
function takeSlot(id, nowMs) {
  return ticket.update(id, (t) => {
    if (!slotFree(t, nowMs)) return false;
    Object.assign(t.restart, { count: t.restart.count + 1, last_at: iso(nowMs) });
    return true;
  }) !== null;
}

// waitFor(ok, ms, d) -> Promise<whether ok() came true within ms>.
async function waitFor(ok, ms, d) {
  const until = d.now() + ms;
  for (;;) {
    if (ok()) return true;
    if (d.now() >= until) return false;
    await d.sleep(POLL_MS);
  }
}

const startedAt = (id) => { const t = ticket.read(id); return t !== null && Boolean(t.restart.done_at); };

// wake(t, d) -> Promise<whether a turn of the session-upstream began>. The exit of `claude` proves nothing: it may have
// started a copy under another id, and every such copy is stopped.
async function wake(t, d) {
  const id = t.ticket_id;
  const r = await d.resume({ sessionId: t.upstream.sid, prompt: restartPrompt(t), cwd: t.upstream.cwd });
  if (r.status !== "failed" && await waitFor(() => startedAt(id), START_MS, d)) return true;
  const now = ticket.read(id) || t;
  const copies = new Set([r.attachId, ...now.restart.copies.map((sid) => sid.slice(0, 8).toLowerCase())]);
  for (const attachId of copies) if (attachId && attachId !== t.upstream.attach_id) await d.stop(attachId);
  return false;
}

// continueUpstream(id, deps) -> Promise<{done, reason}> for a cancelled ticket.
async function continueUpstream(id, deps) {
  const d = deps || require("./deps").defaults();
  const open = (reason) => ({ done: false, reason });
  const close = (reason) => { ticket.closeMarker(id); return { done: true, reason }; };
  const t = ticket.read(id);
  if (!t || t.status !== "cancelled" || !ticket.hasMarker(id)) return { done: true, reason: "nothing-to-do" };
  if (t.restart.done_at) return close("started");
  const list = await d.sessions();
  if (!Array.isArray(list)) return open("session-list-unreadable");
  const entry = liveEntry(list, t.upstream.sid, d.isPidAlive);
  if (entry) {
    const hookWaits = Boolean(t.hook_pid) && d.now() < Date.parse(t.deadlines.established) + HOOK_GONE_MS && d.isPidAlive(t.hook_pid);
    if (hookWaits) return open("left-to-its-hook");
    // It works, or something it asked is open: its next Stop tells it about the failure. last_at alone spaces the looks.
    if (entry.status !== "idle") {
      ticket.update(id, (cur) => { cur.restart.last_at = iso(d.now()); });
      return open("busy");
    }
  }
  if (t.restart.count >= MAX_RESTARTS) return close("tries-used-up");
  if (!takeSlot(id, d.now())) return open("tried-a-moment-ago");
  if (entry) {
    await d.stop(t.upstream.attach_id);
    if (!await waitFor(() => !d.isPidAlive(entry.pid), EXIT_MS, d)) return open("still-running");
  }
  return await wake(t, d) ? close("started") : open("not-started");
}

module.exports = { MAX_RESTARTS, slotFree, takeSlot, reasonText, restartPrompt, parseRestartPrompt, manualCommand, continueUpstream };
