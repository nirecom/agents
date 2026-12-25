"use strict";
// Writes about the user's answer and the run that follows it (#2708): present -> decide -> claim ->
// recordStep -> settle, and the ways a candidate goes away. Each function runs inside one transaction.

const { issueNumber } = require("./files");
const { done, refuse } = require("./transaction");

const WRITE_START = "write-start";
const SETTLE_TO = ["pending", "partial", "deleted"];

function present(tx, items) {
  const token = tx.newId();
  const candidates = Object.fromEntries(items.map(({ number, category, revision, fingerprint, parent = null }) =>
    [issueNumber(number), { category, revision, fingerprint, parent }]));
  tx.state.presentations[tx.session] = { token, at: tx.now, answered: [], candidates };
  return done("created", null, { token });
}

function decide(tx, { token, category, approve, decline }) {
  const screen = tx.state.presentations[tx.session];
  const out = { approved: [], declined: [], askAgain: [] };
  if (!screen || screen.token !== token) return refuse("token-mismatch", out);
  const asShown = (n) => {
    const shown = screen.candidates[n];
    return shown?.category === category && shown.revision === tx.revision(n) && tx.candidate(n)?.state === "pending";
  };
  const answer = (numbers, list, change) => {
    for (const n of numbers.map(issueNumber)) {
      if (!asShown(n)) out.askAgain.push(n);
      else {
        tx.put(n, { ...tx.candidate(n), ...change(screen.candidates[n]) });
        list.push(n);
      }
    }
  };
  answer(approve, out.approved, ({ parent }) => ({
    state: "approved", owner: { session: tx.session, since: tx.now }, declined_at: null, approved_parent: parent ?? null,
  }));
  answer(decline, out.declined, () => ({ state: "declined", owner: null, declined_at: tx.now, approved_parent: null }));
  if (!screen.answered.includes(category)) screen.answered.push(category);
  return done("replaced", null, out);
}

function claim(tx, number, revision, before) {
  const n = issueNumber(number);
  const candidate = tx.candidate(n);
  const owned = candidate && (candidate.state === "approved" || candidate.state === "executing");
  if (owned && candidate.owner?.session !== tx.session) return refuse("other-session");
  if (candidate?.state !== "approved") return refuse("not-approved");
  if (revision !== undefined && revision !== tx.revision(n)) return refuse("revision-changed");
  return done("replaced", tx.put(n, {
    ...candidate, state: "executing", owner: { session: tx.session, since: tx.now },
    execution: { write_started_at: null, last_step: "", before: before || { issue: candidate.fingerprint, parent: null } },
  }));
}

function recordStep(tx, number, revision, step) {
  const n = issueNumber(number);
  if (revision !== tx.revision(n)) return refuse("revision-changed");
  const candidate = tx.candidate(n);
  if (candidate?.state !== "executing") return refuse("not-approved");
  const execution = { ...candidate.execution, ...(step === WRITE_START ? { write_started_at: tx.now } : { last_step: step }) };
  return done("replaced", tx.put(n, { ...candidate, execution }));
}

// Ends a run without success. `partial` keeps the record of the run for the person who sorts it out.
function release(tx, n, candidate, { to, reason, step }) {
  const failure = { reason: reason || "", count: (candidate.last_failure?.count ?? 0) + 1 };
  const execution = to === "partial" ? { ...candidate.execution, last_step: step || candidate.execution.last_step } : null;
  const approvedParent = to === "partial" ? candidate.approved_parent ?? null : null;
  return tx.put(n, { ...candidate, state: to, owner: null, execution, last_failure: failure, approved_parent: approvedParent });
}

function settle(tx, number, revision, { to, reason, step }) {
  if (!SETTLE_TO.includes(to)) throw new Error(`candidate-store: settle to ${to}`);
  const n = issueNumber(number);
  if (revision !== tx.revision(n)) return refuse("revision-changed");
  const candidate = tx.candidate(n);
  const allowed = candidate?.state === "executing" || (candidate?.state === "approved" && to === "pending");
  if (!allowed) return refuse("not-approved");
  if (to === "deleted") return done("deleted", tx.drop(n));
  return done("replaced", release(tx, n, candidate, { to, reason, step }));
}

// Undoes the date and the reset count this very candidate brought; what a later survey left stays, so
// the misses counted since the reset are added to the ones before it.
function takeBackDeep(row, candidate) {
  if (candidate.source === "tier-1" || !row.last_deep || row.last_deep.survey_id !== candidate.survey_id) return false;
  row.last_deep = row.previous_deep_at ? { at: row.previous_deep_at, survey_id: null } : null;
  row.previous_deep_at = null;
  const { previous_missed: before, missed } = row;
  if (before) row.missed = { count: before.count + missed.count, reason: missed.reason || before.reason };
  delete row.previous_missed;
  return true;
}

function markStale(tx, number, revision, reason) {
  const n = issueNumber(number);
  if (revision !== tx.revision(n)) return refuse("revision-changed");
  const candidate = tx.candidate(n);
  if (!candidate) return refuse("not-approved");
  if (candidate.state === "executing" || candidate.state === "partial") return refuse("in-execution");
  const row = tx.row(n);
  if (takeBackDeep(row, candidate)) row.missed = { count: row.missed.count + 1, reason };
  return done("deleted", tx.drop(n));
}

function resolve(tx, number, { reverify = false } = {}) {
  const n = issueNumber(number);
  const candidate = tx.candidate(n);
  if (candidate?.state !== "partial") return refuse("not-partial");
  if (reverify) takeBackDeep(tx.row(n), candidate);
  return done("deleted", tx.drop(n));
}

module.exports = { present, decide, claim, recordStep, release, settle, markStale, resolve };
