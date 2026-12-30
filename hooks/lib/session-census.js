"use strict";
// The session census of this host (#3228): the one implementation of the QCD fixer-session max
// qcdMaxFixerSessions = max(0, floor(max - workflow - PM_WEIGHT * pm - reserved)), counted over the live Claude Code
// sessions (hooks/lib/claude-sessions.js) by their workflow state, less the host-wide reservations
// (hooks/lib/session-reservations.js) no live session stands for yet. One deadline covers the dir scan, the pid
// probes and the state reads; passing it, a missing sessions dir or an invalid reservations file gives
// {unknown: true, max}. Never throws; reads the global .env for the max, never loads it into process.env.

const { readSessionsEntries, isPidAlive, UNAVAILABLE, DEADLINE_EXCEEDED } = require("./claude-sessions");
const { readRawState, readState } = require("../workflow-state/state-io");
const { isPreviousCycleClosed } = require("../workflow-state/cycle-state");
const { readWorkflowAbort } = require("../workflow-state/workflow-abort");
const { isActivePm } = require("../pm-session/schema");
const R = require("./session-reservations");
const { readDefaultEnvFile } = require("./load-env");

const CENSUS_BUDGET_MS = 500;
const DEFAULT_MAX_SESSIONS = 7;
const PM_WEIGHT = 0.25;

// maxSessions() -> MAX_SESSIONS_PER_HOST of the global .env when it is a positive integer, else DEFAULT_MAX_SESSIONS.
// Not process.env nor the project-local overlay: the limit is one per host, so no project may change it.
function maxSessions() {
  let raw = "";
  try { raw = String(readDefaultEnvFile().MAX_SESSIONS_PER_HOST || "").trim(); } catch { /* unreadable: default */ }
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MAX_SESSIONS;
}

// kindOf(sessionId) -> {kind: "pm" | "workflow" | "waiting" | "pending" | "closed" | null, raw, wait?, readable?}. A live
// session still occupies the host while paused or WORKFLOW_OFF, and an unreadable state (readable: false) errs toward
// less capacity ("workflow").
function kindOf(sessionId) {
  let raw = null;
  try {
    raw = readRawState(sessionId);
    if (!raw) return { kind: null, raw };
    if (isActivePm(raw)) return { kind: "pm", raw };
    const state = readState(sessionId);
    if (!state) return { kind: "workflow", raw, readable: false };
    const init = state.steps && state.steps.workflow_init;
    if (!init || init.status !== "complete") return { kind: "pending", raw };
    if (isPreviousCycleClosed(state) || readWorkflowAbort(state)) return { kind: "closed", raw };
    if (state.session_wait) return { kind: "waiting", raw, wait: state.session_wait };
    return { kind: "workflow", raw };
  } catch {
    return { kind: "workflow", raw, readable: false };
  }
}

const ownsIssue =(raw, issue) => !!raw && !!raw.pm_owner_records && typeof raw.pm_owner_records === "object"
  && Object.keys(raw.pm_owner_records).some((k) => k.toLowerCase() === issue);

// A waiting session stands for its reservations like a workflow session; only the counts leave it out.
const standsAsWorkflow = (kind) => kind === "workflow" || kind === "waiting";

// standing(records, live, atMs) -> {reserved, consumedIds}: decision 2 over the unexpired records. live: sid -> kindOf.
function standing(records, live, atMs) {
  let reserved = 0;
  const consumedIds = [];
  for (const r of records) {
    if (!R.isLive(r, atMs)) continue;
    if (r.claimed_by) {
      const k = live.get(r.claimed_by);
      const kind = k && k.kind;
      if (kind === "pending") reserved += 1;
      else if (!standsAsWorkflow(kind) && kind !== "pm") consumedIds.push(r.id);
      continue;
    }
    const owned = [...live.values()].some((k) => standsAsWorkflow(k.kind) && ownsIssue(k.raw, r.issue));
    if (!owned) reserved += 1;
  }
  return { reserved, consumedIds };
}

// takeCensusDetail({now, budgetMs, atMs}) -> takeCensus's result plus consumedIds (the reserve-fixer prune list),
// waitingSessions [{sid, raw, wait}] and workflowSessions [{sid, raw, kind, readable}] (the waiting ones included).
// atMs is the reservation clock (default Date.now()), apart from the now() deadline clock.
function takeCensusDetail(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : Date.now;
  const max = maxSessions();
  const unknown = { unknown: true, max };
  try {
    const budget = Number.isFinite(o.budgetMs) ? Math.max(0, o.budgetMs) : CENSUS_BUDGET_MS;
    const deadline = now() + budget;
    const entries = readSessionsEntries(["sessionId", "pid"], { deadline, now });
    if (entries === UNAVAILABLE || entries === DEADLINE_EXCEEDED || !Array.isArray(entries)) return unknown;
    const live = new Map();
    for (const e of entries) {
      if (now() >= deadline) return unknown;
      if (!isPidAlive(e.pid)) continue;
      live.set(e.sessionId, kindOf(e.sessionId));
    }
    const counts = { workflow: 0, pm: 0, waiting: 0 };
    const waitingSessions = [];
    const workflowSessions = [];
    for (const [sid, k] of live) {
      if (standsAsWorkflow(k.kind)) workflowSessions.push({ sid, raw: k.raw, kind: k.kind, readable: k.readable !== false });
      if (k.kind in counts) counts[k.kind] += 1;
      if (k.kind === "waiting") waitingSessions.push({ sid, raw: k.raw, wait: k.wait });
    }
    const file = R.readAll();
    if (!file.ok || now() >= deadline) return unknown;
    const { reserved, consumedIds } = standing(file.records, live, Number.isFinite(o.atMs) ? o.atMs : Date.now());
    const qcdMaxFixerSessions = Math.max(0, Math.floor(max - counts.workflow - PM_WEIGHT * counts.pm - reserved));
    return {
      qcdMaxFixerSessions, max, workflow: counts.workflow, pm: counts.pm, reserved, waiting: counts.waiting,
      consumedIds, waitingSessions, workflowSessions,
    };
  } catch {
    return unknown;
  }
}

// takeCensus({now, budgetMs, atMs}) -> {qcdMaxFixerSessions, max, workflow, pm, reserved, waiting} | {unknown: true, max}.
function takeCensus(opts) {
  return summaryOf(takeCensusDetail(opts));
}

// summaryOf(detail) -> takeCensus's shape of a takeCensusDetail result.
function summaryOf(c) {
  if (c.unknown) return c;
  return { qcdMaxFixerSessions: c.qcdMaxFixerSessions, max: c.max, workflow: c.workflow, pm: c.pm, reserved: c.reserved, waiting: c.waiting };
}

module.exports = { takeCensus, takeCensusDetail, summaryOf, CENSUS_BUDGET_MS, DEADLINE_EXCEEDED };
