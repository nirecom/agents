"use strict";
// gh-backed QCD-KPI sources: D-OIS open issues, Q-CFR merged PRs that needed a fix (candidates), Q-ROP reopen rate,
// D-TTR incident lead time, D-CLT PR lead time. ctx.gh(args) returns stdout; date filtering happens here.

const H = 3600 * 1000;
const D = 24 * H;
const LIMIT = "1000";

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const nowMs = (ctx) => new Date(ctx.now).getTime();
const fromMs = (ctx) => nowMs(ctx) - ((ctx.window && ctx.window.days) || 0) * D;
const inWindow = (ctx, iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) && t >= fromMs(ctx) && t <= nowMs(ctx);
};
const since = (ctx) => new Date(fromMs(ctx)).toISOString().slice(0, 10);
const ghJson = async (ctx, args) => JSON.parse(await ctx.gh(args));
const fail = (e) => ({ unmeasured: `gh failed: ${String((e && e.message) || e).split("\n")[0]}` });

// The measured repo as lower-case "owner/name"; references are matched on repo and number, never number alone.
async function primaryRepo(ctx) {
  const primary = String((await ghJson(ctx, ["repo", "view", "--json", "nameWithOwner"])).nameWithOwner || "").toLowerCase();
  if (!primary.includes("/")) throw new Error("gh repo view returned no nameWithOwner");
  return primary;
}

// A gh reference's repo ({number, repository: {name, owner: {login}}}); none means the measured repo.
function refRepo(ref, primary) {
  const r = ref.repository;
  return r && r.name && r.owner && r.owner.login ? `${r.owner.login}/${r.name}`.toLowerCase() : primary;
}
const refKey = (ref, primary) => `${refRepo(ref, primary)}#${ref.number}`;

async function mergedPrs(ctx, fields) {
  const prs = await ghJson(ctx, ["pr", "list", "--state", "merged", "--search", `merged:>=${since(ctx)}`, "--limit", LIMIT, "--json", fields]);
  return prs.filter((p) => p.mergedAt && Date.parse(p.mergedAt) <= nowMs(ctx));
}

async function openIssues(ctx) {
  try {
    return { value: (await ghJson(ctx, ["issue", "list", "--state", "open", "--limit", "10000", "--json", "number"])).length };
  } catch (e) { return fail(e); }
}

const CLOSED_ISSUES_QUERY = `query($owner: String!, $name: String!, $since: DateTime!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(states: CLOSED, first: 100, after: $endCursor, filterBy: {since: $since}) {
      nodes { number closedAt timelineItems(itemTypes: [REOPENED_EVENT], first: 1) { nodes { __typename ... on ReopenedEvent { createdAt } } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

async function reopenRate(ctx) {
  let pages;
  try {
    const out = await ghJson(ctx, ["api", "graphql", "--paginate", "--slurp", "-f", `query=${CLOSED_ISSUES_QUERY}`,
      "-F", "owner={owner}", "-F", "name={repo}", "-f", `since=${new Date(fromMs(ctx)).toISOString()}`]);
    pages = Array.isArray(out) ? out : [out];
  } catch (e) { return fail(e); }
  const nodes = pages.flatMap((p) => (((p.data || {}).repository || {}).issues || {}).nodes || []);
  const closed = nodes.filter((i) => inWindow(ctx, i.closedAt));
  if (closed.length === 0) return { empty: "no issue closed in the window" };
  const reopened = closed.filter((i) => ((i.timelineItems || {}).nodes || []).some((n) => n.__typename === "ReopenedEvent"));
  return { value: (100 * reopened.length) / closed.length };
}

const ISSUE_REOPEN_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) { number timelineItems(itemTypes: [REOPENED_EVENT], first: 50) { nodes { __typename ... on ReopenedEvent { createdAt } } } }
  }
}`;

// reopenTimes(ctx, "owner/name#number") -> the ReopenedEvent times of that issue, asked of its own repo.
async function reopenTimes(ctx, key) {
  const [repo, n] = key.split("#");
  const [owner, name] = repo.split("/");
  const out = await ghJson(ctx, ["api", "graphql", "-f", `query=${ISSUE_REOPEN_QUERY}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${n}`]);
  const issue = ((out.data || {}).repository || {}).issue || {};
  return ((issue.timelineItems || {}).nodes || []).filter((x) => x.__typename === "ReopenedEvent").map((x) => Date.parse(x.createdAt));
}

// Q-CFR candidates: a later merged PR to the same closing issue (repo and number), or a reopen of that issue after the merge.
async function prRework(ctx) {
  try {
    const prs = await mergedPrs(ctx, "number,mergedAt,closingIssuesReferences");
    const inside = prs.filter((p) => inWindow(ctx, p.mergedAt));
    if (inside.length === 0) return { empty: "no PR merged in the window" };
    const primary = await primaryRepo(ctx);
    const issuesOf = (p) => (p.closingIssuesReferences || []).map((i) => refKey(i, primary));
    const reopens = new Map();
    for (const n of new Set(inside.flatMap(issuesOf))) reopens.set(n, await reopenTimes(ctx, n));
    const hit = inside.filter((p) => {
      const at = Date.parse(p.mergedAt);
      return issuesOf(p).some((n) => prs.some((q) => q.number !== p.number && Date.parse(q.mergedAt) > at && issuesOf(q).includes(n))
        || reopens.get(n).some((t) => t > at));
    });
    return { value: (100 * hit.length) / inside.length };
  } catch (e) { return fail(e); }
}

async function incidentLeadTime(ctx) {
  try {
    const issues = await ghJson(ctx, ["issue", "list", "--state", "closed", "--label", "type:incident", "--limit", LIMIT,
      "--json", "number,createdAt,closedAt,closedByPullRequestsReferences"]);
    const primary = await primaryRepo(ctx);
    const mergedAt = new Map((await mergedPrs(ctx, "number,mergedAt")).map((p) => [`${primary}#${p.number}`, p.mergedAt]));
    const hours = [];
    for (const i of issues) {
      const ms = (i.closedByPullRequestsReferences || []).map((r) => r.mergedAt || mergedAt.get(refKey(r, primary))).filter((m) => inWindow(ctx, m));
      if (ms.length) hours.push((Math.min(...ms.map(Date.parse)) - Date.parse(i.createdAt)) / H);
    }
    return hours.length ? { value: median(hours) } : { empty: "no incident closed by a PR merged in the window" };
  } catch (e) { return fail(e); }
}

const COMMIT_CONN = "pageInfo { hasNextPage endCursor } nodes { commit { authoredDate committedDate } }";
// The search's pageInfo precedes its nodes: gh --paginate follows the first pageInfo in the response.
const MERGED_PR_SEARCH_QUERY = `query($q: String!, $endCursor: String) {
  search(type: ISSUE, query: $q, first: 100, after: $endCursor) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number mergedAt commits(first: 100) { ${COMMIT_CONN} } } }
  }
}`;
const PR_COMMITS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { commits(first: 100, after: $endCursor) { ${COMMIT_CONN} } }
  }
}`;
const pagesOf = (out) => (Array.isArray(out) ? out : [out]);

// prCommitDates(ctx, primary, pr) -> every commit {authoredDate, committedDate} of pr; pages past the first 100.
async function prCommitDates(ctx, primary, pr) {
  const conn = pr.commits || {};
  const commits = (conn.nodes || []).map((n) => n.commit || {});
  if (!(conn.pageInfo && conn.pageInfo.hasNextPage)) return commits;
  const [owner, name] = primary.split("/");
  const out = await ghJson(ctx, ["api", "graphql", "--paginate", "--slurp", "-f", `query=${PR_COMMITS_QUERY}`,
    "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${pr.number}`, "-f", `endCursor=${conn.pageInfo.endCursor}`]);
  for (const p of pagesOf(out)) {
    const rest = ((((p.data || {}).repository || {}).pullRequest || {}).commits || {}).nodes || [];
    commits.push(...rest.map((n) => n.commit || {}));
  }
  return commits;
}

// D-CLT asks a graphql search, not `gh pr list --json commits`: that field set carries authors, which costs nodes.
async function prLeadTime(ctx) {
  try {
    const primary = await primaryRepo(ctx);
    const out = await ghJson(ctx, ["api", "graphql", "--paginate", "--slurp", "-f", `query=${MERGED_PR_SEARCH_QUERY}`,
      "-f", `q=repo:${primary} is:pr is:merged merged:>=${since(ctx)}`]);
    const prs = pagesOf(out).flatMap((p) => ((p.data || {}).search || {}).nodes || [])
      .filter((p) => p && p.mergedAt).slice(0, Number(LIMIT));
    const hours = [];
    for (const p of prs.filter((x) => inWindow(ctx, x.mergedAt))) {
      const firsts = (await prCommitDates(ctx, primary, p)).map((c) => Date.parse(c.authoredDate || c.committedDate)).filter(Number.isFinite);
      if (firsts.length) hours.push((Date.parse(p.mergedAt) - Math.min(...firsts)) / H);
    }
    return hours.length ? { value: median(hours) } : { empty: "no PR merged in the window" };
  } catch (e) { return fail(e); }
}

module.exports = { openIssues, reopenRate, prRework, incidentLeadTime, prLeadTime, mergedPrs, inWindow, primaryRepo, refRepo, refKey, prCommitDates, median, COMMIT_CONN };
