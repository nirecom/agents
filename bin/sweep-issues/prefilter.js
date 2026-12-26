"use strict";
// Cheap clues that an open issue may be out of date (#2708). They only order the deep verification;
// they are never evidence. A clue that could not be read is reported, not taken as absent.

const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { classifyGraphqlResult } = require("../lib/forge-issue-links");
const { extractRefs } = require("./issue-refs");
const { extractPaths, uniquePaths } = require("./scan-stale-paths");
const { withDefaults } = require("./sweep-io");

const CHUNK = 50;
const GRAPHQL_TIMEOUT_MS = 60000;
const CLUE_OF_STATE = { CLOSED: "closed-issue-ref", MERGED: "merged-pr-ref" };

// batchedGraphql asks for `issue(number:)` alone, and a `#N` in the text may be a pull request.
function readRefStates(numbers, repo, run) {
  const [owner, name] = repo.split("/");
  const fields = numbers.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { __typename ... on Issue { state } ... on PullRequest { state } }`);
  const query = `query { r0: repository(owner: "${owner}", name: "${name}") { ${fields.join(" ")} } }`;
  const slots = numbers.map((n) => ({ key: n, path: ["r0", `i${n}`] }));
  const r = run("gh", ["api", "graphql", "--input", "-"], { input: JSON.stringify({ query }), timeoutMs: GRAPHQL_TIMEOUT_MS });
  // A pull request closed without a merge says nothing about the issue.
  return classifyGraphqlResult(r, slots, (node) => ({
    ok: true, clue: node.__typename === "PullRequest" && node.state === "CLOSED" ? null : CLUE_OF_STATE[node.state] || null,
  }));
}

function clueOfRefs(numbers, repo, run) {
  const clues = new Map();
  let failed = false;
  for (let i = 0; i < numbers.length; i += CHUNK) {
    const answer = readRefStates(numbers.slice(i, i + CHUNK), repo, run);
    if (!answer.ok) {
      failed = true;
      continue;
    }
    for (const [number, row] of Object.entries(answer.results)) {
      if (row.ok) clues.set(Number(number), row.clue);
      else if (row.reason !== "issue_not_found") failed = true;
    }
  }
  return { clues, failed };
}

function indexCommits(open, { repo, repoRoot }, run) {
  const index = new Map();
  const r = run("git", ["-C", toWindowsPath(repoRoot), "log", "--format=%x01%H%n%B"]);
  if (r.error || r.status !== 0) return { index, failed: true };
  for (const entry of r.stdout.split("\x01").slice(1)) {
    const eol = entry.indexOf("\n");
    const sha = entry.slice(0, eol).trim();
    for (const number of extractRefs(entry.slice(eol + 1), { repo })) {
      if (open.has(number)) index.set(number, [...(index.get(number) || []), sha]);
    }
  }
  return { index, failed: false };
}

// findSuspicious({issues, moves, tier2, repo, repoRoot}, io) -> {reasons, commitIndex, errors}.
// reasons: Map<number, ("closed-issue-ref"|"merged-pr-ref"|"commit-ref"|"moved-path"|"tier-2")[]>,
// issues without a clue left out; commitIndex: Map<number, sha[]>, newest first; errors:
// "ref-state-failed" | "git-log-failed".
function findSuspicious({ issues, moves, tier2, repo, repoRoot }, io) {
  const { run } = withDefaults(io);
  const open = new Set(issues.map((i) => i.number));
  const refs = new Map(issues.map((i) => [i.number, extractRefs(`${i.title}\n\n${i.body}`, { repo }).filter((n) => n > 0 && !open.has(n))]));
  const states = clueOfRefs([...new Set([...refs.values()].flat())], repo, run);
  const commits = indexCommits(open, { repo, repoRoot }, run);
  const stale = new Set(tier2.map((row) => row.number));

  const reasons = new Map();
  for (const issue of issues) {
    const found = new Set(refs.get(issue.number).map((n) => states.clues.get(n)).filter(Boolean));
    if (commits.index.has(issue.number)) found.add("commit-ref");
    if (uniquePaths(extractPaths(issue)).some((p) => moves.has(p) && moves.get(p).state === "moved")) found.add("moved-path");
    if (stale.has(issue.number)) found.add("tier-2");
    if (found.size > 0) reasons.set(issue.number, [...found]);
  }
  const errors = [...(states.failed ? ["ref-state-failed"] : []), ...(commits.failed ? ["git-log-failed"] : [])];
  return { reasons, commitIndex: commits.index, errors };
}

module.exports = { findSuspicious };
