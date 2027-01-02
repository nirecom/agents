"use strict";
// hooks/lib/session-handover/ticket.js — the one file of an automatic session handover (#3334), written by both sessions.
// <id>.json is the ticket; <id>.open beside it marks a handover that still needs someone, settled or not.
// Every write runs under <id>.json.lock. Only files are touched inside it: a lock older than 10 s can be stolen.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { withLock } = require("../jsonl-rotating-log");
const { renameWithRetry } = require("../../workflow-state/state-io/rename-retry");

const SCHEMA = 1;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIGNALS = ["review_tests", "compactions"];
const SESSION_TYPES = ["workflow", "pm"];
const STATUSES = ["issued", "established", "cancelled"];
const READY_MS = 180 * 1000;
const STOPPED_MS = READY_MS + 30 * 1000;
const ESTABLISHED_MS = STOPPED_MS + 90 * 1000;
const ORPHAN_MS = 10 * 60 * 1000;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const LOCK_WAIT_MS = 5000;
// The stage that says the WIP and PM owners already point at the session-downstream.
const STAGE_REASSIGNED = "reassigned";

const REFUSALS = Object.freeze({
  "ticket-unreadable": "the handover ticket does not exist or cannot be read",
  "ticket-cancelled": "the handover was cancelled; the session-upstream goes on",
  "ticket-expired": "the time limit of the handover has passed",
  "ticket-established": "the handover is already finished",
  "ticket-other-upstream": "the handover ticket belongs to another session-upstream",
  "ticket-other-downstream": "the handover ticket belongs to another session-downstream",
});

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v !== "";
const isTime = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const iso = (ms) => new Date(ms).toISOString();
const isTicketId = (id) => typeof id === "string" && ID_RE.test(id);
const nowOf = (o) => (o && Number.isFinite(o.nowMs) ? o.nowMs : Date.now());

function ticketDir() {
  const stateDir = process.env.AGENTS_STATE_DIR;
  if (!stateDir) return path.join(os.homedir(), ".agents", "session-handover");
  const { toWindowsPath } = require("../branch-diff");
  return path.join(toWindowsPath(stateDir), "session-handover");
}

const fileOf = (id) => path.join(ticketDir(), `${id}.json`);
const markerOf = (id) => path.join(ticketDir(), `${id}.open`);

function isTicket(t, id) {
  return isObject(t) && t.schema === SCHEMA && t.ticket_id === id && SIGNALS.includes(t.signal)
    && SESSION_TYPES.includes(t.session_type) && STATUSES.includes(t.status) && isText(t.stage)
    && ["upstream", "downstream", "deadlines", "stop", "restore", "restart", "post"].every((k) => isObject(t[k]))
    && isText(t.upstream.sid) && ["ready", "stopped", "established"].every((k) => isTime(t.deadlines[k]));
}

// read(id) -> the ticket, or null when it is missing, malformed or of another id.
function read(id) {
  if (!isTicketId(id)) return null;
  try {
    const t = JSON.parse(fs.readFileSync(fileOf(id), "utf8"));
    return isTicket(t, id) ? t : null;
  } catch {
    return null;
  }
}

function write(t) {
  const file = fileOf(t.ticket_id);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(t, null, 2));
    renameWithRetry(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// update(id, fn) -> the ticket as written, or null when it is unreadable or fn(ticket) returned false (nothing written).
// fn changes the ticket in place and may touch files only. Throws ELOCKWAIT or a write error.
function update(id, fn) {
  if (read(id) === null) return null;
  return withLock(`${fileOf(id)}.lock`, { maxWaitMs: LOCK_WAIT_MS }, () => {
    const t = read(id);
    if (t === null || fn(t) === false) return null;
    write(t);
    return t;
  });
}

// settleAs(id, refusalOf, fields) -> {ok, reason}: the one place a ticket leaves `issued`, so only one settlement passes.
function settleAs(id, refusalOf, fields) {
  let reason = "ticket-unreadable";
  try {
    const done = update(id, (t) => {
      reason = t.status === "issued" ? refusalOf(t) : `already-${t.status}`;
      if (reason !== null) return false;
      Object.assign(t, fields);
      return true;
    });
    return { ok: done !== null, reason };
  } catch (e) {
    return { ok: false, reason: e && e.code === "ELOCKWAIT" ? "ticket-locked" : "ticket-write-failed" };
  }
}

function notEstablishable(t, nowMs) {
  if (nowMs > Date.parse(t.deadlines.established)) return "ticket-expired";
  if (!t.stop.confirmed_at) return "not-stopped";
  if (t.stage !== STAGE_REASSIGNED) return "not-reassigned";
  return t.session_type === "workflow" && !t.downstream.next_step ? "no-next-step" : null;
}

// establish(id, {nowMs}) -> {ok, reason}. Every condition is checked again under the lock; the marker goes with it.
function establish(id, o) {
  const nowMs = nowOf(o);
  const r = settleAs(id, (t) => notEstablishable(t, nowMs), { status: "established", settled_at: iso(nowMs) });
  if (r.ok) closeMarker(id);
  return r;
}

// cancel(id, {reason, nowMs}) -> {ok, reason}. The marker stays until the session-upstream is known to go on.
function cancel(id, o) {
  return settleAs(id, () => null, { status: "cancelled", reason: (o && o.reason) || "unstated", settled_at: iso(nowOf(o)) });
}

// withdraw(id, {nowMs}) -> {ok, reason}: the session-upstream cancels it itself and so knows of it. Refused once its stop
// was asked for.
function withdraw(id, o) {
  const at = iso(nowOf(o));
  return settleAs(id, (t) => (t.stop.requested_at ? "stop-requested" : null), {
    status: "cancelled", reason: "user-skipped", settled_at: at, post: { upstream_told: at, upstream_shown: at },
  });
}

const closeMarker = (id) => { if (isTicketId(id)) fs.rmSync(markerOf(id), { force: true }); };

function idsWith(ext) {
  let names;
  try {
    names = fs.readdirSync(ticketDir());
  } catch (e) {
    if (e && e.code === "ENOENT") return [];
    throw e;
  }
  return names.filter((n) => n.endsWith(ext)).map((n) => n.slice(0, -ext.length)).filter(isTicketId);
}

const hasMarker = (id) => isTicketId(id) && fs.existsSync(markerOf(id));

// openIds({nowMs}) -> the ids with a marker. read() of one may be null: an unreadable ticket, or one about to be written.
// A marker that had no ticket for 10 minutes is removed.
function openIds(o) {
  const nowMs = nowOf(o);
  return idsWith(".open").filter((id) => {
    if (fs.existsSync(fileOf(id))) return true;
    try {
      if (nowMs - fs.statSync(markerOf(id)).mtimeMs <= ORPHAN_MS) return true;
    } catch {
      return false;
    }
    closeMarker(id);
    return false;
  });
}

// list() -> every readable ticket.
const list = () => idsWith(".json").map(read).filter(Boolean);

function removeOld(nowMs) {
  for (const t of list()) {
    if (t.status === "issued" || hasMarker(t.ticket_id) || !(nowMs - Date.parse(t.settled_at) > KEEP_MS)) continue;
    try { fs.rmSync(fileOf(t.ticket_id), { force: true }); } catch { /* the next issue tries again */ }
  }
}

// issue({signal, session_type, upstream, hook_pid, restore?}, {nowMs}) -> the ticket written. Throws on a write error.
function issue(given, o) {
  const nowMs = nowOf(o);
  const id = crypto.randomUUID();
  const up = given.upstream;
  const t = {
    schema: SCHEMA, ticket_id: id, signal: given.signal, session_type: given.session_type, status: "issued", stage: "issued",
    upstream: Object.assign({ sid: null, launch_id: null, attach_id: null, cwd: null, checkout: null, next_step: null }, up),
    downstream: { sid: null, attach_id: null, name: null, next_step: null },
    deadlines: { ready: iso(nowMs + READY_MS), stopped: iso(nowMs + STOPPED_MS), established: iso(nowMs + ESTABLISHED_MS) },
    hook_pid: given.hook_pid || null, runner_pid: null, stop: { requested_at: null, confirmed_at: null },
    restore: Object.assign({ wip: {}, pm: null }, given.restore),
    restart: { count: 0, last_at: null, done_at: null, copies: [] },
    post: {}, reason: null, settled_at: null,
  };
  if (!isTicket(t, id)) throw new TypeError("session handover: the ticket to issue is incomplete");
  fs.mkdirSync(ticketDir(), { recursive: true });
  removeOld(nowMs);
  fs.writeFileSync(markerOf(id), "");
  try {
    write(t);
  } catch (e) {
    closeMarker(id);
    throw e;
  }
  return t;
}

// isDownstream(t, sid): by the sid the prompt hook left, else by the 8 digits the launcher printed, else unknown = yes.
function isDownstream(t, sid) {
  if (t.downstream.sid) return t.downstream.sid === sid;
  if (!t.downstream.attach_id) return true;
  const { claudeConfigDir } = require("../claude-config-dir");
  const { readBackgroundRecord } = require("../claude-background-record");
  const { isLaunched } = require("../session-reservations/stage");
  const id = String(t.downstream.attach_id).toLowerCase();
  return isLaunched(id, readBackgroundRecord(claudeConfigDir(), id), sid);
}

// checkTicket({ticketId, fromSid?, sid?, nowMs?}) -> {ok: true, ticket} | {ok: false, reason, message}. Writes nothing.
// sid: the session that uses the ticket as its session-downstream; only that one may pass with an established ticket.
function checkTicket(o) {
  const refused = (reason) => ({ ok: false, reason, message: REFUSALS[reason] });
  const t = read(o.ticketId);
  if (t === null) return refused("ticket-unreadable");
  if (o.fromSid !== undefined && o.fromSid !== t.upstream.sid) return refused("ticket-other-upstream");
  if (t.status === "cancelled") return refused("ticket-cancelled");
  if (t.status === "established") {
    if (!o.sid) return refused("ticket-established");
    return t.downstream.sid === o.sid ? { ok: true, ticket: t } : refused("ticket-other-downstream");
  }
  if (nowOf(o) > Date.parse(t.deadlines.established)) return refused("ticket-expired");
  if (o.sid && !isDownstream(t, o.sid)) return refused("ticket-other-downstream");
  return { ok: true, ticket: t };
}

module.exports = {
  STAGE_REASSIGNED, isTicketId, ticketDir, read, issue, update, establish, cancel, withdraw, openIds, hasMarker, closeMarker, list, checkTicket,
};
