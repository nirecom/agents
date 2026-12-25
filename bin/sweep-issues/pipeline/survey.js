"use strict";
// Chooses the issues of one survey and hands them to the subagents (#2708).

const fs = require("node:fs");
const path = require("node:path");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");
const { selectDeep } = require("../deep-order");
const { checkWip } = require("../exclusions");
const { fetchIssues, fingerprintIssue } = require("../issue-snapshot");
const { findSuspicious } = require("../prefilter");
const { extractPaths, uniquePaths } = require("../scan-stale-paths");
const { Failure, slashed, warn, must } = require("./context");

const BATCH_SIZE = 20;
const BUSY_STATES = ["approved", "executing", "partial"];

// bin/check-plans-artifacts reads these two lines: it needs the literal names, and `seq` tells it a number.
const batchFile = (session, seq) => slashed(path.join(getWorkflowPlansDir(), `${session}-sweep-issues-batch-${seq}.json`));
const resultFile = (session, seq) => slashed(path.join(getWorkflowPlansDir(), `${session}-sweep-issues-result-${seq}.json`));

// The numbers whose batch or result file of this session still exists, whichever repository it is about.
function fileNumbers(session) {
  const dir = getWorkflowPlansDir();
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const found = names.map((name) => /^(.+)-sweep-issues-(?:batch|result)-(\d+)\.json$/.exec(name)).filter((m) => m?.[1] === session);
  return [...new Set(found.map((m) => Number(m[2])))];
}

// [{k, result}]; a number that only has its batch file names a result that does not exist.
const leftResultFiles = (session) => fileNumbers(session).map((k) => ({ k, result: resultFile(session, k) }));

function busyNumbers(state, candidates) {
  const inSurveys = Object.values(state.surveys).flatMap((survey) => Object.keys(survey.issues).map(Number));
  return new Set([...inSurveys, ...candidates.filter((c) => BUSY_STATES.includes(c.state)).map((c) => c.number)]);
}

// The WIP check costs several API calls per issue, so it only asks about issues that got a place, and
// chooses again for the places it frees. When a whole pass cannot be read, no replacement can either.
function selectIssues(ctx, state, busy, { issues, count, reasons, exclusions, excluded, exclude }) {
  const { repo, repoRoot, io } = ctx;
  const rowOf = ({ number, createdAt }) => ({
    number, createdAt,
    lastDeepAt: state.issues[number]?.last_deep?.at ?? null,
    missedCount: state.issues[number]?.missed.count ?? 0,
    suspicious: (reasons.get(number) || []).length > 0,
    excluded: excluded.has(number),
    busy: busy.has(number),
    closed: false,
  });
  const newRoundId = io.newId();
  const checked = new Set();
  for (;;) {
    const { selected, round } = selectDeep({ issues: issues.map(rowOf), round: state.round, count, newRoundId, storeCreatedAt: state.created_at });
    const numbers = selected.map((s) => s.number).filter((n) => !checked.has(n));
    const wip = [...checkWip(numbers, { repo, repoRoot, boardAvailable: exclusions.boardAvailable }, io)];
    for (const n of numbers) checked.add(n);
    const blocked = wip.filter(([, exclusion]) => exclusion !== null);
    for (const [n, exclusion] of blocked) exclude(n, exclusion);
    const unreadable = blocked.length > 0 && wip.every(([, exclusion]) => exclusion?.kind === "check-failed");
    if (blocked.length === 0 || unreadable) return { selected: selected.filter((s) => !excluded.has(s.number)), round };
  }
}

// planSurvey(ctx, store, input) -> {selected:[{number, slot}], round, state, clues}; reads only.
function planSurvey(ctx, store, input) {
  const { repo, repoRoot, io } = ctx;
  const { issues, moves, tier2 } = input;
  const state = store.state();
  const clues = findSuspicious({ issues, moves, tier2, repo, repoRoot }, io);
  for (const error of clues.errors) warn(`WARNING: some clues for the order could not be read (${error})`);
  const plan = selectIssues(ctx, state, busyNumbers(state, store.candidates()), { ...input, reasons: clues.reasons });
  return { ...plan, state, clues };
}

function readSelected({ repo, io }, selected) {
  const reads = fetchIssues(selected.map((s) => s.number), { repo }, io);
  const readable = selected.filter((s) => reads.get(s.number).ok);
  if (selected.length > 0 && readable.length === 0) throw new Failure("none of the selected issues could be read");
  for (const { number } of selected) if (!reads.get(number).ok) warn(`WARNING: issue=${number} could not be read and is left out of this survey`);
  return readable.map(({ number, slot }) => ({ slot, issue: reads.get(number).issue })).filter(({ issue }) => issue.state === "OPEN");
}

function batchIssue({ number, ...issue }, { moves }, { reasons, commitIndex }) {
  const paths = uniquePaths(extractPaths(issue)).map((file) => {
    const { state, target } = moves.get(file) || { state: "unknown", target: null };
    return { path: file, state, target };
  });
  return { number, title: issue.title, suspicious: reasons.get(number) || [], commits: commitIndex.get(number) || [], paths };
}

// startSurvey(ctx, store, input) -> {id, batches:[{k, batch, result, numbers}]}, or null with nothing to verify.
function startSurvey(ctx, store, input) {
  const { checkout, movesText, surveyOnly, startedAt } = input;
  const { selected, round, state, clues } = planSurvey(ctx, store, input);
  const reads = readSelected(ctx, selected);
  if (reads.length === 0) return null;

  const id = ctx.io.newId();
  // An open survey of the same session still owns the files of its own numbers.
  const used = Object.values(state.surveys).filter((s) => s.session === ctx.session).flatMap((s) => s.batches.map((b) => b.k));
  const first = Math.max(0, ...used, ...fileNumbers(ctx.session)) + 1;
  const batches = [];
  for (let i = 0; i * BATCH_SIZE < reads.length; i += 1) {
    const k = first + i;
    const numbers = reads.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE).map(({ issue }) => issue.number);
    batches.push({ k, batch: batchFile(ctx.session, k), result: resultFile(ctx.session, k), numbers });
  }
  const begun = must(store.beginSurvey({
    id, session: ctx.session, started_at: startedAt, round_id: round ? round.id : null, repo_root: ctx.repoRoot,
    head: checkout.head, current_main: checkout.ok, survey_only: surveyOnly,
    issues: Object.fromEntries(reads.map(({ slot, issue }) =>
      [issue.number, { revision: state.issues[issue.number]?.revision ?? null, fingerprint: fingerprintIssue(issue), slot }])),
    batches,
  }, { round, movesText }));

  fs.mkdirSync(getWorkflowPlansDir(), { recursive: true });
  batches.forEach(({ k, batch, result }, i) => {
    fs.rmSync(result, { force: true });
    fs.writeFileSync(batch, `${JSON.stringify({
      schema_version: 1, survey_id: id, k, repo: ctx.repo, repo_root: ctx.repoRoot, current_main: checkout.ok,
      moves_file: slashed(begun.moves_file), result_file: result,
      issues: reads.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE).map(({ issue }) => batchIssue(issue, input, clues)),
    }, null, 2)}\n`);
  });
  return { id, batches };
}

module.exports = { planSurvey, startSurvey, leftResultFiles };
