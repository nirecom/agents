"use strict";
// bin/lib/session-handover/downstream.js — the one command of the session-downstream (#3334): copy, wait for the end of
// the session-upstream, take the owners over, establish. Any failure before the establishment cancels the ticket.

const ticket = require("../../../hooks/lib/session-handover/ticket");
const local = require("../../../hooks/lib/session-handover/local-record");
const { waitStopped } = require("../../../hooks/lib/session-handover/stop-check");
const { reasonText } = require("../../../hooks/lib/session-handover/restart");
const { STAGE_COPIED, STAGE_REASSIGNING, advance } = require("./stages");
const { runPost } = require("./post");

const POLL_MS = 500;

class Failed extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}
const fail = (reason) => { throw new Failed(reason); };

// Whoever else moved the ticket meanwhile has also settled it.
const step = (id, to, d, fn) => { if (!advance(id, to, d.now(), fn)) fail("deadline-passed"); };

// copyState(t, d, way) -> Promise<the next step, or null for a PM>, once the copy is complete and both sides agree on it.
async function copyState(t, d, way) {
  if (t.session_type === "pm") return null;
  const r = await d.adopt(way);
  if (!r.ok || r.granularity !== "full") fail("copy-failed");
  const nextStep = await d.nextStep({ sid: way.to });
  if (!nextStep || nextStep !== t.upstream.next_step) fail("next-step-moved");
  return nextStep;
}

async function confirmStop(t, d) {
  const until = Date.parse(t.deadlines.stopped);
  for (;;) {
    const cur = ticket.read(t.ticket_id);
    if (!cur || cur.status !== "issued") fail("deadline-passed");
    if (cur.stop.requested_at) break;
    if (d.now() >= until) fail("not-stopped");
    await d.sleep(POLL_MS);
  }
  const r = await waitStopped({ sid: t.upstream.sid, attachId: t.upstream.attach_id, until }, d);
  if (!r.stopped) fail("not-stopped");
}

async function reassign(t, d, way) {
  const ok = t.session_type === "pm" ? (await d.pmInherit(way)).ok : (await d.retargetWip(way)).failed.length === 0;
  if (!ok) fail("reassign-failed");
}

async function takeOver(t, d, way) {
  const id = t.ticket_id;
  step(id, "copying", d);
  const nextStep = await copyState(t, d, way);
  step(id, STAGE_COPIED, d, (cur) => { cur.downstream.next_step = nextStep; });
  await confirmStop(t, d);
  step(id, "stopped", d, (cur) => { cur.stop.confirmed_at = new Date(d.now()).toISOString(); });
  step(id, STAGE_REASSIGNING, d);
  await reassign(t, d, way);
  step(id, ticket.STAGE_REASSIGNED, d);
  if (!ticket.establish(id, { nowMs: d.now() }).ok) fail("deadline-passed");
}

// finish(id, d) -> Promise<the answer for an established ticket>. Nothing in here can take the handover back.
async function finish(id, d) {
  const t = ticket.read(id);
  const { sid, next_step: nextStep } = t.downstream;
  const warnings = [];
  try { local.recordOutcome(sid, { signal: t.signal, outcome: "established", ticketId: id }); } catch { warnings.push("the handover event"); }
  let watch = [];
  if (t.session_type === "pm") try { watch = await d.watchLines(sid); } catch { /* the next SessionStart shows it */ }
  warnings.push(...(await runPost(id, d)).failed);
  const lines = [`HANDOVER=established`, ...(nextStep ? [`NEXT_STEP=${nextStep}`] : []), ...watch];
  if (warnings.length) lines.push(`warning: not finished yet, and tried again later: ${warnings.join(", ")}`);
  return { ok: true, reason: null, nextStep, lines };
}

// giveBack(id, reason, d) — settling needs the session-downstream to be stopped, so it is left to a detached process.
async function giveBack(id, reason, d) {
  ticket.cancel(id, { reason, nowMs: d.now() });
  const t = ticket.read(id);
  if (t && t.status === "established") return finish(id, d);
  try { await d.relay({ kind: "settle", ticketId: id }); } catch { /* the Stop of any session settles it */ }
  const why = (t && t.reason) || reason;
  return { ok: false, reason: why, nextStep: null, lines: [`${reasonText(why)}; the session-upstream goes on. Do no work in this session.`] };
}

// resume({ticketId, fromSid, sid, check?}, deps) -> Promise<{ok, reason, nextStep, lines}>. check: true only looks.
async function resume(o, deps) {
  const d = deps || require("../../../hooks/lib/session-handover/deps").defaults();
  const r = ticket.checkTicket({ ticketId: o.ticketId, fromSid: o.fromSid, sid: o.sid, nowMs: d.now() });
  if (!r.ok) return { ok: false, reason: r.reason, nextStep: null, lines: [r.message] };
  const t = r.ticket;
  if (o.check) return { ok: true, reason: null, nextStep: t.downstream.next_step, lines: [] };
  if (!o.sid) return { ok: false, reason: "no-session-id", nextStep: null, lines: ["the session ID of this session is unknown"] };
  const id = t.ticket_id;
  if (t.status === "established") return finish(id, d);
  // An earlier run of this command broke off: how far it came is not known well enough to go on from there.
  if (t.stage !== "issued") return giveBack(id, "interrupted", d);
  try {
    if (t.downstream.sid !== o.sid) ticket.update(id, (cur) => { cur.downstream.sid = o.sid; });
    await takeOver(t, d, { to: o.sid, from: t.upstream.sid, cwd: t.upstream.cwd, checkout: t.upstream.checkout });
  } catch (e) {
    return giveBack(id, e instanceof Failed ? e.reason : "interrupted", d);
  }
  return finish(id, d);
}

module.exports = { resume };
