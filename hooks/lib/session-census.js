"use strict";
// The session census of this host (#3228): the one implementation of the QCD fixer-session max
// qcdMaxFixerSessions = max(0, floor(max - workflow - PM_WEIGHT * pm - reserved - unstated)), counted over the live
// Claude Code sessions (hooks/lib/claude-sessions.js) by their workflow state. reserved: the host-wide reservations
// (hooks/lib/session-reservations.js) no live session stands for yet; unstated: the live sessions with no state file
// that no reservation stands for (#3380). One deadline covers the dir scan, the pid probes and the state reads; passing
// it, a missing sessions dir or an invalid reservations file gives {unknown: true, max}. Never throws and never writes;
// reads the global .env for the max, never loads it into process.env.

const { readSessionsEntries, isPidAlive, UNAVAILABLE, DEADLINE_EXCEEDED } = require("./claude-sessions");
const { readRawState, readState } = require("../workflow-state/state-io");
const { isPreviousCycleClosed } = require("../workflow-state/cycle-state");
const { readWorkflowAbort } = require("../workflow-state/workflow-abort");
const { isActivePm } = require("../pm-session/schema");
const R = require("./session-reservations");
const { PM_WEIGHT } = require("./session-reservations/record");
const { settle } = require("./session-reservations/settle");
const { standsAsWorkflow } = require("./session-reservations/running");
const { readDefaultEnvFile, readDefaultEnvReport } = require("./load-env");

const CENSUS_BUDGET_MS = 500;
const DEFAULT_MAX_SESSIONS = 7;
const MAX_KEY = "MAX_SESSIONS_PER_HOST";

// positiveInt(text) -> the number, or null.
function positiveInt(text) {
  const n = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const maxTextOf = (map) => String(map[MAX_KEY] || "").trim();

// maxSessions() -> MAX_SESSIONS_PER_HOST of the global .env when it is a positive integer, else DEFAULT_MAX_SESSIONS.
// Not process.env nor the project-local overlay: the limit is one per host, so no project may change it.
function maxSessions() {
  let text = "";
  try { text = maxTextOf(readDefaultEnvFile()); } catch { /* unreadable: default */ }
  return positiveInt(text) || DEFAULT_MAX_SESSIONS;
}

// maxSessionsStrict() -> {ok: true, max} | {ok: false, reason: "unreadable" | "invalid", key}: a launch refuses a value
// that maxSessions would replace with the default. An empty value counts as unset.
function maxSessionsStrict() {
  const r = readDefaultEnvReport();
  if (r.unreadable) return { ok: false, reason: "unreadable", key: MAX_KEY };
  if (r.errors.some((e) => e.key === MAX_KEY)) return { ok: false, reason: "invalid", key: MAX_KEY };
  const text = maxTextOf(r.map);
  const max = text === "" ? DEFAULT_MAX_SESSIONS : positiveInt(text);
  return max ? { ok: true, max } : { ok: false, reason: "invalid", key: MAX_KEY };
}

// kindOf(sessionId) -> {kind: "pm" | "workflow" | "waiting" | "pending" | "closed" | null, raw, wait?, corrupt?}. A live
// session still occupies the host while paused or WORKFLOW_OFF, and an unreadable state errs toward less capacity
// ("workflow", marked corrupt); kind null: no state file.
function kindOf(sessionId) {
  let raw = null;
  try {
    raw = readRawState(sessionId);
    if (!raw) return { kind: null, raw };
    if (isActivePm(raw)) return { kind: "pm", raw };
    const state = readState(sessionId);
    if (!state) return { kind: "workflow", raw, corrupt: true };
    const init = state.steps && state.steps.workflow_init;
    if (!init || init.status !== "complete") return { kind: "pending", raw };
    if (isPreviousCycleClosed(state) || readWorkflowAbort(state)) return { kind: "closed", raw };
    if (state.session_wait) return { kind: "waiting", raw, wait: state.session_wait };
    return { kind: "workflow", raw };
  } catch {
    return { kind: "workflow", raw, corrupt: true };
  }
}

// takeCensusDetail({now, budgetMs, atMs, strictList}) -> takeCensus's result plus live (sid -> kindOf), waitingSessions
// [{sid, raw, wait}], workflowSessions [{sid, raw, kind, readable}] (the waiting ones included) and consumedIds (the
// claimed reservations no live session stands for). atMs is the reservation clock (default Date.now()), apart from the
// now() deadline clock. strictList: an empty sessions dir is zero sessions, and one entry that cannot be read makes the
// result unknown.
function takeCensusDetail(opts) {
  const o = opts || {};
  const now = typeof o.now === "function" ? o.now : Date.now;
  const max = maxSessions();
  const unknown = { unknown: true, max };
  try {
    const budget = Number.isFinite(o.budgetMs) ? Math.max(0, o.budgetMs) : CENSUS_BUDGET_MS;
    const deadline = now() + budget;
    // Before the sessions dir: a launch that ends between the two reads is then counted twice, never missed.
    const file = R.readAll();
    if (!file.ok) return unknown;
    const entries = readSessionsEntries(["sessionId", "pid"], { deadline, now, strict: !!o.strictList, emptyOk: !!o.strictList });
    if (entries === UNAVAILABLE || entries === DEADLINE_EXCEEDED || !Array.isArray(entries)) return unknown;
    const live = new Map();
    for (const e of entries) {
      if (now() >= deadline) return unknown;
      if (!isPidAlive(e.pid)) continue;
      live.set(e.sessionId, kindOf(e.sessionId));
    }
    const { reserved, linked, consumedIds } = settle(file.records, { live, nowMs: Number.isFinite(o.atMs) ? o.atMs : Date.now() });
    if (now() >= deadline) return unknown;
    const counts = { workflow: 0, pm: 0, waiting: 0 };
    let unstated = 0;
    const waitingSessions = [];
    const workflowSessions = [];
    for (const [sid, k] of live) {
      if (standsAsWorkflow(k.kind)) workflowSessions.push({ sid, raw: k.raw, kind: k.kind, readable: !k.corrupt });
      if (k.kind in counts) counts[k.kind] += 1;
      if (k.kind === null && !linked.has(sid)) unstated += 1;
      if (k.kind === "waiting") waitingSessions.push({ sid, raw: k.raw, wait: k.wait });
    }
    const qcdMaxFixerSessions = Math.max(0, Math.floor(max - counts.workflow - PM_WEIGHT * counts.pm - reserved - unstated));
    return {
      qcdMaxFixerSessions, max, workflow: counts.workflow, pm: counts.pm, reserved, waiting: counts.waiting, unstated,
      consumedIds, waitingSessions, workflowSessions, live,
    };
  } catch {
    return unknown;
  }
}

// takeCensus({now, budgetMs, atMs}) -> {qcdMaxFixerSessions, max, workflow, pm, reserved, waiting, unstated} |
// {unknown: true, max}.
function takeCensus(opts) {
  return summaryOf(takeCensusDetail(opts));
}

// summaryOf(detail) -> takeCensus's shape of a takeCensusDetail result.
function summaryOf(c) {
  if (c.unknown) return c;
  return { qcdMaxFixerSessions: c.qcdMaxFixerSessions, max: c.max, workflow: c.workflow, pm: c.pm, reserved: c.reserved, waiting: c.waiting, unstated: c.unstated };
}

module.exports = { takeCensus, takeCensusDetail, summaryOf, maxSessionsStrict, CENSUS_BUDGET_MS, DEADLINE_EXCEEDED };
