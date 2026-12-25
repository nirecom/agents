"use strict";
// Stores the meta parents whose children are all closed (#2708). The scan is older than this run, so
// each one is confirmed again before it is written.

const { META_LABEL } = require("../../lib/forge-issue-links");
const { exclusionOf, checkWip } = require("../exclusions");
const { ghJson } = require("../gh-json");
const { fetchIssues, fingerprintIssue, childrenState } = require("../issue-snapshot");
const { CATEGORY_OPERATIONS } = require("../verify-evidence");
const { print, warn, must } = require("./context");

function readChildren(number, { repo, io }) {
  const read = ghJson(["api", "-X", "GET", `repos/${repo}/issues/${number}/sub_issues`, "--paginate", "--slurp"], io);
  return read.ok ? read.value.flat().map((child) => ({ number: child.number, state: child.state.toUpperCase() })) : null;
}

const tier1Candidate = (issue, children) => ({
  title: issue.title, source: "tier-1", category: "tier-1", operation: CATEGORY_OPERATIONS["tier-1"], confidence: "high", survey_id: null,
  reason: "", comment: "",
  evidence: { prs: [], issues: [], commits: [], files: [], tests: [], paths: [], children, body_quote: "" },
  merge_into: null, done: [], remaining: [], fingerprint: fingerprintIssue(issue),
});

// -> {candidate}, or {exclusion}, or {reason} when the issue does not qualify (any more).
function confirm(ctx, number, exclusions) {
  const { repo, repoRoot, io } = ctx;
  const state = childrenState(number, { repo }, io);
  if (state !== "all-closed") return { reason: state === "failed" ? "check-failed" : "children-open" };
  const { ok, issue } = fetchIssues([number], { repo }, io).get(number);
  const children = readChildren(number, ctx);
  if (!ok || children === null) return { reason: "check-failed" };
  if (issue.state !== "OPEN") return { reason: "issue-closed" };
  if (!issue.labels.includes(META_LABEL)) return { reason: "not-meta" };
  const exclusion = exclusionOf(issue, exclusions, io)
    || checkWip([number], { repo, repoRoot, boardAvailable: exclusions.boardAvailable }, io).get(number);
  return exclusion ? { exclusion } : { candidate: tier1Candidate(issue, children) };
}

function saveTier1(ctx, store, { numbers, exclusions, exclude, startedAt }) {
  let saved = 0;
  for (const number of numbers) {
    const revision = store.revision(number);
    const { candidate, exclusion, reason } = confirm(ctx, number, exclusions);
    if (exclusion) exclude(number, exclusion);
    if (reason) warn(`NOTE: tier-1 issue=${number} not stored (${reason})`);
    if (!candidate) continue;
    const out = must(store.ingestOne(number, revision, { candidate }, { source: "tier-1", survey_id: null, started_at: startedAt }));
    if (!out.ok) warn(`NOTE: tier-1 issue=${number} not stored (${out.reason})`);
    if (store.candidate(number)?.state !== "pending") continue;
    print(`TIER1-PENDING: issue=${number}`);
    saved += 1;
  }
  return saved;
}

module.exports = { saveTier1 };
