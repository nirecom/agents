"use strict";
// The waiting sessions a PM owns (#3228 S7), shared by the PM injection and bin/pm-state waits. A wait is the PM's when
// a pm_owner_records value names the PM's id; a PML2 also takes the waits no PM owns in a repo it is the PML2 of.

const path = require("path");
const { refDisplay, refKey, resolveRepo } = require("../issue-identity");
const { takeCensusDetail, summaryOf } = require("../session-census");

const WAIT_LINES_MAX = 5;
const LIST_CMD = "bin/pm-state waits";
const FORGE_CAP_MS = 1500;

// ownRefsOf(raw) -> [{ref:{repo, number}, pmId}] from the session's pm_owner_records keys (`owner/repo#N`).
function ownRefsOf(raw) {
  const recs = raw && raw.pm_owner_records && typeof raw.pm_owner_records === "object" ? raw.pm_owner_records : {};
  const out = [];
  for (const [key, v] of Object.entries(recs)) {
    const m = /^(.+)#(\d+)$/.exec(key);
    if (!m) continue;
    out.push({ ref: { repo: m[1], number: Number(m[2]) }, pmId: v && typeof v.pm_id === "string" ? v.pm_id : null });
  }
  return out;
}

// assignedIssuesOf({sid, raw}, homeRepo) -> [{repo, number}]: the issues a session works on, from its pm_owner_records
// and its intent's `## Issues`, each once; an intent ref without a repo is in homeRepo.
function assignedIssuesOf(session, homeRepo) {
  const { getClosesIssues } = require("../../workflow-state/session-facts");
  const refs = ownRefsOf(session.raw).map((o) => o.ref).concat(getClosesIssues(session.sid) || []);
  const byKey = new Map();
  for (const ref of refs) {
    const key = refKey(ref, homeRepo);
    if (!byKey.has(key)) byKey.set(key, { repo: resolveRepo(ref, homeRepo), number: ref.number });
  }
  return [...byKey.values()];
}

function defaultPml2Of(repo) {
  const scan = require("../../pm-session/scan");
  return require("../../pm-session/pml2").pml2Of(repo, scan.listActivePms(scan.listPmFilesReport().entries));
}

// mine(s, me, pml2Of) -> the own issue ref the PM holds the wait by, or null when the wait is not the PM's.
function mine(s, me, pml2Of) {
  const own = ownRefsOf(s.raw);
  const held = own.find((o) => me.id && o.pmId === me.id);
  if (held) return held.ref;
  if (me.level !== "pml2" || own.some((o) => o.pmId)) return null;
  const free = own.find((o) => { const w = pml2Of(o.ref.repo); return Boolean(w && me.id && w.id === me.id); });
  return free ? free.ref : null;
}

// census(holder, opts) -> the takeCensusDetail result, taken once per holder; holder.census gets its takeCensus shape.
function census(holder, opts) {
  if (holder && holder.detail) return holder.detail;
  const detail = takeCensusDetail(opts);
  if (holder) Object.assign(holder, { detail, census: summaryOf(detail) });
  return detail;
}

// waitsFor(me, {censusHolder, all, pml2Of}) -> {detail, sessions:[{sid, wait, own}]} | {detail, unknown:true}.
// me: {id, level}; all lists every wait on the host.
function waitsFor(me, opts) {
  const o = opts || {};
  const detail = census(o.censusHolder, o);
  if (detail.unknown) return { detail, unknown: true };
  const pml2Of = typeof o.pml2Of === "function" ? o.pml2Of : defaultPml2Of;
  const sessions = [];
  for (const s of detail.waitingSessions || []) {
    const own = o.all ? (ownRefsOf(s.raw)[0] || {}).ref || null : mine(s, me || {}, pml2Of);
    if (o.all || own) sessions.push({ sid: s.sid, wait: s.wait, own });
  }
  return { detail, sessions };
}

// statesOf(sessions, deadlineAt) -> Map<refKey, "OPEN"|"CLOSED"> from one forge read; empty on any failure.
function statesOf(sessions, deadlineAt) {
  const out = new Map();
  const refs = sessions.flatMap((s) => s.wait.refs);
  if (refs.length === 0) return out;
  try {
    const links = require(path.join(__dirname, "..", "..", "..", "bin", "lib", "forge-issue-links.js"));
    const r = links.fetchIssueStates(refs, { deadlineAt });
    if (!r.ok) return out;
    for (const [k, v] of Object.entries(r.results)) if (v && v.ok) out.set(k, v.state);
  } catch { /* fail-open: every ref shows (?) */ }
  return out;
}

// namesOf() -> Map<sid, session name> of the live sessions; empty when unreadable.
function namesOf() {
  try {
    const { readSessionsEntries } = require("../claude-sessions");
    const entries = readSessionsEntries(["sessionId", "name"], { deadline: Date.now() + 300 });
    return new Map(Array.isArray(entries) ? entries.map((e) => [e.sessionId, e.name]) : []);
  } catch {
    return new Map();
  }
}

const stateKey = (ref) => `${String(ref.repo).toLowerCase()}#${ref.number}`;

// describe(sessions, {home, deadlineAt, local}) -> each session with name, own and refs [{ref, text, state}] for
// display; local: true skips the forge read, so every ref shows (?) (#3380).
function describe(sessions, opts) {
  const o = opts || {};
  const states = o.local === true ? new Map() : statesOf(sessions, Number.isFinite(o.deadlineAt) ? o.deadlineAt : Date.now() + FORGE_CAP_MS);
  const names = namesOf();
  return sessions.map((s) => ({
    sid: s.sid, name: names.get(s.sid) || null, own: s.own, by: s.wait.by,
    refs: s.wait.refs.map((ref) => {
      const state = states.get(stateKey(ref)) || null;
      const mark = state === "CLOSED" ? " (closed)" : state ? "" : " (?)";
      return { ref, state, text: `${refDisplay(ref, o.home)}${mark}` };
    }),
  }));
}

// waitLinesOf(role, {censusHolder, deadline, reserveMs, pml2Of, local}) -> {summary, lines}: the injection's summary line
// (null when no wait) and its detail lines. Never throws (fail-open: an unknown summary).
function waitLinesOf(role, opts) {
  const o = opts || {};
  const unknown = { summary: `Waiting sessions: unknown; list: ${LIST_CMD}`, lines: [] };
  try {
    const w = waitsFor({ id: role.id, level: role.level }, o);
    if (w.unknown) return unknown;
    if (w.sessions.length === 0) return { summary: null, lines: [] };
    const room = o.deadline ? Math.floor(o.deadline.sliceMs(FORGE_CAP_MS, o.reserveMs || 0)) : FORGE_CAP_MS;
    const shown = describe(w.sessions, { home: role.home, deadlineAt: Date.now() + Math.max(0, room), local: o.local });
    const lines = shown.slice(0, WAIT_LINES_MAX).map((s) => `Waiting: ${s.name || s.sid.slice(0, 8)}${s.own ? ` (${refDisplay(s.own, role.home)})` : ""} on ${s.refs.map((r) => r.text).join(", ")}`);
    if (shown.length > WAIT_LINES_MAX) lines.push(`… +${shown.length - WAIT_LINES_MAX} more: ${LIST_CMD}`);
    return { summary: `Waiting sessions: ${shown.length}; list: ${LIST_CMD}`, lines };
  } catch {
    return unknown;
  }
}

module.exports = { ownRefsOf, assignedIssuesOf, waitsFor, describe, waitLinesOf, WAIT_LINES_MAX };
