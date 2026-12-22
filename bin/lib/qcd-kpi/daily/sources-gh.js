"use strict";
// gh / git backed daily series of ./sources.js (#3328 S8). Each fetcher takes (q, {from, to}) where q is the
// memoized query helper of makeQuery and answers Map<day, value> for the days it has data on; ./sources.js fills
// the other days of the range. A gh or git failure rejects.
const { localDay, dayShift, dayEndMs } = require("./day");
const { repoStartDay } = require("./backfill");
const GH = require("../sources/gh-issues");
const MR = require("../sources/merge-review");
const { prRatio } = require("../sources/test-code-ratio");
const { parseExtensions } = require("../../../../hooks/lib/comment-block-scan");

const H = 3600 * 1000;
const LIMIT = "1000";
// A search piece spans PIECE_DAYS days plus one margin day on each end (merged: qualifiers are UTC days), so
// one call never names a range wider than 30 days.
const PIECE_DAYS = 28;
const LEDGER = "tests/test-debt-ledger.tsv";
const PR_FIELDS = "number,title,mergedAt,closingIssuesReferences";

const pagesOf = (out) => (Array.isArray(out) ? out : [out]);
const inRange = (day, r) => day !== null && day >= r.from && day <= r.to;

// pieces(from, to) -> [[a, b], ...] covering from..to, each PIECE_DAYS days at most.
function pieces(from, to) {
  const out = [];
  for (let a = from; a <= to; a = dayShift(a, PIECE_DAYS)) {
    const b = dayShift(a, PIECE_DAYS - 1);
    out.push([a, b < to ? b : to]);
  }
  return out;
}

// makeQuery(ctx) -> the memoized gh / git calls one seriesList shares, so two series of one source ask once.
function makeQuery(ctx) {
  const memo = new Map();
  const call = (tool, args) => {
    const key = `${tool}\0${args.join("\0")}`;
    if (!memo.has(key)) {
      const p = Promise.resolve().then(() => ctx[tool](args)).then(String);
      p.catch(() => memo.delete(key));
      memo.set(key, p);
    }
    return memo.get(key);
  };
  const ghJson = async (args) => JSON.parse(await call("gh", args));
  const q = { ctx, call, ghJson, gh: (args) => call("gh", args) };
  q.primary = async () => String((await ghJson(["repo", "view", "--json", "nameWithOwner"])).nameWithOwner || "").toLowerCase();
  // merged(r, fields) -> the PRs merged on a local day of r, searched piece by piece.
  q.merged = async (r, fields = PR_FIELDS) => {
    const seen = new Map();
    for (const [a, b] of pieces(r.from, r.to)) {
      const prs = await ghJson(["pr", "list", "--state", "merged", "--search", `merged:${dayShift(a, -1)}..${dayShift(b, 1)}`, "--limit", LIMIT, "--json", fields]);
      for (const p of prs) if (p.mergedAt && inRange(localDay(p.mergedAt), { from: a, to: b })) seen.set(p.number, p);
    }
    return [...seen.values()];
  };
  return q;
}

function countBy(items, dayOf, r) {
  const m = new Map();
  for (const it of items) {
    const d = dayOf(it);
    if (inRange(d, r)) m.set(d, (m.get(d) || 0) + 1);
  }
  return m;
}
function medianBy(pairs) {
  const by = new Map();
  for (const [d, v] of pairs) by.set(d, (by.get(d) || []).concat(v));
  return new Map([...by].map(([d, vs]) => [d, GH.median(vs)]));
}

const allIssues = (q) => q.ghJson(["issue", "list", "--state", "all", "--limit", "10000", "--json", "number,createdAt,closedAt"]);
const issuesOpened = async (q, r) => countBy(await allIssues(q), (i) => localDay(i.createdAt), r);
const issuesClosed = async (q, r) => countBy((await allIssues(q)).filter((i) => i.closedAt), (i) => localDay(i.closedAt), r);

// Q-CFR: a merged PR is a fix on its merge day when an earlier merged PR shares one of its closing issues.
async function fixPrs(q, r) {
  const primary = await q.primary();
  // From the repo start, so a day reads the same value whatever range it is fetched in.
  const prs = await q.merged({ from: repoStartDay(q.ctx.git), to: r.to });
  const keys = (p) => (p.closingIssuesReferences || []).map((i) => GH.refKey(i, primary));
  const fixes = prs.filter((p) => {
    const at = Date.parse(p.mergedAt);
    return keys(p).some((k) => prs.some((o) => o.number !== p.number && Date.parse(o.mergedAt) < at && keys(o).includes(k)));
  });
  return countBy(fixes, (p) => localDay(p.mergedAt), r);
}

const REOPEN_QUERY = `query($owner: String!, $name: String!, $since: DateTime!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $endCursor, filterBy: {since: $since}) {
      nodes { timelineItems(itemTypes: [REOPENED_EVENT], first: 50) { nodes { __typename ... on ReopenedEvent { createdAt } } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;
// Q-ROP: the ReopenedEvents of each day; an issue reopened on day d was updated on or after d.
async function reopens(q, r) {
  const out = await q.ghJson(["api", "graphql", "--paginate", "--slurp", "-f", `query=${REOPEN_QUERY}`, "-F", "owner={owner}", "-F", "name={repo}",
    "-f", `since=${new Date(dayEndMs(dayShift(r.from, -1))).toISOString()}`]);
  const nodes = pagesOf(out).flatMap((p) => (((p.data || {}).repository || {}).issues || {}).nodes || []);
  const events = nodes.flatMap((i) => ((i.timelineItems || {}).nodes || []).filter((e) => e.__typename === "ReopenedEvent"));
  return countBy(events, (e) => localDay(e.createdAt), r);
}

// Q-ORC: the merges of each day whose sessions left a MEDIUM-or-higher concern open (0 on a day without one).
async function openConcernMerges(q, r) {
  const primary = await q.primary();
  const bySession = MR.sessionsByIssue(q.ctx.roots, primary);
  const hit = (await q.merged(r)).filter((p) => {
    const sids = [...new Set((p.closingIssuesReferences || []).flatMap((i) => bySession.get(GH.refKey(i, primary)) || []))];
    return sids.some((s) => MR.openRank(q.ctx.roots, s) >= MR.RANK.MEDIUM);
  });
  return countBy(hit, (p) => localDay(p.mergedAt), r);
}

// D-TTR: per day of the fix merge, the median hours from an incident issue's creation to that merge.
async function incidentHours(q, r) {
  const issues = await q.ghJson(["issue", "list", "--state", "closed", "--label", "type:incident", "--limit", LIMIT,
    "--json", "number,createdAt,closedAt,closedByPullRequestsReferences"]);
  let byNumber = null;
  const pairs = [];
  for (const i of issues) {
    const refs = i.closedByPullRequestsReferences || [];
    if (refs.some((x) => !x.mergedAt) && !byNumber) byNumber = new Map((await q.merged(r)).map((p) => [p.number, p.mergedAt]));
    const ms = refs.map((x) => Date.parse(x.mergedAt || (byNumber && byNumber.get(x.number)) || "")).filter(Number.isFinite);
    if (!ms.length) continue;
    const at = Math.min(...ms);
    if (inRange(localDay(at), r)) pairs.push([localDay(at), (at - Date.parse(i.createdAt)) / H]);
  }
  return medianBy(pairs);
}

const LEAD_QUERY = `query($q: String!, $endCursor: String) {
  search(type: ISSUE, query: $q, first: 100, after: $endCursor) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number mergedAt commits(first: 100) { ${GH.COMMIT_CONN} } } }
  }
}`;
// D-CLT: per merge day, the median hours from a PR's first commit to its merge.
async function leadHours(q, r) {
  const primary = await q.primary();
  const pairs = [];
  for (const [a, b] of pieces(r.from, r.to)) {
    const out = await q.ghJson(["api", "graphql", "--paginate", "--slurp", "-f", `query=${LEAD_QUERY}`,
      "-f", `q=repo:${primary} is:pr is:merged merged:${dayShift(a, -1)}..${dayShift(b, 1)}`]);
    for (const p of pagesOf(out).flatMap((x) => ((x.data || {}).search || {}).nodes || [])) {
      const d = p && p.mergedAt ? localDay(p.mergedAt) : null;
      if (!inRange(d, { from: a, to: b })) continue;
      const firsts = (await GH.prCommitDates({ gh: q.gh }, primary, p)).map((c) => Date.parse(c.authoredDate || c.committedDate)).filter(Number.isFinite);
      if (firsts.length) pairs.push([d, (Date.parse(p.mergedAt) - Math.min(...firsts)) / H]);
    }
  }
  return medianBy(pairs);
}

// C-TCR: per merge day, the median test/code added-line ratio of the PRs adding a code line.
async function testCodeRatio(q, r) {
  const ext = parseExtensions((q.ctx.env || {}).CODE_FILE_EXTENSIONS || process.env.CODE_FILE_EXTENSIONS);
  const pairs = (await q.merged(r, "number,mergedAt,files")).map((p) => [localDay(p.mergedAt), prRatio(p, ext)]).filter(([, v]) => v !== null);
  return medianBy(pairs);
}

// The merged-PR note series: [{number, title}] per merge day.
async function mergedNotes(q, r) {
  const m = new Map();
  for (const p of (await q.merged(r)).sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))) {
    const d = localDay(p.mergedAt);
    m.set(d, (m.get(d) || []).concat({ number: p.number, title: p.title || "" }));
  }
  return m;
}

// ledgerCommits(q) -> [{sha, ms}] of the test-debt ledger's history, oldest first.
async function ledgerCommits(q) {
  const text = await q.call("git", ["log", "origin/main", "--format=%H%x09%cI", "--", LEDGER]);
  return text.split(/\r?\n/).filter(Boolean).map((l) => l.split("\t")).map(([sha, at]) => ({ sha, ms: Date.parse(at) }))
    .filter((c) => c.sha && Number.isFinite(c.ms)).sort((a, b) => a.ms - b.ms);
}
async function xfailPaths(q, sha) {
  const paths = new Set();
  for (const line of (await q.call("git", ["show", `${sha}:${LEDGER}`])).split(/\r?\n/)) {
    const cols = line.split("\t");
    if (!line.startsWith("#") && cols[0] === "xfail" && cols[2]) paths.add(cols[2]);
  }
  return paths;
}
// Q-XFD: per day with a ledger commit, the xfail paths added (side "in") or removed ("out") between the previous
// day's last snapshot and that day's last one.
async function xfailDelta(q, r, side) {
  const commits = await ledgerCommits(q);
  const at = async (ms) => {
    const c = commits.filter((x) => x.ms < ms).pop();
    return c ? xfailPaths(q, c.sha) : new Set();
  };
  const m = new Map();
  for (const d of [...new Set(commits.map((c) => localDay(c.ms)))].filter((x) => inRange(x, r))) {
    const before = await at(dayEndMs(dayShift(d, -1)));
    const after = await at(dayEndMs(d));
    const [a, b] = side === "in" ? [after, before] : [before, after];
    m.set(d, [...a].filter((p) => !b.has(p)).length);
  }
  return m;
}
async function ledgerStart(q) {
  const first = (await ledgerCommits(q))[0];
  return first ? localDay(first.ms) : null;
}

module.exports = { makeQuery, pieces, issuesOpened, issuesClosed, fixPrs, reopens, openConcernMerges, incidentHours, leadHours,
  testCodeRatio, mergedNotes, xfailDelta, ledgerStart };
