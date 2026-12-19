"use strict";
// hooks/workflow-state/reentry/round-record.js — the review round record as the reentry exits read it (#3267).
// The record decides whether a step's last review left concerns (residualOf); the ledger never overrides it.

const path = require("path");
const { STEP_OF_FORMAT } = require("./format-step");
const { roundWindow, reentriesOf } = require("./window");

const LOOP = path.join(__dirname, "..", "..", "..", "bin", "lib", "codex-review-loop");
const RESIDUAL_EXITS = Object.freeze([1, 2, 6]);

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

module.exports = { RESIDUAL_EXITS, recordFormatsOf, windowFor, lastRowIn, residualOf, rowsFor };
