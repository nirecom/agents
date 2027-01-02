"use strict";
// bin/github-issues/lib/issue-review/facts.js — the facts of the issues a reviewer named beyond the survey (#3342).
// The reviewer's word is no evidence, so each number is read again from the target repository. GraphQL
// `issue(number:)` answers nothing for a pull request, so its number fails at the relation lookup.

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { numberSets } = require("../validate-review-verdict/candidates");
const { CANDIDATE_MAX, ISSUE_STATES, VERDICTS } = require("../validate-review-verdict/constants");
const { bash } = require("./material");

const TIMEOUT_MS = 30000;
const no = (reason) => ({ ok: false, reason });

function exec(bin, args) {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: TIMEOUT_MS, windowsHide: true });
  try {
    return { code: r.error ? null : r.status, json: JSON.parse(r.stdout) };
  } catch {
    return { code: null, json: null };
  }
}

// namedOutside(artifact, answer) -> the issue numbers the answer names and the survey does not hold. fix-in-session
// is left out: only a surveyed candidate may carry it, whatever GitHub says.
function namedOutside(artifact, answer) {
  if (!VERDICTS.includes(answer.verdict) || answer.verdict === "fix-in-session") return [];
  const { candidates, parents } = numberSets(artifact);
  const known = (n) => candidates.has(n) || (answer.verdict === "sub-of" && parents.has(n));
  const list = (v) => (Array.isArray(v) ? v : []);
  const named = [answer.target, ...list(answer.children), ...list(answer.related)];
  return [...new Set(named.filter((n) => Number.isInteger(n) && n > 0 && !known(n)))];
}

function readIssue(repo, n) {
  const { code, json: i } = exec("gh", ["issue", "view", String(n), "--repo", repo, "--json", "number,title,body,state,labels"]);
  if (code !== 0 || !i || i.number !== n || typeof i.title !== "string" || typeof i.state !== "string") return null;
  const state = i.state.toLowerCase();
  const labels = (Array.isArray(i.labels) ? i.labels : []).map((l) => (l && typeof l.name === "string" ? l.name : "")).filter(Boolean);
  return ISSUE_STATES.includes(state) ? { number: n, title: i.title, state, body: String(i.body || ""), labels } : null;
}

// findFacts(artifact, answer) -> {ok, reason, found}: found holds one candidate per number, marked reviewer_found.
function findFacts(artifact, answer) {
  const numbers = namedOutside(artifact, answer);
  if (numbers.length === 0) return { ok: true, reason: "", found: [] };
  if (numbers.length > CANDIDATE_MAX) return no(`the answer names ${numbers.length} issues outside the survey (ceiling is ${CANDIDATE_MAX})`);
  const repo = String(artifact.target_repo || "");
  const script = path.join(__dirname, "..", "..", "candidate-relations.sh").replace(/\\/g, "/");
  const { json } = exec(bash(), [script, repo, numbers.join(",")]);
  const rows = new Map((Array.isArray(json) ? json : []).map((r) => [r.number, r]));
  const found = [];
  for (const n of numbers) {
    const row = rows.get(n);
    const issue = row && row.relation_status === "resolved" ? readIssue(repo, n) : null;
    if (!issue) return no(`#${n} could not be confirmed as an issue of the target repository`);
    found.push({ ...issue, relation_status: "resolved", parent_number: row.parent_number, parent_is_meta: row.parent_is_meta,
      has_sub_issues: row.has_sub_issues, reviewer_found: true });
  }
  return { ok: true, reason: "", found };
}

module.exports = { findFacts };
