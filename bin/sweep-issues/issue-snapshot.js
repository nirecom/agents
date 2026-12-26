#!/usr/bin/env node
"use strict";
// Reads issues, their sub-issues and their parents from GitHub, and fingerprints them (#2708).
// Issue = {number, title, body, state:"OPEN"|"CLOSED", labels:[name], comments:[{author, body,
// createdAt}], createdAt}; an issue that comes from the list has no `comments`.
// CLI: issue-snapshot.js --repo OWNER/REPO --out FILE   writes every open issue as a JSON array.
// Exit: 0 written / 1 the list could not be read, FILE is not written / 2 usage.

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { refKey, META_LABEL, OWNER_REPO_RE } = require("../lib/forge-issue-links");
const { hasBlock } = require("../user-block-guard.d/blocks");
const { ghJson } = require("./gh-json");
const { withDefaults } = require("./sweep-io");

const LIST_TIMEOUT_MS = 300000;
const VIEW_FIELDS = "number,title,body,state,labels,comments,createdAt,closedAt,url";
const PARENT_FIELDS = "parent{number repository{nameWithOwner} labels(first:100){nodes{name}} body comments(first:100){nodes{body} pageInfo{hasNextPage}}}";
const CHILDREN_CHECK = path.resolve(__dirname, "../github-issues/parent-all-closed-check.sh").replace(/\\/g, "/");
const CHILDREN_STATES = { 0: "all-closed", 1: "open", 2: "none" };

const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

const issueOf = (raw, createdAt) => ({
  number: raw.number,
  title: raw.title,
  body: raw.body || "",
  state: raw.state.toUpperCase(),
  labels: raw.labels.map((l) => l.name),
  createdAt,
});

// fetchAllOpen({repo}, io) -> {ok, issues, reason}: every open issue, pull requests left out.
function fetchAllOpen({ repo }, io) {
  const args = ["api", "-X", "GET", `repos/${repo}/issues`, "-f", "state=open", "-f", "per_page=100", "--paginate", "--slurp"];
  const read = ghJson(args, io, { timeoutMs: LIST_TIMEOUT_MS });
  if (!read.ok) return { ok: false, issues: [], reason: read.reason };
  const issues = read.value.flat()
    .filter((raw) => !raw.pull_request)
    .map((raw) => issueOf(raw, raw.created_at))
    .sort((a, b) => a.number - b.number);
  return { ok: true, issues, reason: "" };
}

function fetchIssue(number, { repo }, io) {
  const read = ghJson(["issue", "view", String(number), "--repo", repo, "--json", VIEW_FIELDS], io);
  if (!read.ok) return { ok: false, issue: null, reason: read.reason, closedAt: null };
  const raw = read.value;
  // `gh issue view` also answers for a pull request.
  if (String(raw.url).includes("/pull/")) return { ok: false, issue: null, reason: "not-found", closedAt: null };
  const comments = raw.comments.map((c) => ({ author: c.author ? c.author.login : "", body: c.body, createdAt: c.createdAt }));
  return { ok: true, issue: { ...issueOf(raw, raw.createdAt), comments }, reason: "", closedAt: raw.closedAt || null };
}

// fetchIssues(numbers, {repo}, io) -> Map<number, {ok, issue, reason:""|"not-found"|"fetch-failed", closedAt}>
function fetchIssues(numbers, { repo }, io) {
  return new Map(numbers.map((n) => [n, fetchIssue(n, { repo }, io)]));
}

// fingerprintIssue(issue) -> sha256 of the labels (any order), state, title, body and comment bodies.
function fingerprintIssue({ labels, state, title, body, comments }) {
  return sha256([[...labels].sort(), state, title, body, comments.map((c) => c.body)]);
}

const hashTitleBody = ({ title, body }) => sha256([title, body]);

const issueHasUserBlock = ({ body, comments }) => hasBlock(body) || comments.some((c) => hasBlock(c.body));

// childrenState(number, {repo}, io) -> "all-closed" | "open" | "none" | "failed"
function childrenState(number, { repo }, io) {
  const r = withDefaults(io).run("bash", [CHILDREN_CHECK, repo, String(number)]);
  return (!r.error && CHILDREN_STATES[r.status]) || "failed";
}

// A parent in another repo is outside this sweep: it is never updated, so it reads as no parent.
const parentIn = (repo, parent) => (parent && parent.repository.nameWithOwner.toLowerCase() === repo.toLowerCase() ? parent : null);

function parentHasUserBlock(parent, { repo }, io) {
  if (hasBlock(parent.body) || parent.comments.nodes.some((c) => hasBlock(c.body))) return true;
  if (!parent.comments.pageInfo.hasNextPage) return false;
  const full = fetchIssue(parent.number, { repo }, io);
  return full.ok ? issueHasUserBlock(full.issue) : null;
}

// fetchParents(numbers, {repo}, io) -> Map<number, {ok, parent, update, reason}>; `update` says
// whether closing the issue may tick its checkbox in the parent, `reason` why not:
// "none" | "meta" | "user-block" | "fetch-failed" ("" when it may).
function fetchParents(numbers, { repo }, io) {
  const failed = { ok: false, parent: null, update: false, reason: "fetch-failed" };
  const answer = withDefaults(io).graphql(numbers.map((number) => ({ repo, number })), {
    fields: PARENT_FIELDS,
    readNode: (node) => ({ ok: true, parent: parentIn(repo, node.parent) }),
  });
  const rowOf = (read) => {
    if (!read || !read.ok) return failed;
    if (read.parent === null) return { ok: true, parent: null, update: false, reason: "none" };
    const row = (reason) => ({ ok: true, parent: read.parent.number, update: reason === "", reason });
    if (read.parent.labels.nodes.some((l) => l.name === META_LABEL)) return row("meta");
    const blocked = parentHasUserBlock(read.parent, { repo }, io);
    if (blocked === null) return failed;
    return row(blocked ? "user-block" : "");
  };
  return new Map(numbers.map((n) => [n, answer.ok ? rowOf(answer.results[refKey(repo, n)]) : failed]));
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { repo: { type: "string" }, out: { type: "string" } } }));
  } catch (e) {
    console.error(`issue-snapshot: ${e.message}`);
    return 2;
  }
  if (!values.out || !OWNER_REPO_RE.test(values.repo || "")) {
    console.error("usage: issue-snapshot.js --repo OWNER/REPO --out FILE");
    return 2;
  }
  const read = fetchAllOpen({ repo: values.repo });
  if (!read.ok) {
    console.error(`issue-snapshot: the open issues of ${values.repo} could not be read: ${read.reason}`);
    return 1;
  }
  fs.writeFileSync(toWindowsPath(values.out), `${JSON.stringify(read.issues)}\n`);
  return 0;
}

module.exports = {
  fetchAllOpen, fetchIssues, fingerprintIssue, hashTitleBody, issueHasUserBlock, childrenState, fetchParents,
};

if (require.main === module) process.exitCode = main();
