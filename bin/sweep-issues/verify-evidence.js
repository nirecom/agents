"use strict";
// Decides by machine whether a subagent's result about one issue holds (#2708): the category has its
// required evidence, every piece of evidence is true, and the operation is the category's own.

const { extractBlocks } = require("../user-block-guard.d/blocks");
const { SCOPE_DONE_HEADING, SCOPE_REMAINING_HEADING } = require("./approval-view");
const { readsCheckout, gatherEvidence, readMergeTarget, planRewrite, runTest } = require("./evidence-lookup");
const { issueHasUserBlock } = require("./issue-snapshot");
const { classifyPaths } = require("./moved-paths");
const { extractPaths, uniquePaths } = require("./scan-stale-paths");

const CATEGORY_OPERATIONS = {
  "tier-1": "completed", 1: "completed", 2: "completed", 3: "cancelled", 4: "migrated", 5: "scope-reduce", 6: "rewrite-paths", 7: "cancelled",
};
const RECORDS = ["a", "b", "c", "d"];
const NO_EVIDENCE = { prs: [], issues: [], commits: [], files: [], tests: [], paths: [], children: [], body_quote: "" };
const TEST_REASONS = {
  pass: ["ok", ""], "not-runnable": ["display-only", "test-not-runnable"], "not-pass": ["failed", "evidence-missing"], error: ["failed", "lookup-failed"],
};

const isFilled = (text) => typeof text === "string" && text.trim() !== "";
const hasItems = (list) => Array.isArray(list) && list.some(isFilled);

function claimsOf(evidence) {
  const list = (kind) => (evidence && Array.isArray(evidence[kind]) ? evidence[kind] : []);
  return {
    prs: list("prs"),
    issues: list("issues"),
    commits: list("commits").map(String),
    files: list("files").map((f) => ({ path: String(f && f.path), line: f && f.line })),
    tests: list("tests").map(String),
    paths: list("paths").map((p) => String(p && p.path ? p.path : p)),
  };
}

// The subagent's own "deep" is not enough: it must have recorded each step and named some evidence.
function levelOf({ verification_level: level, records, evidence, merge_into: mergeInto }, claims) {
  if (level === "skipped") return "skipped";
  const recorded = Boolean(records) && RECORDS.every((key) => isFilled(records[key]));
  const cited = Boolean(mergeInto) || isFilled(evidence && evidence.body_quote) || Object.values(claims).some((list) => list.length > 0);
  return level === "deep" && recorded && cited ? "deep" : "screened";
}

// The quote if it stands in the body outside every <user> block, else "".
function quoteOf(evidence, body) {
  const quote = evidence ? evidence.body_quote : "";
  const open = extractBlocks(body).reduce((text, block) => text.replace(block, "\n"), body.replace(/\r\n?/g, "\n"));
  return isFilled(quote) && open.includes(quote.replace(/\r\n?/g, "\n").trim()) ? quote : "";
}

// A reported test may have moved since; its present path is then the one to run.
function reportsTests(issue, tests, history) {
  const reported = uniquePaths(extractPaths(issue));
  const targets = [...classifyPaths(reported, history).values()].map((p) => p.target);
  return tests.length > 0 && tests.every((t) => t.startsWith("tests/") && (reported.includes(t) || targets.includes(t)));
}

// The reason why the category's required evidence is not even claimed, or "".
function missingClaim(result, claims, { issue, history }, quote) {
  const hasFix = claims.prs.length + claims.commits.length > 0;
  const present = {
    1: () => hasFix && claims.files.length > 0,
    2: () => reportsTests(issue, claims.tests, history),
    3: () => hasFix,
    4: () => Boolean(result.merge_into) && isFilled(result.merge_into.explanation),
    5: () => hasItems(result.done) && hasItems(result.remaining),
    6: () => true,
    7: () => quote !== "" || claims.files.length > 0,
  }[result.category]();
  if (!present) return "evidence-missing";
  if (result.category !== "4") return "";
  if (result.merge_into.number === issue.number) return "merge-target-self";
  return result.merge_into.overlap === "full" ? "" : "merge-target-partial";
}

// What is done must rest on evidence, and on evidence newer than the last scope-reduce comment;
// otherwise every sweep would post the same comment again. `at` is null where it could not be read.
function scopeReduceReason({ prs, commits, issues, files, tests }, previousComments) {
  const dated = [...prs, ...commits, ...issues.filter((i) => i.state !== "OPEN")];
  if (dated.length + files.length + tests.length === 0) return "evidence-missing";
  const isSweepComment = ({ body }) => {
    const lines = body.split(/\r?\n/).map((line) => line.trimEnd());
    return lines.includes(SCOPE_DONE_HEADING) && lines.includes(SCOPE_REMAINING_HEADING);
  };
  const last = Math.max(...previousComments.filter(isSweepComment).map((c) => Date.parse(c.createdAt)));
  return last === -Infinity || dated.some((e) => e.at === null || Date.parse(e.at) > last) ? "" : "no-new-evidence";
}

// The reason why a "valid" verdict does not hold, or "". It can delete a stored candidate, so what it
// cites must exist; PRs, tests and issue states are not asked, since they show work that is not done.
function validReason(result, claims, { repo, repoRoot, issue, history }, io) {
  const quoteOnly = !result.merge_into && Object.values(claims).every((list) => list.length === 0);
  if (quoteOnly) return quoteOf(result.evidence, issue.body) === "" ? "evidence-missing" : "";
  return gatherEvidence({ ...claimsOf(null), files: claims.files }, { repo, repoRoot, history }, io).reason;
}

// verifyResult(result, {repo, repoRoot, checkout, issue, history, previousComments}, io) ->
// {outcome:"ok"|"valid"|"display-only"|"failed", reason, level, evidence, merge_into}. `evidence` is
// in the shape of a stored candidate; merge_into carries the target's hash and is null outside category 4.
function verifyResult(result, { repo, repoRoot, checkout, issue, history, previousComments }, io) {
  const claims = claimsOf(result.evidence);
  const level = levelOf(result, claims);
  const out = { level, evidence: NO_EVIDENCE, merge_into: null };
  const verdict = (outcome, reason) => ({ outcome, reason, ...out });

  if (level !== "deep") return verdict("failed", "evidence-missing");
  if (result.verdict === "valid") {
    const reason = checkout.ok ? validReason(result, claims, { repo, repoRoot, issue, history }, io) : "";
    return reason === "" ? verdict("valid", "") : verdict("failed", reason);
  }
  const { category } = result;
  const isSemantic = typeof category === "string" && /^[1-7]$/.test(category);
  if (!isSemantic || CATEGORY_OPERATIONS[category] !== result.operation) return verdict("failed", "operation-mismatch");

  const quote = quoteOf(result.evidence, issue.body);
  const missing = missingClaim(result, claims, { issue, history }, quote);
  if (missing !== "") return verdict("failed", missing);

  const rewrite = category === "6" ? planRewrite(issue, history) : null;
  const gathered = gatherEvidence(rewrite ? { ...claims, paths: [] } : claims, { repo, repoRoot, history }, io);
  out.evidence = { ...NO_EVIDENCE, ...gathered.evidence, ...(rewrite && { paths: rewrite.paths }), body_quote: quote };

  if (category === "4") {
    const target = readMergeTarget(result.merge_into.number, { repo }, io);
    if (target.reason !== "") return verdict("failed", target.reason);
    out.merge_into = { ...result.merge_into, hash: target.hash };
  }
  const needsMain = readsCheckout({ category, evidence: claims }) && !checkout.ok;
  if (!needsMain && gathered.reason !== "") return verdict("failed", gathered.reason);
  if (category === "5") {
    const reason = scopeReduceReason(out.evidence, previousComments);
    if (reason !== "") return verdict("failed", reason);
  }
  if (needsMain) return verdict("display-only", "not-current-main");

  if (rewrite && issueHasUserBlock(issue)) return verdict("display-only", "user-block");
  if (rewrite && rewrite.paths.length === 0) return verdict("display-only", "no-rewritable-path");
  for (const file of claims.tests) {
    const [outcome, reason] = TEST_REASONS[runTest(file, { repoRoot, number: issue.number }, io)];
    if (outcome !== "ok") return verdict(outcome, reason);
  }
  return result.confidence === "high" ? verdict("ok", "") : verdict("display-only", "confidence-medium");
}

module.exports = { CATEGORY_OPERATIONS, verifyResult };
