"use strict";
// ingest (#2708): checks what the subagents found, stores what holds, and closes the survey.

const fs = require("node:fs");
const { renderSurveyReport } = require("../approval-view");
const { checkCheckout } = require("../checkout-state");
const { fetchIssues, fingerprintIssue } = require("../issue-snapshot");
const { loadHistory } = require("../moved-paths");
const { verifyResult } = require("../verify-evidence");
const { done } = require("./actions");
const { presentCandidates } = require("./approval");
const { Failure, UsageError, print, must, openStore } = require("./context");
const { readResults, isWellFormed, copiesUserBlock } = require("./results");
const { leftResultFiles } = require("./survey");

function candidateOf(result, issue, { surveyId, evidence, mergeInto, confidence }) {
  const isScopeReduce = result.category === "5";
  return {
    title: issue.title, source: "semantic", category: result.category, operation: result.operation,
    confidence, verification_level: "deep", survey_id: surveyId,
    reason: result.reason || "", comment: "", evidence,
    merge_into: mergeInto && { number: mergeInto.number, overlap: mergeInto.overlap, explanation: mergeInto.explanation, hash: mergeInto.hash },
    done: isScopeReduce ? result.done : [], remaining: isScopeReduce ? result.remaining : [],
    fingerprint: fingerprintIssue(issue),
  };
}

// What one result is worth: the row to report and what to store. `ingested` is false when no
// judgement about the present issue exists.
function judge(ctx, number, { surveyId, fingerprint, result, missing, read, checkout, history }) {
  const { repo, repoRoot, io } = ctx;
  const row = { number, category: null, confidence: null, level: null, note: "", ingested: true };
  const missed = (note, more) => ({ row: { ...row, ...more, note }, write: { missed: note } });
  if (!result) return missed(missing, { ingested: false });
  if (!read.ok) return missed("snapshot-failed", { ingested: false });
  const { issue } = read;
  if (issue.state !== "OPEN" || fingerprintIssue(issue) !== fingerprint) return missed("issue-changed", { ingested: false });
  if (!isWellFormed(result) || copiesUserBlock(result, issue)) return missed("malformed");

  const checked = verifyResult(result, { repo, repoRoot, checkout, issue, history, previousComments: issue.comments }, io);
  const { outcome, reason, level, evidence, merge_into: mergeInto } = checked;
  if (outcome === "valid") return { row: { ...row, category: "valid", level }, write: { valid: true } };
  row.category = result.category;
  row.confidence = result.confidence;
  if (outcome === "failed") return missed(reason, { level });
  // Nothing in the issue can be rewritten, so there is nothing to approve now or later.
  if (reason === "no-rewritable-path") return { row: { ...row, level, note: reason }, write: { valid: true } };
  // Tests are not run again before the approval screen; medium confidence keeps it from being approved.
  const confidence = reason === "test-not-runnable" ? "medium" : result.confidence;
  const candidate = candidateOf(result, issue, { surveyId, evidence, mergeInto, confidence });
  return { row: { ...row, confidence, level, note: reason }, write: { candidate } };
}

function ingestSurvey(ctx, store, surveyId, survey) {
  const { repo, repoRoot, io } = ctx;
  const numbers = Object.keys(survey.issues).map(Number).sort((a, b) => a - b);
  const { results, missing } = readResults(survey.batches, surveyId);
  const answered = numbers.filter((n) => results.has(n));
  const reads = fetchIssues(answered, { repo }, io);
  if (answered.length > 0 && ![...reads.values()].some((read) => read.ok)) {
    throw new Failure("none of the surveyed issues could be read; the survey stays open, run the same command again");
  }
  const checkout = checkCheckout({ repoRoot, repo }, io);
  const history = answered.length > 0 ? loadHistory({ repoRoot }, io) : null;
  const meta = { survey_id: surveyId, source: "semantic", started_at: survey.started_at, current_main: survey.current_main && checkout.ok && survey.head === checkout.head };

  const rows = numbers.map((number) => {
    const { revision, fingerprint } = survey.issues[number];
    const { row, write } = judge(ctx, number, { surveyId, fingerprint, result: results.get(number), missing, read: reads.get(number), checkout, history });
    const out = must(store.ingestOne(number, revision, write, meta));
    if (!out.ok) return { ...row, note: out.reason, ingested: false };
    const tier1Kept = write.candidate && store.candidate(number)?.source === "tier-1";
    return tier1Kept ? { ...row, note: "tier-1-kept" } : row;
  });
  must(store.closeSurvey(surveyId));
  for (const { batch, result } of survey.batches) for (const file of [batch, result]) fs.rmSync(file, { force: true });
  print(renderSurveyReport(rows));
  return { checkout };
}

function ingest(ctx) {
  const surveyId = ctx.options.survey;
  if (!surveyId) throw new UsageError("ingest requires --survey ID");
  const store = openStore(ctx);
  must(store.expire());
  const { surveys } = store.state();
  const survey = Object.hasOwn(surveys, surveyId) ? surveys[surveyId] : null;
  if (!survey || survey.session !== ctx.session) {
    const note = survey ? "other-session" : "survey-closed";
    const late = [...readResults(leftResultFiles(ctx.session), surveyId).results.keys()].sort((a, b) => a - b);
    print(`SURVEY-REFUSED: survey=${surveyId} reason=${note}`);
    print(renderSurveyReport(late.map((number) => ({ number, note, ingested: false }))));
    // Whether that survey was a --survey-only one is no longer known, so no approval may follow.
    return done(note);
  }
  const known = ingestSurvey(ctx, store, surveyId, survey);
  return survey.survey_only ? done("survey-only") : presentCandidates(ctx, store, known);
}

module.exports = { ingest };
