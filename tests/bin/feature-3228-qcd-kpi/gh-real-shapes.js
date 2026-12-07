"use strict";
// Realistic gh stub of tests/bin/feature-3228-qcd-kpi-sources.js (#3228). No case markers. Each answer has the JSON
// shape gh 2.x prints: `--json a,b` keeps only the named fields and rejects a field gh does not know; references are
// {id, number, repository: {id, name, owner: {id, login}}, url} (closedByPullRequestsReferences carries no mergedAt);
// commits are {authoredDate, authors, committedDate, messageBody, messageHeadline, oid}. `api graphql --paginate`
// pages only when the query declares $endCursor and selects pageInfo {hasNextPage endCursor}; without --slurp the
// pages print as concatenated objects (not one JSON value), with --slurp as one array of page objects.

const REPO = "example-owner/agents";
const PAGE = 2;
const ISSUE_FIELDS = new Set(["assignees", "author", "body", "closed", "closedAt", "closedByPullRequestsReferences", "comments",
  "createdAt", "id", "isPinned", "labels", "milestone", "number", "projectCards", "projectItems", "reactionGroups", "state",
  "stateReason", "title", "updatedAt", "url"]);
const PR_FIELDS = new Set(["additions", "assignees", "author", "baseRefName", "body", "changedFiles", "closed", "closedAt",
  "closingIssuesReferences", "comments", "commits", "createdAt", "deletions", "files", "headRefName", "id", "isDraft", "labels",
  "mergeCommit", "mergedAt", "mergedBy", "number", "state", "title", "updatedAt", "url"]);
const REPO_FIELDS = new Set(["name", "nameWithOwner", "owner", "url"]);

function ref(number, kind, repo = REPO) {
  const [login, name] = repo.split("/");
  return { id: `${kind === "pull" ? "PR" : "I"}_k${number}`, number, url: `https://github.com/${repo}/${kind}/${number}`,
    repository: { id: `R_${name}`, name, owner: { id: `U_${login}`, login } } };
}

const refOf = (c, kind) => (typeof c === "number" ? ref(c, kind) : ref(c.number, kind, c.repo));

// ghIssue(n, {state, createdAt, closedAt, labels, closedBy: [number | {number, repo}], reopenedAt: [iso]})
function ghIssue(n, o = {}) {
  return { id: `I_k${n}`, number: n, title: `fixture issue ${n}`, state: o.state || "OPEN", createdAt: o.createdAt,
    closedAt: o.closedAt || null, closed: (o.state || "OPEN") === "CLOSED", url: `https://github.com/${REPO}/issues/${n}`,
    labels: (o.labels || []).map((name) => ({ id: `LA_${name}`, name, description: "", color: "ededed" })),
    stateReason: o.state === "CLOSED" ? "COMPLETED" : "", closedByPullRequestsReferences: (o.closedBy || []).map((p) => refOf(p, "pull")),
    reopenedAt: o.reopenedAt || [] };
}

// ghPr(n, {mergedAt, closes: [number | {number, repo}], commitDates: [iso]})
function ghPr(n, o = {}) {
  const closes = (o.closes || []).map((c) => refOf(c, "issues"));
  const commits = (o.commitDates || []).map((d, i) => ({ authoredDate: d, committedDate: d, messageBody: "", messageHeadline: `c${i}`,
    oid: `0000${n}${i}`, authors: [{ email: "dev@example.com", id: "U_dev", login: "dev", name: "Dev" }] }));
  return { id: `PR_k${n}`, number: n, title: `fixture pr ${n}`, state: o.mergedAt ? "MERGED" : "OPEN", mergedAt: o.mergedAt || null,
    closed: !!o.mergedAt, url: `https://github.com/${REPO}/pull/${n}`, closingIssuesReferences: closes, commits };
}

const argOf = (a, flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : null; };
const fieldArgs = (a, prefix) => a.filter((x, i) => i > 0 && (a[i - 1] === "-f" || a[i - 1] === "-F") && x.startsWith(prefix));

function pick(items, a, known) {
  const fields = String(argOf(a, "--json") || "").split(",").filter(Boolean);
  for (const f of fields) if (!known.has(f)) throw new Error(`Unknown JSON field: "${f}"`);
  return items.map((it) => Object.fromEntries(fields.map((f) => [f, it[f] === undefined ? null : it[f]])));
}

const reopenNodes = (i) => i.reopenedAt.map((createdAt) => ({ __typename: "ReopenedEvent", createdAt }));

function graphql(a, issues) {
  const query = (fieldArgs(a, "query=")[0] || "").slice("query=".length);
  const num = fieldArgs(a, "number=")[0];
  if (num) {
    const i = issues.find((x) => x.number === Number(num.slice("number=".length)));
    return JSON.stringify({ data: { repository: { issue: i ? { number: i.number, timelineItems: { nodes: reopenNodes(i) } } : null } } });
  }
  const closed = issues.filter((i) => i.state === "CLOSED")
    .map((i) => ({ number: i.number, closedAt: i.closedAt, timelineItems: { nodes: reopenNodes(i).slice(0, 1) } }));
  const canPage = a.includes("--paginate") && query.includes("$endCursor") && /pageInfo\s*\{[^}]*hasNextPage[^}]*endCursor/.test(query);
  const pages = [];
  for (let s = 0; s === 0 || (canPage && s < closed.length); s += PAGE) {
    const more = s + PAGE < closed.length;
    pages.push({ data: { repository: { issues: { nodes: closed.slice(s, s + PAGE), pageInfo: { hasNextPage: more, endCursor: more ? `cur${s + PAGE}` : null } } } } });
  }
  if (!a.includes("--paginate")) return JSON.stringify(pages[0]);
  return a.includes("--slurp") ? JSON.stringify(pages) : pages.map((p) => JSON.stringify(p)).join("");
}

// realGh({issues, prs}) -> fn(args) returning stdout; fn.calls keeps every args array.
function realGh(data = {}) {
  const issues = data.issues || [];
  const prs = data.prs || [];
  const fn = (args) => {
    const a = args.map(String);
    fn.calls.push(a);
    const state = argOf(a, "--state") || "open";
    const label = argOf(a, "--label");
    const limit = Number(argOf(a, "--limit") || 30);
    if (a[0] === "repo" && a[1] === "view") {
      return JSON.stringify(pick([{ name: "agents", nameWithOwner: REPO, owner: { id: "U_example-owner", login: "example-owner" }, url: `https://github.com/${REPO}` }], a, REPO_FIELDS)[0]);
    }
    if (a[0] === "issue" && a[1] === "list") {
      const hit = issues.filter((i) => (state === "all" || i.state.toLowerCase() === state) && (!label || i.labels.some((l) => l.name === label)));
      return JSON.stringify(pick(hit.slice(0, limit), a, ISSUE_FIELDS));
    }
    if (a[0] === "pr" && a[1] === "list") {
      const hit = prs.filter((p) => state === "all" || (state === "merged" ? !!p.mergedAt : !p.mergedAt));
      return JSON.stringify(pick(hit.slice(0, limit), a, PR_FIELDS));
    }
    if (a[0] === "api" && a[1] === "graphql") return graphql(a, issues);
    throw new Error(`gh fixture: unhandled ${a.join(" ")}`);
  };
  fn.calls = [];
  return fn;
}

module.exports = { REPO, PAGE, ghIssue, ghPr, realGh };
