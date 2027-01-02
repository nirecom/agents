"use strict";
// bin/lib/session-handover/run.js — the detached process that leads one handover (#3334): start the session-downstream,
// stop the session-upstream once the copy is ready, and settle the ticket when the handover does not come about.

const ticket = require("../../../hooks/lib/session-handover/ticket");
const { settle } = require("../../../hooks/lib/session-handover/settle");
const { STAGE_COPIED } = require("./stages");

const POLL_MS = 1000;

// watch(id, until, ok, d) -> Promise<the ticket once ok(ticket), or null when it was settled or the time passed>.
async function watch(id, until, ok, d) {
  for (;;) {
    const t = ticket.read(id);
    if (!t) return null;
    if (ok(t)) return t;
    if (t.status !== "issued" || d.now() > until) return null;
    await d.sleep(POLL_MS);
  }
}

// stopUpstream(t, d) -> Promise<reason of the failure | null>. The request is written first: from then on a prompt to the
// session-upstream is refused instead of cancelling the handover.
async function stopUpstream(t, d) {
  const now = d.now();
  const asked = ticket.update(t.ticket_id, (cur) => {
    if (cur.status !== "issued" || now > Date.parse(cur.deadlines.ready)) return false;
    cur.stop.requested_at = new Date(now).toISOString();
    return true;
  });
  if (!asked) return "deadline-passed";
  const r = await d.stop(t.upstream.attach_id);
  return r && r.ok ? null : "stop-failed";
}

// lead(id, d) -> Promise<reason of the failure | null when established>.
async function lead(id, d) {
  const t = ticket.update(id, (cur) => { if (cur.status !== "issued") return false; cur.runner_pid = process.pid; return true; });
  if (!t) return "interrupted";
  const spawned = await d.spawn({ kind: t.session_type, origin: "handover", handover: { ticketId: id }, cwd: t.upstream.cwd, deadline: null });
  if (!spawned.ok) return "launch-failed";
  ticket.update(id, (cur) => { Object.assign(cur.downstream, { attach_id: spawned.attachId, name: spawned.name }); });
  const ready = await watch(id, Date.parse(t.deadlines.ready), (cur) => cur.status === "issued" && cur.stage === STAGE_COPIED, d);
  if (!ready) return "deadline-passed";
  const failure = await stopUpstream(ready, d);
  if (failure) return failure;
  const done = await watch(id, Date.parse(t.deadlines.established), (cur) => cur.status === "established", d);
  return done ? null : "deadline-passed";
}

// run(id, deps) -> Promise<{ok, reason}>. A ticket cancelled meanwhile by someone else keeps its own reason.
async function run(id, deps) {
  const d = deps || require("../../../hooks/lib/session-handover/deps").defaults();
  if (!ticket.read(id)) return { ok: false, reason: "ticket-unreadable" };
  let reason;
  try { reason = await lead(id, d); } catch { reason = "interrupted"; }
  if (reason === null) return { ok: true, reason: null };
  await settle(id, { reason }, d);
  const t = ticket.read(id);
  return t && t.status === "established" ? { ok: true, reason: null } : { ok: false, reason: (t && t.reason) || reason };
}

module.exports = { run };
