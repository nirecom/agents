"use strict";
// begin (#2708): stores the tier-1 candidates, then starts a survey or goes on to the approval screen.
// The input files are gone once sweep-issues.sh ends; whatever is needed later goes into the store.

const fs = require("node:fs");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { checkCheckout, describeCheckout } = require("../checkout-state");
const { loadExclusions, exclusionOf } = require("../exclusions");
const { parseMoves } = require("../moves-tsv");
const { dispatch, done } = require("./actions");
const { presentCandidates } = require("./approval");
const { UsageError, oneLine, print, must, openStore, requireExclusions } = require("./context");
const { planSurvey, startSurvey } = require("./survey");
const { saveTier1 } = require("./tier1");

const DEFAULT_DEEP_COUNT = 60;
const NO_SESSION = "-";

function readInput(options, name, parse) {
  if (!options[name]) throw new UsageError(`begin requires --${name} FILE`);
  try {
    return parse(fs.readFileSync(toWindowsPath(options[name]), "utf8"));
  } catch (e) {
    throw new UsageError(`cannot read --${name} ${options[name]}: ${e.message}`);
  }
}

const rowsOf = (text) => text.split(/\r?\n/).filter((line) => line !== "").map((line) => line.split("\t"));

function parseIssues(text) {
  const issues = JSON.parse(text);
  if (!Array.isArray(issues)) throw new Error("not a JSON array");
  return issues;
}

function readInputs(options) {
  const count = options["deep-count"] ?? String(DEFAULT_DEEP_COUNT);
  if (!/^\d+$/.test(count) || Number(count) < 2) throw new UsageError(`--deep-count must be an integer of 2 or more: ${count}`);
  const movesText = readInput(options, "moves", (text) => text);
  return {
    count: Number(count),
    issues: readInput(options, "issues", parseIssues),
    movesText,
    moves: readInput(options, "moves", parseMoves),
    allClosed: readInput(options, "tier1", rowsOf).filter(([, verdict]) => verdict === "all-closed").map(([number]) => Number(number)),
    tier2: readInput(options, "tier2", rowsOf).map(([number, status, missing, total, tokensCsv]) =>
      ({ number: Number(number), status, missing: Number(missing), total: Number(total), tokensCsv })),
  };
}

function printCheckout(checkout) {
  print(`CHECKOUT: ok=${checkout.ok ? "yes" : "no"} reason=${checkout.reason || "-"} head=${checkout.head || "-"}`);
  if (!checkout.ok) for (const line of describeCheckout(checkout).split(/\r?\n/)) print(`  ${line}`);
}

function begin(ctx) {
  const { repo, repoRoot, session, options, io } = ctx;
  const input = readInputs(options);
  const dryRun = Boolean(options["dry-run"]);
  const startedAt = new Date(io.now()).toISOString();
  const store = openStore(ctx, { dryRun });
  if (!dryRun) must(store.expire());

  const checkout = checkCheckout({ repoRoot, repo }, io);
  printCheckout(checkout);
  const exclusions = requireExclusions(loadExclusions({ repo, repoRoot }, io));
  const excluded = new Set();
  const exclude = (number, { kind, cause }) => {
    if (!excluded.has(number)) print(`EXCLUDED: issue=${number} kind=${kind} cause=${oneLine(cause)}`);
    excluded.add(number);
  };
  for (const issue of input.issues) {
    const exclusion = exclusionOf(issue, exclusions, io);
    if (exclusion) exclude(issue.number, exclusion);
  }

  const saved = dryRun ? 0 : saveTier1(ctx, store, { numbers: input.allClosed, exclusions, exclude, startedAt });
  print(`TIER1_SAVED=${saved}`);

  const surveys = !options.light && !options["list-incomplete"] && session !== NO_SESSION;
  const surveyOnly = Boolean(options["survey-only"]);
  const surveyInput = { ...input, checkout, exclusions, excluded, exclude, surveyOnly, startedAt };
  if (dryRun) {
    const plan = surveys ? planSurvey(ctx, store, surveyInput).selected : [];
    for (const { number, slot } of plan) print(`DRY-RUN: would-survey issue=${number} slot=${slot}`);
    return done("dry-run");
  }
  if (session === NO_SESSION) return done("no-session");
  if (options["list-incomplete"]) return done("list-incomplete");
  const survey = surveys ? startSurvey(ctx, store, surveyInput) : null;
  if (survey) return dispatch(ctx, survey);
  if (surveyOnly) return done("survey-only");
  return presentCandidates(ctx, store, { checkout, exclusions });
}

module.exports = { begin, NO_SESSION };
