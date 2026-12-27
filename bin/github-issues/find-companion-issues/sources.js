"use strict";
// What the extraction reads from GitHub: the primary issue, the numbers worth a look, and those issues.
// note(code, fields) is told every cut and failure; an unreadable field of an issue costs only what needs it.

const { buildQuery, classifyGraphqlResult, parseOwnerRepoFromApiUrl, OWNER_REPO_RE } = require("../../lib/forge-issue-links");
const { referencedNumbers, reasonsOf, isIneligible, searchTerms, titleIdentifiers } = require("./evaluate");

const COMMENTS = "nodes{body} pageInfo{hasNextPage endCursor}";
const PRIMARY_FIELDS = `number title body comments(first:100){${COMMENTS}} parent{number repository{nameWithOwner}}`;
const CANDIDATE_FIELDS = `${PRIMARY_FIELDS} state labels(first:100){nodes{name}}`;
const pageFields = (cursor) => `comments(first:100, after:${JSON.stringify(cursor)}){${COMMENTS}}`;
// GraphQL Int: one larger number would fail the whole query.
const MAX_ISSUE_NUMBER = 2147483647;

const parseJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const nodesOf = (connection) => (connection && Array.isArray(connection.nodes) ? connection.nodes.filter(Boolean) : []);
const sameRepo = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// brokenFields(stdout, slotPath) -> the top fields of the issue node an errors[] entry lies in.
function brokenFields(stdout, slotPath) {
  const errors = (parseJson(stdout) || {}).errors;
  return new Set((Array.isArray(errors) ? errors : [])
    .filter((e) => e && Array.isArray(e.path) && e.path.length > slotPath.length && slotPath.every((k, i) => e.path[i] === k))
    .map((e) => e.path[slotPath.length]));
}

function createSources({ client, limits, note }) {
  let repo = "";

  // query(phase, numbers, fields) -> {results: {[number]: {node, broken} | {reason}}} | {reason}.
  async function query(phase, numbers, fields) {
    const [owner, name] = repo.split("/");
    const { query: text, slots } = buildQuery(numbers.map((number) => ({ key: String(number), number, owner, name, repoKey: repo })), fields);
    const r = await client.call(phase, ["api", "graphql", "--input", "-"], { input: JSON.stringify({ query: text }) });
    // gh exits 1 for a partial answer too.
    if (!r.ok && r.reason !== "gh-failed") return { reason: r.reason };
    const c = classifyGraphqlResult({ status: r.ok ? 0 : 1, stdout: r.stdout }, slots, (node) => ({ ok: true, node }), () => true);
    if (!c.ok) return { reason: "gh-failed" };
    const results = {};
    for (const s of slots) {
      const one = c.results[s.key];
      results[s.key] = one.ok ? { node: one.node, broken: brokenFields(r.stdout, s.path) } : { reason: one.reason };
    }
    return { results };
  }

  function parentOf({ node, broken }) {
    if (broken.has("parent") || node.parent === undefined) return undefined;
    if (node.parent === null) return null;
    const of = node.parent.repository && node.parent.repository.nameWithOwner;
    if (!Number.isInteger(node.parent.number) || typeof of !== "string") return undefined;
    return sameRepo(of, repo) ? { number: node.parent.number, repo } : null;
  }

  // addComments(issue, answer) — takes over one page; sets issue.cursor to the next one, or issue.commentsCause
  // when the rest cannot be read.
  function addComments(issue, { node, broken }) {
    const connection = node.comments;
    issue.comments.push(...nodesOf(connection).map((c) => c.body).filter((b) => typeof b === "string"));
    const page = connection && connection.pageInfo;
    issue.cursor = page && page.hasNextPage ? page.endCursor : null;
    if (broken.has("comments") || !page || (page.hasNextPage && !issue.cursor)) {
      issue.commentsCause = "gh-failed";
      issue.cursor = null;
    }
  }

  // toIssue(number, answer) -> an issue as evaluate.js takes it, or null when a field it cannot do without is broken.
  function toIssue(number, answer, needed) {
    const { node, broken } = answer;
    if (needed.some((f) => broken.has(f) || (f === "labels" ? !node.labels : typeof node[f] !== "string"))) return null;
    const issue = {
      number, title: node.title, body: node.body, comments: [], state: node.state,
      labels: nodesOf(node.labels).map((l) => l.name), parent: parentOf(answer), cursor: null, commentsCause: null,
    };
    addComments(issue, answer);
    return issue;
  }

  // nextPage(phase, issue) — reads one more comment page of the issue.
  async function nextPage(phase, issue) {
    const q = await query(phase, [issue.number], pageFields(issue.cursor));
    const answer = q.results && q.results[issue.number];
    if (answer && answer.node) return addComments(issue, answer);
    issue.commentsCause = q.reason || "gh-failed";
    issue.cursor = null;
    return undefined;
  }

  // readPrimary(number) -> {issue} | {reason}: without the repo, the title or the body there is nothing to compare.
  async function readPrimary(number) {
    const r = await client.call("fixed", ["repo", "view", "--json", "nameWithOwner"]);
    if (!r.ok) return { reason: r.reason, step: "repo" };
    const name = (parseJson(r.stdout) || {}).nameWithOwner;
    if (typeof name !== "string" || !OWNER_REPO_RE.test(name)) return { reason: "gh-failed", step: "repo" };
    repo = name;
    const q = await query("fixed", [number], PRIMARY_FIELDS);
    const answer = q.results && q.results[number];
    const issue = answer && answer.node ? toIssue(number, answer, ["title", "body"]) : null;
    if (!issue) return { reason: q.reason || "gh-failed", step: "primary" };
    while (issue.cursor) await nextPage("primary-comments", issue);
    if (issue.commentsCause) note("comments-truncated", { issue: number, cause: issue.commentsCause });
    if (issue.parent === undefined) note("parent-lookup-failed", { issue: number });
    return { issue };
  }

  // The other open sub-issues of the primary's parent.
  async function readSiblings(parent) {
    if (!parent) return [];
    const r = await client.call("fixed", ["api", `repos/${repo}/issues/${parent.number}/sub_issues`, "--paginate", "--jq", ".[] | [.number, .state, .repository_url] | @tsv"]);
    if (!r.ok) note("parent-lookup-failed", { sub_issues_of: parent.number, cause: r.reason });
    // The pages read before a failure count; its last line may be cut.
    const rows = r.ok ? r.stdout : r.stdout.slice(0, r.stdout.lastIndexOf("\n") + 1);
    return rows.split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"))
      .filter(([, state, url]) => state === "open" && (!url || sameRepo(parseOwnerRepoFromApiUrl(url), repo)))
      .map(([number]) => Number(number));
  }

  async function searchNumbers(terms) {
    const found = [];
    const failed = new Map();
    const full = [];
    const fail = (reason, term) => failed.set(reason, [...(failed.get(reason) || []), term]);
    for (const [i, term] of terms.entries()) {
      const r = await client.call("search", ["issue", "list", "--state", "open", "--limit", String(limits.searchLimit), "--search", term, "--json", "number"]);
      const rows = r.ok ? parseJson(r.stdout) : null;
      if (Array.isArray(rows)) {
        found.push(...rows.map((x) => x && x.number));
        if (rows.length >= limits.searchLimit) full.push(term);
        continue;
      }
      if (r.reason === "call-cap" || r.reason === "deadline") {
        for (const rest of terms.slice(i)) fail(r.reason, rest);
        break;
      }
      fail(r.reason || "gh-failed", term);
    }
    for (const [reason, list] of failed) note(reason, { phase: "search", terms: list.join(",") });
    if (full.length > 0) note("search-truncated", { limit: limits.searchLimit, terms: full.join(",") });
    return found;
  }

  // candidateNumbers(primary, identifiers, exclude) -> numbers to read: referenced, siblings, found by a search.
  async function candidateNumbers(primary, identifiers, exclude) {
    const siblings = await readSiblings(primary.parent);
    const found = await searchNumbers(searchTerms(titleIdentifiers(primary.title, identifiers)));
    const skip = new Set([primary.number, ...exclude, ...(primary.parent ? [primary.parent.number] : [])]);
    const all = [...new Set([...referencedNumbers(primary), ...siblings, ...found])]
      .filter((n) => Number.isInteger(n) && n > 0 && n <= MAX_ISSUE_NUMBER && !skip.has(n));
    if (all.length > limits.candidateMax) note("candidate-cap", { limit: limits.candidateMax, dropped: all.length - limits.candidateMax });
    return all.slice(0, limits.candidateMax);
  }

  // readCandidates(numbers, primary, identifiers, exclude) -> {issues, unreadable: [{number, reason}]}, both in
  // the order of numbers. A number that is no issue (a pull request, a typo) is in neither.
  async function readCandidates(numbers, primary, identifiers, exclude) {
    const issues = new Map();
    const unreadable = new Map();
    const lostBatches = new Map();
    for (let i = 0; i < numbers.length; i += limits.batchSize) {
      const batch = numbers.slice(i, i + limits.batchSize);
      const q = await query("candidates", batch, CANDIDATE_FIELDS);
      if (q.reason) lostBatches.set(q.reason, (lostBatches.get(q.reason) || 0) + batch.length);
      for (const n of batch) {
        const answer = q.results ? q.results[n] : { reason: q.reason };
        if (answer.reason === "issue_not_found") continue;
        const issue = answer.node ? toIssue(n, answer, ["title", "body", "state", "labels"]) : null;
        if (!issue) unreadable.set(n, q.reason || "gh-failed");
        else if (!isIneligible(primary, issue, exclude)) issues.set(n, issue);
      }
    }
    for (const [reason, count] of lostBatches) note(reason, { phase: "candidates", count });

    // One page each in turn, so that one long thread does not take every slot.
    const waiting = [...issues.values()].filter((c) => c.cursor);
    while (waiting.length > 0) {
      const issue = waiting.shift();
      await nextPage("candidate-comments", issue);
      if (issue.cursor) waiting.push(issue);
    }

    const all = [...issues.values()];
    const cut = all.filter((c) => c.commentsCause);
    if (cut.length > 0) note("comments-truncated", { count: cut.length, cause: [...new Set(cut.map((c) => c.commentsCause))].join(",") });
    const orphans = all.filter((c) => c.parent === undefined);
    if (orphans.length > 0) note("parent-lookup-failed", { candidates: orphans.length });
    // What was read already makes it a companion, or its missing comments could have.
    for (const c of cut) {
      if (reasonsOf(primary, c, identifiers).some((t) => t === "xref" || t.startsWith("file:"))) continue;
      issues.delete(c.number);
      unreadable.set(c.number, "comments-truncated");
    }
    return {
      issues: [...issues.values()],
      unreadable: numbers.filter((n) => unreadable.has(n)).map((number) => ({ number, reason: unreadable.get(number) })),
    };
  }

  return { readPrimary, candidateNumbers, readCandidates };
}

module.exports = { createSources };
