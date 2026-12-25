"use strict";
// hooks/workflow-state/reentry/round-record.js — the review round record as the reentry exits read it (#3267).
// The record decides whether a step's last review left concerns (residualOf); the ledger never overrides it.

const path = require("path");
const { STEP_OF_FORMAT } = require("./format-step");
const { roundWindow, reentriesOf } = require("./window");

const LOOP = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop");
const BASELINE = path.join(__dirname, "..", "..", "..", "bin", "lib", "review-baseline");
const RESIDUAL_EXITS = Object.freeze([1, 2, 6]);
const EXTRA_DELTA_RESIDUAL_EXITS = Object.freeze([2, 6]);

// recordFormatsOf(step) -> the round-record formats of step (security-code for review_security).
const recordFormatsOf = (step) => Object.keys(STEP_OF_FORMAT).filter((f) => STEP_OF_FORMAT[f] === step);

// windowFor(view, events, step) -> {openSeq, openAt, reentry}: the round range and the step's current reentry.
function windowFor(view, events, step) {
  return Object.assign(roundWindow(events, view && view.created_at), { reentry: reentriesOf(events, step).length });
}

// lastRowIn(rows, window) -> the last distinct row at or after openAt, or null. Not filtered by reentry:
// a reset moves the step to reentry N+1 while the window's last review still carries N.
function lastRowIn(rows, window) {
  const { roundsInWindow } = require(path.join(LOOP, "review-rounds.js"));
  const w = window || {};
  const inWin = roundsInWindow(Array.isArray(rows) ? rows : [], w.openAt || null);
  return inWin.length ? inWin[inWin.length - 1] : null;
}

// residualOf(rows, window) -> true when the window's last row left concerns: exit 1 / 2 / 6, or, on an
// old row without an exit, a non-approved verdict of its format.
function residualOf(rows, window) {
  const { isNonApproved } = require(path.join(LOOP, "review-rounds.js"));
  const last = lastRowIn(rows, window);
  if (!last) return false;
  if (Number.isInteger(last.exit)) return RESIDUAL_EXITS.includes(last.exit);
  return isNonApproved(last.verdict, last.format);
}

// lastScopeOf(rows, window) -> the review scope of the window's last row ("full" for a row without one), or null.
function lastScopeOf(rows, window) {
  const { SCOPES } = require(path.join(LOOP, "review-rounds.js"));
  const last = lastRowIn(rows, window);
  if (!last) return null;
  return SCOPES.includes(last.scope) ? last.scope : "full";
}

// extraDeltaResidualOf(rows, window, events, step) -> true when the window's last row is an extra-delta round
// that left concerns (exit 2 / 6) and no review_residual_accept of step was recorded after it (#2929).
function extraDeltaResidualOf(rows, window, events, step) {
  const last = lastRowIn(rows, window);
  if (!last || lastScopeOf(rows, window) !== "extra-delta" || !EXTRA_DELTA_RESIDUAL_EXITS.includes(last.exit)) return false;
  return !(events || []).some((e) => e && e.kind === "review_residual_accept" && e.step === step &&
    typeof e.at === "string" && typeof last.at === "string" && e.at >= last.at);
}

// droppedDebtOf(sid, step, {view, events, rows}) -> {unreadable, pending, acceptable}: the record formats of
// step whose Dropped record (paths a round could not send) is in that state. acceptable is the part of
// pending no rerun can send: the input itself is over the limit, or the round budget is spent.
function droppedDebtOf(sid, step, { view, events, rows }) {
  const { readDropped } = require(path.join(BASELINE, "records.js"));
  const { roundBudgetLeft } = require(path.join(BASELINE, "scope.js"));
  const out = { unreadable: [], pending: [], acceptable: [] };
  if (!sid) return out;
  const win = windowFor(view, events || [], step);
  for (const format of recordFormatsOf(step)) {
    let d;
    try {
      d = readDropped(sid, format);
    } catch {
      d = { state: "unreadable" };
    }
    if (d.state === "unreadable") out.unreadable.push(format);
    if (d.state !== "pending") continue;
    out.pending.push(format);
    const own = (rows || {})[format];
    if (own === null) continue;
    if (d.record.over_limit === true || !roundBudgetLeft({ rows: own || [], reentry: win.reentry, openAt: win.openAt })) {
      out.acceptable.push(format);
    }
  }
  return out;
}

// rowsFor(sid, step) -> {<record format>: rows[] | null}: null when that record cannot be read
// (anything but a missing file), which the judgment treats as undeterminable.
function rowsFor(sid, step) {
  const store = require(path.join(LOOP, "review-rounds-store.js"));
  const out = {};
  for (const format of recordFormatsOf(step)) {
    try {
      out[format] = store.readRows(sid, format, { strict: true }).parsed;
    } catch {
      out[format] = null;
    }
  }
  return out;
}

// unreadableRecordsOf(sid, step) -> the record formats that cannot be read or hold an unparseable row.
function unreadableRecordsOf(sid, step) {
  const store = require(path.join(LOOP, "review-rounds-store.js"));
  return recordFormatsOf(step).filter((format) => {
    try {
      return store.readRows(sid, format, { strict: true }).unreadable > 0;
    } catch {
      return true;
    }
  });
}

module.exports = {
  RESIDUAL_EXITS, recordFormatsOf, windowFor, lastRowIn, residualOf, rowsFor, lastScopeOf, extraDeltaResidualOf, droppedDebtOf,
  unreadableRecordsOf,
};
