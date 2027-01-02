"use strict";
// hooks/lib/session-handover/signal.js — whether a session should be handed over now (#3334). next-step, the gate, the
// Stop hooks and bin/session-handover all ask signalOf, so none of them can judge a boundary differently.
// The cheap records are read first; git runs only when they leave a candidate.

const { VALID_STEPS, TERMINAL_STEPS, isSettledStatus, readRawState, readState } = require("../../workflow-state/state-io");
const local = require("./local-record");
const { openTickets, inTime, pendingTicketOf, pendingAsDownstream } = require("./pending");

const DEFAULT_THRESHOLD = 10;
const OFFER_MS = 15 * 60 * 1000;
const NONE_LEFT = "none-left";
const NO_SIGNAL = Object.freeze({ signal: null, both: false, offeredAt: null, nextStep: null, sessionType: null });

// parseThreshold(raw) -> {value, warning}: 0 turns the compaction signal off; anything but digits is the default.
function parseThreshold(raw) {
  if (raw === undefined || raw === null || raw === "") return { value: DEFAULT_THRESHOLD, warning: null };
  if (/^\d+$/.test(String(raw)) && Number.isSafeInteger(Number(raw))) return { value: Number(raw), warning: null };
  return { value: DEFAULT_THRESHOLD, warning: `SESSION_HANDOVER_COMPACTIONS is not a whole number of 0 or more; ${DEFAULT_THRESHOLD} is used` };
}

const configured = () => parseThreshold(require("../load-env").readDefaultEnvReport().map.SESSION_HANDOVER_COMPACTIONS);
const configuredThreshold = () => configured().value;
// thresholdWarning() -> what is wrong with the configured value, or null.
const thresholdWarning = () => configured().warning;

// The checkout of the session, never the cwd of the caller; undefined lets the evidence readers take their default.
const repoDirOf = (sid) => require("../../workflow-state/resolve-worktree-path").resolveSessionWorktreePath(sid) || undefined;

// currentStepOf(sid, state?) -> the step in progress, "final_report" or "none-left" after the last one, or null when it
// cannot be told. Decisions 10 and 16 compare the two sessions of a handover by this same answer.
function currentStepOf(sid, given) {
  const state = given || readState(sid);
  if (!state) return null;
  const { resolveReconciledCurrentStep } = require("../../workflow-state/reconciled-current-step");
  const r = resolveReconciledCurrentStep(state, sid, { repoDir: repoDirOf(sid) });
  if (!r.ok) return null;
  if (r.step !== null) return r.step;
  return isSettledStatus((state.steps.final_report || {}).status) ? NONE_LEFT : "final_report";
}

function isSettled(sid, state, step) {
  const repoDir = repoDirOf(sid);
  const profile = require("../../workflow-state/session-profile").resolveSessionProfile(state, sid, { repoDir });
  const { steps } = require("../../workflow-state/effective-state").reconcileEffectiveState(state, sid, { repoDir, profile, deliveryBoundary: "navigate" });
  return isSettledStatus((steps[step] || {}).status);
}

const compactionsDue = (rec, threshold) => threshold > 0 && local.count(rec.compactions) >= Math.max(threshold, local.count(rec.hold_until));

// boundaryReached(sid, state, rec, current): the step that was open when the count was reached is settled and left.
// Notes that step when it is missing, and takes the current one instead after a move back to an earlier step.
function boundaryReached(sid, state, rec, current) {
  const arm = () => { local.update(sid, (cur) => (cur.armed_step === rec.armed_step ? { armed_step: current } : null)); return current === NONE_LEFT; };
  const armed = rec.armed_step;
  if (armed === NONE_LEFT) return true;
  if (!VALID_STEPS.includes(armed)) return arm();
  if (armed === current) return false;
  if (current === NONE_LEFT || TERMINAL_STEPS.includes(current) || VALID_STEPS.indexOf(current) > VALID_STEPS.indexOf(armed)) return true;
  return isSettled(sid, state, armed) || arm();
}

// reviewJustCompleted(raw): review_tests was completed by this very session in this cycle, write_code has not begun,
// and no session of the chain was ever offered this signal.
function reviewJustCompleted(raw) {
  const events = Array.isArray(raw.events) ? raw.events : [];
  if (events.some((e) => e.kind === "session_handover" && e.signal === "review_tests")) return false;
  const copied = raw.upstream_session_id ? Number(raw.upstream_copy_seq) || 0 : 0;
  const cycle = events.slice(events.map((e) => e.kind).lastIndexOf("cycle_boundary") + 1);
  const statuses = (step) => cycle.filter((e) => e.kind === "step_status" && e.step === step);
  if (statuses("write_code").some((e) => e.status !== "pending")) return false;
  const last = statuses("review_tests").pop();
  return Boolean(last) && last.status === "complete" && last.seq > copied;
}

// startedByLaunch(sid) -> whether a launch started the session and the user does not have it open by hand; false when
// that cannot be told.
function startedByLaunch(sid) {
  if (!require("../session-reservations/stage").launchOfSession(sid)) return false;
  const list = require("./stop-check").sessions();
  return Array.isArray(list) && !list.some((e) => e.sessionId === sid && e.kind === "interactive");
}

// candidateOf(sid, raw, o) -> {signal, both, nextStep, sessionType} | null, without looking at the time of the offer.
function candidateOf(sid, raw, o) {
  const rec = local.read(sid);
  const due = compactionsDue(rec, o.threshold === undefined ? configuredThreshold() : o.threshold);
  if (require("../../pm-session/schema").isActivePm(raw)) {
    return due && startedByLaunch(sid) ? { signal: "compactions", both: false, nextStep: null, sessionType: "pm" } : null;
  }
  const maybeReviewed = reviewJustCompleted(raw);
  if (!due && !maybeReviewed) return null;
  if (!startedByLaunch(sid)) return null;
  const state = readState(sid);
  const current = state && currentStepOf(sid, state);
  if (!current) return null;
  const reviewed = maybeReviewed && current === "write_code";
  const reached = due && boundaryReached(sid, state, rec, current);
  if (!reviewed && !reached) return null;
  return { signal: reviewed ? "review_tests" : "compactions", both: reviewed && reached, nextStep: current, sessionType: "workflow" };
}

// signalOf(sid, {nowMs, threshold?}) -> {signal: "review_tests" | "compactions" | null, both, offeredAt, nextStep,
// sessionType}. Synchronous and never throws. Writes offered_at at the first sight of a signal, and gives the handover
// up when no ticket was issued in the 15 minutes after it.
function signalOf(sid, o = {}) {
  try {
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const raw = readRawState(sid);
    const found = raw ? candidateOf(sid, raw, o) : null;
    if (!found) return NO_SIGNAL;
    const mine = openTickets({ nowMs }).filter((t) => t.upstream.sid === sid);
    const pending = mine.some((t) => t.status === "issued" && inTime(t, nowMs));
    // A handover that failed a moment ago: settle has yet to write it into handover.json.
    if (!pending && mine.some((t) => !t.post.upstream_told)) return NO_SIGNAL;
    const offeredMs = Date.parse(local.read(sid).offered_at);
    if (Number.isNaN(offeredMs)) {
      const offeredAt = new Date(nowMs).toISOString();
      local.update(sid, () => ({ offered_at: offeredAt }));
      return Object.assign(found, { offeredAt });
    }
    if (!pending && nowMs - offeredMs > OFFER_MS) {
      local.giveUp(sid, { signal: found.signal, outcome: "skipped" });
      return NO_SIGNAL;
    }
    return Object.assign(found, { offeredAt: new Date(offeredMs).toISOString() });
  } catch {
    return NO_SIGNAL;
  }
}

// noteCompaction(sid) — one compaction of the session itself: counts it, and notes the step in progress once the count
// reaches the threshold. A step that cannot be told is noted by the next signalOf.
function noteCompaction(sid) {
  const rec = local.countCompaction(sid);
  if (!rec || rec.armed_step || !compactionsDue(rec, configuredThreshold())) return;
  const raw = readRawState(sid);
  if (!raw || require("../../pm-session/schema").isActivePm(raw)) return;
  const current = currentStepOf(sid);
  if (current) local.update(sid, (cur) => (cur.armed_step ? null : { armed_step: current }));
}

// isHandingOver(sid, {nowMs}) -> whether the other Stop hooks stay quiet: a signal holds or its ticket is pending, or
// the session is a session-downstream that is not established yet.
function isHandingOver(sid, o = {}) {
  const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
  return Boolean(pendingTicketOf(sid, nowMs) || pendingAsDownstream(sid, nowMs) || signalOf(sid, o).signal);
}

module.exports = { NONE_LEFT, parseThreshold, thresholdWarning,currentStepOf, signalOf, noteCompaction, isHandingOver };
