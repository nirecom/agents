"use strict";
// Which assigned PM a workflow session contacts (#3118): the one decision the PR contact, the plan audit gate
// and the pre-verification review share, so the user answers it once per candidate set. Rows, first match wins:
//   1 the lookup failed in part or whole, or a candidate has no id -> the named PM, unrecorded; else ask
//   2 zero or one candidate -> none / that PM      3 a named PM -> that PM, recorded
//   4 the record covers exactly this candidate set -> the recorded PM      5 anything else -> ask
// The record is <first session of the chain>.control/pm-destination.json. Hooks only read it.

const fs = require("fs");
const path = require("path");

const HOOKS = path.join(__dirname, "..", "..", "hooks");
const W = () => require(path.join(HOOKS, "lib", "pm-review-writer"));
const sidecar = () => require(path.join(HOOKS, "lib", "control-sidecar"));
const firstSidOf = (sid) => require(path.join(HOOKS, "workflow-state", "state-ancestry")).resolveFirstSid(sid);
const { sameTag } = require(path.join(HOOKS, "pm-session", "schema"));

const RECORD_FILE = "pm-destination.json";
const SCHEMA_VERSION = 1;

// A lookup reason carries refs and details; only its code reaches a reader.
const reasonCode = (r) => String(r || "").split(":")[0].replace(/[^A-Za-z0-9_-]/g, "") || "unknown";

const hasId = (c) => typeof c.id === "string" && c.id !== "";
const idsOf = (cands) => cands.map((c) => c.id).sort();

// pickExplicit(cands, explicit) -> {pm} | {refused}: never a guess, never someone outside the candidates.
function pickExplicit(cands, explicit) {
  let hits;
  if (typeof explicit.pmSession === "string") {
    hits = cands.filter((c) => c.session_id === explicit.pmSession);
  } else {
    const ref = explicit.pm;
    const byId = cands.filter((c) => hasId(c) && c.id === ref);
    hits = byId.length > 0 ? byId : cands.filter((c) => sameTag(c.name, ref));
  }
  if (hits.length === 1) return { pm: hits[0] };
  return { refused: hits.length > 1 ? "pm-name-ambiguous" : "audit-route-not-a-candidate" };
}

// unsettledReason(lookup, cands) -> the row 1 reason, or null when the candidate set is complete.
function unsettledReason(lookup, cands) {
  if (lookup.decided !== true || (Array.isArray(lookup.undecided) && lookup.undecided.length > 0)) return "lookup-failed";
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-04 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (!cands.every(hasId)) return "pm-id-missing";
  // --- END temporary: pm.tag → pm.id migration ---
  return null;
}

// decide({lookup, record, explicit}) -> {dest: "pm"|"none"|"ask", row, pm, pms, reason, failure, write}. Pure.
// pms is every current candidate whatever dest is; failure is the lookup's code when it left no candidate;
// write is the record a row 3 choice asks for.
function decide({ lookup, record, explicit }) {
  const pms = Array.isArray(lookup.cands) ? lookup.cands.slice() : [];
  const unsettled = unsettledReason(lookup, pms);
  const failure = unsettled === "lookup-failed" && pms.length === 0 ? reasonCode(lookup.reason) : null;
  const answer = (dest, row, extra) => Object.assign({ dest, row, pm: null, pms, reason: "", failure, write: null }, extra);
  if (failure) return answer("ask", 1, { reason: unsettled });

  const picked = explicit ? pickExplicit(pms, explicit) : null;
  if (picked && picked.refused) {
    let row = 5;
    if (unsettled) row = 1;
    else if (pms.length <= 1) row = 2;
    return answer("ask", row, { reason: picked.refused });
  }
  if (unsettled) return picked ? answer("pm", 1, { pm: picked.pm, reason: unsettled }) : answer("ask", 1, { reason: unsettled });
  if (pms.length === 0) return answer("none", 2, { reason: "no-owner" });
  if (pms.length === 1) return answer("pm", 2, { pm: pms[0] });

  const ids = idsOf(pms);
  if (picked) return answer("pm", 3, { pm: picked.pm, write: { pm_id: picked.pm.id, candidate_ids: ids } });
  if (record.state === "ok" && JSON.stringify([...record.value.candidate_ids].sort()) === JSON.stringify(ids)) {
    const pm = pms.find((c) => c.id === record.value.pm_id);
    if (pm) return answer("pm", 4, { pm });
  }
  return answer("ask", 5, { reason: record.state === "unreadable" ? "record-unreadable" : "several-assigned-pms" });
}

// A choice made for another purpose has its own file, named by o.record without `.json` (bin/lib/issue-review-pm.js).
const fileOf = (o) => (o && o.record ? `${o.record}.json` : RECORD_FILE);

// recordPath(sid, {record}) -> the record file of sid's session chain, or null for an invalid sid.
const recordPath = (sid, o) => sidecar().sidecarPath(firstSidOf(sid), fileOf(o));

const isRecord = (v) => Boolean(v) && typeof v === "object" && v.schema_version === SCHEMA_VERSION &&
  typeof v.pm_id === "string" && Array.isArray(v.candidate_ids) && v.candidate_ids.every((id) => typeof id === "string");

// readRecord(sid, {record}) -> {state: "ok", value} | {state: "missing"} | {state: "unreadable"}. Never throws.
function readRecord(sid, o) {
  try {
    const value = JSON.parse(fs.readFileSync(recordPath(sid, o), "utf8"));
    return isRecord(value) ? { state: "ok", value } : { state: "unreadable" };
  } catch (e) {
    return { state: e && e.code === "ENOENT" ? "missing" : "unreadable" };
  }
}

// writeRecord(sid, {pm_id, candidate_ids}, {record}) -> {ok, reason?}. No lock: it follows a user's answer, the later answer wins.
function writeRecord(sid, choice, o) {
  const ok = sidecar().writeSidecar(firstSidOf(sid), fileOf(o), {
    schema_version: SCHEMA_VERSION, pm_id: choice.pm_id, candidate_ids: [...choice.candidate_ids].sort(),
    at: new Date().toISOString(), writer_sid: sid,
  });
  return ok ? { ok: true } : { ok: false, reason: "record-write-failed" };
}

function lookupOf(sid, o) {
  try {
    return (o.lookup || W().pmCandidatesOf)(sid, { timeoutMs: o.timeoutMs });
  } catch {
    return { decided: false, cands: [], undecided: [], reason: "owner-error" };
  }
}

// resolve(sid, {explicit, timeoutMs, mayWrite, once, lookup}) -> decide()'s answer plus `recorded`. One owner
// lookup. Writes only with mayWrite and without once; a failed write asks instead of answering unrecorded.
function resolve(sid, opts) {
  const o = opts || {};
  const r = decide({ lookup: lookupOf(sid, o), record: readRecord(sid), explicit: o.explicit || null });
  if (!r.write || o.mayWrite !== true || o.once === true) return Object.assign(r, { recorded: false });
  if (writeRecord(sid, r.write).ok) return Object.assign(r, { recorded: true });
  return Object.assign(r, { dest: "ask", pm: null, reason: "record-write-failed", write: null, recorded: false });
}

// resolveAuditRun(sid, runId, {timeoutMs, lookup}) -> where an armed plan audit goes now, in resolve()'s shape.
// The table is applied again; a run marked pick=once keeps the PM the user named for it. Never writes.
function resolveAuditRun(sid, runId, opts) {
  const o = opts || {};
  const state = require(path.join(HOOKS, "lib", "supervisor-state-writer")).readState(sid);
  const findings = (state && state.audit && state.audit.findings) || [];
  const dest = W().destOfRun(findings, runId);
  if (!dest) {
    return { dest: "ask", row: null, pm: null, pms: [], reason: "run-destination-missing", failure: null, write: null, recorded: false };
  }
  const once = W().isOnceRun(findings, runId);
  const r = Object.assign(
    decide({ lookup: lookupOf(sid, o), record: readRecord(sid), explicit: once ? { pmSession: dest } : null }),
    { write: null, recorded: false },
  );
  const left = once ? r.reason === "audit-route-not-a-candidate"
    : r.dest === "none" || (r.dest === "pm" && r.pm.session_id !== dest);
  return left ? Object.assign(r, { dest: "ask", pm: null, reason: "run-destination-changed" }) : r;
}

module.exports = { decide, resolve, resolveAuditRun, recordPath, readRecord, writeRecord };
