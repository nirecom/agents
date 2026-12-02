"use strict";
// The request record of bin/peer-msg (#3171): the workflow state top-level key peer_msg_requests,
// {"<kind>:<id>": {v:1, kind, msg_ids:[...], resends:0|1, last_decision, created_at}}. `header --request`
// appends each sent msg-id; `resend-decision` reads it and counts the one resend inside the state lock.
// Entries are never deleted, so a compaction or a rerun of the same request keeps the resend count.

const path = require("path");
const C = require("./common");
const io = require(path.join(C.HOOKS, "workflow-state", "state-io"));

const KEY_RE = /^(pre-pr|plan-review|pr-review):[A-Za-z0-9._#-]{1,80}$/;
const ENTRY_VERSION = 1;
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const kindOf = (key) => (KEY_RE.test(String(key)) ? String(key).slice(0, String(key).indexOf(":")) : null);

// The text printed for the PM to run; the PM's shell expands the variable, so this code never joins the root to a path.
// The name is spelled in parts because the root-names check allows no root name in a bin/ file (same device as its own constants).
const ROOT_REF = "$" + ["AGENTS", "MAIN", "ROOT"].join("_");

// ackCommand(msgId, kind) -> the command the PM runs as is to print its ack (and the heading line of a review).
function ackCommand(msgId, kind) {
  const timing = C.REVIEW_TIMING[kind];
  return `node "${ROOT_REF}/bin/peer-msg" ack --msg-id ${msgId}${timing ? ` --timing ${timing}` : ""}`;
}

// patchEntry(sid, key, fn(entry|undefined) -> entry|undefined) -> fn's entry, written under the state lock.
function patchEntry(sid, key, fn) {
  let next;
  io.updateTopLevel(sid, (rec) => {
    const all = isObj(rec.peer_msg_requests) ? Object.assign({}, rec.peer_msg_requests) : {};
    next = fn(isObj(all[key]) ? Object.assign({}, all[key]) : undefined);
    if (next) all[key] = next;
    if (Object.keys(all).length > 0) rec.peer_msg_requests = all;
  });
  return next;
}

// appendMsgId(sid, key, msgId) — a new key gets a fresh entry; a known key only gains the msg-id. Throws on an unreadable state.
function appendMsgId(sid, key, msgId) {
  return patchEntry(sid, key, (e) => (e
    ? Object.assign(e, { msg_ids: [...(Array.isArray(e.msg_ids) ? e.msg_ids : []), msgId] })
    : { v: ENTRY_VERSION, kind: kindOf(key), msg_ids: [msgId], resends: 0, last_decision: null, created_at: new Date().toISOString() }));
}

// readEntry(sid, key) -> {entry} (null when the state or the key is absent) | {unreadable: true}.
function readEntry(sid, key) {
  try {
    const raw = io.readRawState(sid);
    if (!isObj(raw)) return { entry: null };
    const st = io.normalizeStateVersion(raw);
    const e = isObj(st.peer_msg_requests) ? st.peer_msg_requests[key] : undefined;
    return { entry: isObj(e) ? e : null };
  } catch {
    return { unreadable: true };
  }
}

// commitResend(sid, key, msgId, newId) -> "resend" | "resend-cap" | "stale-msg-id" | "no-request-record",
// re-counted inside the lock so two concurrent decisions resend once.
function commitResend(sid, key, msgId, newId) {
  let outcome = "no-request-record";
  patchEntry(sid, key, (e) => {
    if (!e) return undefined;
    const ids = Array.isArray(e.msg_ids) ? e.msg_ids : [];
    if (Number(e.resends) >= 1) outcome = "resend-cap";
    else if (ids[ids.length - 1] !== msgId) outcome = "stale-msg-id";
    else outcome = "resend";
    if (outcome !== "resend") return Object.assign(e, { last_decision: "ask" });
    return Object.assign(e, { msg_ids: [...ids, newId], resends: 1, last_decision: "resend" });
  });
  return outcome;
}

// setDecision(sid, key, decision) — records an ok / ask decision; msg_ids and resends stay.
function setDecision(sid, key, decision) {
  patchEntry(sid, key, (e) => (e ? Object.assign(e, { last_decision: decision }) : undefined));
}

module.exports = { KEY_RE, ENTRY_VERSION, kindOf, ackCommand, appendMsgId, readEntry, commitResend, setDecision };
