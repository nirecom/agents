"use strict";
// Realistic gh stub of tests/bin/feature-3228-qcd-kpi-sources.js (#3228). No case markers. Each answer has the JSON
// shape gh 2.x prints: `--json a,b` keeps only the named fields and rejects a field gh does not know; references are
// {id, number, repository: {id, name, owner: {id, login}}, url} (closedByPullRequestsReferences carries no mergedAt);
// commits are {authoredDate, authors, committedDate, messageBody, messageHeadline, oid}. `api graphql --paginate`
// pages only when the query declares $endCursor and selects pageInfo {hasNextPage endCursor}; without --slurp the
// pages print as concatenated objects (not one JSON value), with --slurp as one array of page objects.
// #3228 p3: timelineItems is a union, so a query selecting createdAt outside `... on ReopenedEvent { }` fails as the
// GitHub API does. A PR search (`... on PullRequest`) pages PRs and, inside each PR, commits 100 at a time
// (commits {pageInfo, nodes {commit {authoredDate committedDate}}}); `pullRequest(number:)` pages one PR's commits,
// starting at an `endCursor=c<offset>` arg when one is given.

const REPO = "example-owner/agents";
const PAGE = 2;
const PR_PAGE = 100;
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

// ghPr(n, {mergedAt, closes: [number | {number, repo}], commitDates: [iso], repo})
function ghPr(n, o = {}) {
  const closes = (o.closes || []).map((c) => refOf(c, "issues"));
  const commits = (o.commitDates || []).map((d, i) => ({ authoredDate: d, committedDate: d, messageBody: "", messageHeadline: `c${i}`,
    oid: `0000${n}${i}`, authors: [{ email: "dev@example.com", id: "U_dev", login: "dev", name: "Dev" }] }));
  return { id: `PR_k${n}`, number: n, title: `fixture pr ${n}`, state: o.mergedAt ? "MERGED" : "OPEN", mergedAt: o.mergedAt || null,
    closed: !!o.mergedAt, url: `https://github.com/${REPO}/pull/${n}`, closingIssuesReferences: closes, commits,
    commitDates: o.commitDates || [], repo: o.repo || REPO };
}

const argOf = (a, flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : null; };
const fieldArgs = (a, prefix) => a.filter((x, i) => i > 0 && (a[i - 1] === "-f" || a[i - 1] === "-F") && x.startsWith(prefix));

function pick(items, a, known) {
  const fields = String(argOf(a, "--json") || "").split(",").filter(Boolean);
  for (const f of fields) if (!known.has(f)) throw new Error(`Unknown JSON field: "${f}"`);
  return items.map((it) => Object.fromEntries(fields.map((f) => [f, it[f] === undefined ? null : it[f]])));
}

const reopenNodes = (i) => i.reopenedAt.map((createdAt) => ({ __typename: "ReopenedEvent", createdAt }));

const REOPEN_FRAGMENT = /nodes\s*\{\s*__typename\s+\.\.\.\s*on\s+ReopenedEvent\s*\{\s*createdAt\s*\}\s*\}/;

// braceBody(s, from) -> the text inside the first balanced { } at or after from.
function braceBody(s, from) {
  const i = s.indexOf("{", from);
  if (i < 0) return "";
  for (let j = i, d = 0; j < s.length; j++) {
    if (s[j] === "{") d++;
    else if (s[j] === "}" && --d === 0) return s.slice(i + 1, j);
  }
  return s.slice(i + 1);
}
// bareOnUnion(query) -> true when a timelineItems selection, its inline fragments taken out, still names createdAt.
function bareOnUnion(query) {
  for (let at = query.indexOf("timelineItems"); at >= 0; at = query.indexOf("timelineItems", at + 1)) {
    let body = braceBody(query, at);
    for (let m = /\.\.\.\s*on\s+\w+\s*\{/.exec(body); m; m = /\.\.\.\s*on\s+\w+\s*\{/.exec(body)) {
      const inner = braceBody(body, m.index);
      body = body.slice(0, m.index) + body.slice(m.index + m[0].length + inner.length + 1);
    }
    if (/\bcreatedAt\b/.test(body)) return true;
  }
  return false;
}
const canPageOf = (a, query) => a.includes("--paginate") && query.includes("$endCursor") && /pageInfo\s*\{[^}]*hasNextPage[^}]*endCursor/.test(query);
const startOf = (a) => { const c = fieldArgs(a, "endCursor=")[0]; return c ? Number(c.slice("endCursor=c".length)) || 0 : 0; };

// pagesOf(a, query, total, start, build(from, more, cursor)) -> stdout of one page, concatenated pages, or a slurped array.
function pagesOf(a, query, total, start, build) {
  const pages = [];
  for (let s = start; s === start || (canPageOf(a, query) && s < total); s += PR_PAGE) {
    const more = s + PR_PAGE < total;
    pages.push(build(s, more, more ? `c${s + PR_PAGE}` : null));
  }
  if (!a.includes("--paginate")) return JSON.stringify(pages[0]);
  return a.includes("--slurp") ? JSON.stringify(pages) : pages.map((p) => JSON.stringify(p)).join("");
}

function commitConn(p, from) {
  const more = from + PR_PAGE < p.commitDates.length;
  return { pageInfo: { hasNextPage: more, endCursor: more ? `c${from + PR_PAGE}` : null },
    nodes: p.commitDates.slice(from, from + PR_PAGE).map((d) => ({ commit: { authoredDate: d, committedDate: d } })) };
}

function prGraphql(a, query, prs) {
  if (/pullRequest\s*\(/.test(query)) {
    const num = Number((fieldArgs(a, "number=")[0] || "").slice("number=".length));
    const p = prs.find((x) => x.number === num);
    return pagesOf(a, query, p ? p.commitDates.length : 0, startOf(a), (s) => ({ data: { repository: { pullRequest: p ? { number: p.number, commits: commitConn(p, s) } : null } } }));
  }
  // The search honors the `-f q=` terms it is given (repo:, is:merged, merged:>=<date>); a term left out filters nothing.
  const q = (fieldArgs(a, "q=")[0] || "").slice("q=".length);
  const repo = (/(?:^|\s)repo:(\S+)/.exec(q) || [])[1];
  const since = (/(?:^|\s)merged:>=(\S+)/.exec(q) || [])[1];
  const merged = prs.filter((p) => (!/(?:^|\s)is:merged\b/.test(q) || p.mergedAt) && (!repo || p.repo === repo)
    && (!since || (p.mergedAt && Date.parse(p.mergedAt) >= Date.parse(since))));
  return pagesOf(a, query, merged.length, startOf(a), (s, more, cursor) => ({ data: { search: { pageInfo: { hasNextPage: more, endCursor: cursor },
    nodes: merged.slice(s, s + PR_PAGE).map((p) => ({ number: p.number, mergedAt: p.mergedAt, commits: commitConn(p, 0) })) } } }));
}

function graphql(a, issues, prs = []) {
  const query = (fieldArgs(a, "query=")[0] || "").slice("query=".length);
  if (query.includes("timelineItems") && (!REOPEN_FRAGMENT.test(query) || bareOnUnion(query))) {
    throw new Error("GraphQL: Selections can't be made directly on unions (see selections on ReopenedEvent) (fixture)");
  }
  if (/on\s+PullRequest|pullRequest\s*\(/.test(query)) return prGraphql(a, query, prs);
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
    if (a[0] === "api" && a[1] === "graphql") return graphql(a, issues, prs);
    throw new Error(`gh fixture: unhandled ${a.join(" ")}`);
  };
  fn.calls = [];
  return fn;
}

module.exports = { REPO, PAGE, PR_PAGE, REOPEN_FRAGMENT, bareOnUnion, ghIssue, ghPr, realGh };
