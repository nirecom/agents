"use strict";
// accept-carry.js — turns a judged classification into the accept records of run_tests.failure_accepts, and
// hands an earlier accept on to the same failure seen again (#3115). An accept waiting in state "recheck" is
// restored without a question only when every compared field still holds. Shared by `record` and the user's
// accept of block rows, so both leave the same record.

const path = require("path");
const disposition = require(path.join(__dirname, "disposition"));

const HOOKS = path.join(__dirname, "..", "..", "..", "..", "hooks");
const { currentAccepts, basisOf, failureAccept } = require(path.join(HOOKS, "workflow-run-tests", "accept-record"));
const { residualOf, residualAnnotations, lastSeqOf } = require(path.join(HOOKS, "workflow-run-tests", "apply-parts"));
const { factorLines } = require(path.join(HOOKS, "workflow-run-tests", "open-factors"));

const REMAINING_PREFIX = "BASELINE_REMAINING:";

// The part of a classification row an accept is bound to.
function observed(entry, row) {
  const exit = entry.failing_test_exits ? entry.failing_test_exits[row.path] : null;
  return {
    path: row.path, class: row.class, detail: row.detail || null, exit: Number.isInteger(exit) ? exit : null,
    new_lines: row.new_lines || [], base_observation: row.base_observation || null, scope: row.scope || null, digest: row.scope_digest || null,
  };
}

const comparable = (v) => JSON.stringify([v.class, v.detail || null, v.exit, v.scope || null, v.digest || null, v.new_lines]);

// An unreadable digest ("error") equals nothing, itself included.
function waitingAccept(entry, row, accepts) {
  const now = observed(entry, row);
  return accepts.find((a) => a.state === "recheck" && a.path === row.path && a.digest !== "error" && comparable(a) === comparable(now));
}

// unsettledRows(entry, rows) -> the rows no earlier accept covers.
function unsettledRows(entry, rows) {
  const accepts = currentAccepts(entry).list;
  return rows.filter((r) => waitingAccept(entry, r, accepts) === undefined);
}

// keptAccepts(entry, rows) -> the accepts without those whose failure turned out different, or null when none
// did. A row the judgment could not finish (disposition "rerun") was not compared, so its accept keeps waiting.
function keptAccepts(entry, rows) {
  const accepts = currentAccepts(entry).list;
  const changed = unsettledRows(entry, rows).filter((r) => disposition.dispositionOf(r) !== "rerun").map((r) => r.path);
  const kept = accepts.filter((a) => a.state !== "recheck" || !changed.includes(a.path));
  return kept.length === accepts.length ? null : kept;
}

// acceptRows(entry, rows, { reason, note }) -> the accepts once every row is settled, bound to the last part.
// reason: the user's, for the block rows.
function acceptRows(entry, rows, { reason, note }) {
  const accepts = currentAccepts(entry).list;
  const atPart = lastSeqOf(entry);
  const settled = rows.map((row) => {
    const waiting = waitingAccept(entry, row, accepts);
    if (waiting !== undefined) return { ...waiting, state: "valid", at_part: atPart };
    const kind = { proof: "proof", auto: "auto" }[disposition.dispositionOf(row)] || "block";
    return failureAccept({ ...observed(entry, row), kind, reason: kind === "block" ? reason || null : null, note: note || null, at_part: atPart });
  });
  const paths = rows.map((r) => r.path);
  return accepts.filter((a) => a.kind === "unrunnable" || !paths.includes(a.path)).concat(settled);
}

// settlement(entry, accepts) -> { open, basis, annotations, remaining } of the entry under these accepts:
// annotations is a { key: value } of what is left, remaining one `<factor>: <exit>` line each.
// A failing run_outcome becomes "pass", or write-code-resume would reopen write_code; "unrunnable" stays, and
// so does its count once the accept completes the step: the record says how many tests never ran.
function settlement(entry, accepts) {
  const left = residualOf(entry, accepts);
  const basis = basisOf(accepts);
  const unrunnable = entry.run_outcome === "unrunnable";
  return {
    open: left.open,
    basis,
    annotations: {
      ...residualAnnotations(left), failure_accepts: accepts,
      run_outcome: unrunnable ? "unrunnable" : "pass",
      ...(unrunnable && !left.open ? { unrunnable_count: entry.unrunnable_count } : {}),
      ...(left.open ? { last_run_failed: false } : { completion_basis: basis }),
    },
    remaining: factorLines(left.factors),
  };
}

module.exports = { REMAINING_PREFIX, unsettledRows, keptAccepts, acceptRows, settlement };
