"use strict";
// Writes about surveys and their results (#2708): begin and close a survey, take one result, and put
// an end to what nobody finished within four hours. Each function runs inside one transaction.

const { settleRound } = require("../deep-order");
const { SCHEMA_VERSION, issueNumber, writeMoves } = require("./files");
const { done, refuse } = require("./transaction");
const { onCandidate, onValid } = require("./arrival");
const { release } = require("./decisions");

const LIFETIME_MS = 4 * 60 * 60 * 1000;

const openSurvey = (tx, id) => (Object.hasOwn(tx.state.surveys, id) ? tx.state.surveys[id] : null);

function surveyRefusal(tx, id, n) {
  const survey = openSurvey(tx, id);
  if (!survey || (n !== undefined && !survey.issues[n])) return "survey-closed";
  return survey.session === tx.session ? null : "other-session";
}

// Selected in an earlier round: that round's result does not count for the present one.
function finishInRound(tx, survey, n) {
  const { round } = tx.state;
  if (round && survey.round_id === round.id) tx.state.round = settleRound(round, n);
}

function countMissed(tx, n, reason) {
  tx.touch(n);
  const row = tx.row(n);
  row.missed = { count: row.missed.count + 1, reason };
}

function recordDeep(tx, n, { survey_id, started_at }) {
  tx.touch(n);
  const row = tx.row(n);
  row.previous_deep_at = row.last_deep ? row.last_deep.at : null;
  row.last_deep = { at: started_at, survey_id };
  row.previous_missed = row.missed;
  row.missed = { count: 0, reason: "" };
}

const asPending = (tx, n, candidate) => ({
  ...candidate, schema_version: SCHEMA_VERSION, number: n, state: "pending", created_at: tx.now,
  owner: null, declined_at: null, execution: null, last_failure: { reason: "", count: 0 }, approved_parent: null,
});

function ingestOne(tx, number, revision, result, meta) {
  const n = issueNumber(number);
  const semantic = meta.source === "semantic";
  if (semantic) {
    const reason = surveyRefusal(tx, meta.survey_id, n);
    if (reason) return refuse(reason);
  }
  if ((revision ?? null) !== tx.revision(n)) return refuse("revision-changed");
  const stored = tx.candidate(n);
  if (stored && (stored.state === "executing" || stored.state === "partial")) return refuse("in-execution");
  const survey = semantic ? openSurvey(tx, meta.survey_id) : null;

  let action = "kept";
  if (result.missed) {
    countMissed(tx, n, result.missed);
  } else {
    action = result.candidate
      ? onCandidate(stored, result.candidate)
      : onValid(stored, { currentMain: meta.current_main, fingerprint: survey?.issues[n].fingerprint });
    if (action === "created" || action === "replaced") tx.put(n, asPending(tx, n, result.candidate));
    if (action === "deleted") tx.drop(n);
    if (semantic) recordDeep(tx, n, meta);
  }
  if (semantic) finishInRound(tx, survey, n);
  return done(action, tx.revision(n));
}

// `round` is what selectDeep returned; the stored copy of the same round may have moved on since.
function beginSurvey(tx, { id, ...record }, { round, movesText } = {}) {
  tx.state.surveys[id] = record;
  if (round !== undefined && (round === null || round.id !== tx.state.round?.id)) {
    tx.state.round = round && { ...round, started_at: round.started_at || record.started_at };
  }
  const movesFile = movesText === undefined ? null : writeMoves(tx.paths, id, movesText);
  return done("created", null, { moves_file: movesFile });
}

function closeSurvey(tx, id) {
  const reason = surveyRefusal(tx, id);
  if (reason) return refuse(reason);
  delete tx.state.surveys[id];
  return done("deleted", null);
}

const expired = (tx, since) => tx.nowMs - Date.parse(since) > LIFETIME_MS;

function expireCandidate(tx, n) {
  const candidate = tx.candidate(n);
  if (!candidate || !expired(tx, candidate.owner?.since)) return false;
  if (candidate.state === "approved") tx.put(n, { ...candidate, state: "pending", owner: null, approved_parent: null });
  else if (candidate.state === "executing") {
    release(tx, n, candidate, { to: candidate.execution?.write_started_at ? "partial" : "pending", reason: "run-expired" });
  } else return false;
  return true;
}

function expire(tx) {
  const surveys = Object.entries(tx.state.surveys).filter(([, survey]) => expired(tx, survey.started_at));
  for (const [id, survey] of surveys) {
    for (const [key, { revision }] of Object.entries(survey.issues)) {
      const n = Number(key);
      if ((revision ?? null) !== tx.revision(n)) continue;
      countMissed(tx, n, "survey-expired");
      finishInRound(tx, survey, n);
    }
    delete tx.state.surveys[id];
  }
  const candidates = tx.candidateNumbers().filter((n) => expireCandidate(tx, n));
  return done(surveys.length + candidates.length > 0 ? "replaced" : "kept", null);
}

module.exports = { ingestOne, beginSurvey, closeSurvey, expire };
