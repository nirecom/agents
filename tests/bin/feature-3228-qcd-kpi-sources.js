"use strict";
// Tests: bin/lib/qcd-kpi/sources/registry.js, bin/lib/qcd-kpi/sources/gh-issues.js, bin/lib/qcd-kpi/sources/test-debt.js, bin/lib/qcd-kpi/sources/merge-review.js, bin/lib/qcd-kpi/sources/user-waits.js, bin/lib/qcd-kpi/sources/token-share.js, bin/lib/qcd-kpi/sources/step-reentry.js
// Tags: TL1, scope:issue-specific, qcd-kpi, issue-3228, issue-3328, sources, gh-stub, concern-ledger, step-durations, audit-freshness
// #3228 S5 (detail plan): each v1 row's source, reached through the registry ({<name>: {measure(ctx)}}), is
// called with ctx {now, window, formula, gh(args)->stdout, git(args)->stdout, roots}; it returns
// {value, components?, reason?} or {unmeasured: reason}. Ratio KPIs (Q3, Q5, C1) answer in percent (v1 unit "%").
// Adapters filter by date themselves; the gh stub (sources-world.js) honors only --state and --label.
// gh-real-shapes.js stands in for gh with its real JSON field names, nesting and GraphQL paging (case
// gh-real-json-shapes); the hand-made stub stays for the logic cases.
// TL3 gap: live gh / git and real transcripts are not exercised — fixtures stand in for them.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const restore = isolate();
const W = require("./feature-3228-qcd-kpi/sources-world");
const F = require("./feature-3228-qcd-kpi/fixture");
const G = require("./feature-3228-qcd-kpi/gh-real-shapes");

after(() => { restore(); W.cleanup(); });
beforeEach(() => W.reset());
const { NOW, D, H, ago, issue, pr, session } = W;

caseBegin("registry-covers-v1", "bin/lib/qcd-kpi/sources/registry.js");
test("3228 S5: every v1 row's source is a registry entry with a measure function", () => {
  const registry = F.load("bin/lib/qcd-kpi/sources/registry.js");
  for (const id of ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "C1", "C2", "D1"]) {
    const src = registry[W.v1Row(id).source];
    assert.ok(src && typeof src.measure === "function", `${id} -> ${W.v1Row(id).source}`);
  }
});
test("3228 S5: an unknown name is not in the registry", () => {
  assert.strictEqual(F.load("bin/lib/qcd-kpi/sources/registry.js")["no-such-source"], undefined);
});
test("3328 S2: every v3 row's source is a registry entry with a measure function", () => {
  const registry = F.load("bin/lib/qcd-kpi/sources/registry.js");
  const v3 = F.load("bin/lib/qcd-kpi/set.js").loadSet(require("node:path").join(require("node:path").dirname(F.V1), "v3.json"));
  for (const r of v3.kpis) assert.ok(registry[r.source] && typeof registry[r.source].measure === "function", `${r.id} -> ${r.source}`);
});
caseEnd();

caseBegin("gh-issues-q1-q5-q6-d1", "bin/lib/qcd-kpi/sources/gh-issues.js");
test("3228 S5: Q1 counts the open issues", async () => {
  const issues = [issue(1), issue(2), issue(3), issue(4, { state: "CLOSED", closedAt: ago(D) })];
  assert.strictEqual((await W.measure("Q1", { gh: W.gh({ issues }) })).value, 3);
});
test("3228 S5: Q1 -> unmeasured with a reason when gh fails", async () => {
  const r = await W.measure("Q1", { gh: W.gh({ fail: true }) });
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
});
test("3228 S5: Q5 is the share of issues closed in the window that carry a ReopenedEvent", async () => {
  const closed = (n, o = {}) => issue(n, Object.assign({ state: "CLOSED", closedAt: ago(D) }, o));
  const issues = [closed(1, { reopenedAt: [ago(2 * D)] }), closed(2), closed(3), closed(4),
    closed(5, { closedAt: ago((W.v1Row("Q5").window.days + 5) * D), reopenedAt: [ago(60 * D)] }), issue(6)];
  const r = await W.measure("Q5", { gh: W.gh({ issues }) });
  assert.strictEqual(W.v1Row("Q5").unit, "%");
  assert.ok(W.pct(r.value, 0.25), `want 25 (%): ${JSON.stringify(r)}`);
});
test("3228 S5: Q6 is the median hours from an incident issue to the merge of the PR that closed it", async () => {
  const merged = ago(D);
  const created = (h) => new Date(Date.parse(merged) - h * H).toISOString();
  const issues = [10, 30, 50].map((h, i) => issue(11 + i, { state: "CLOSED", closedAt: merged, createdAt: created(h), labelNames: ["type:incident"],
    closedByPullRequestsReferences: [{ number: 21 + i, mergedAt: merged }] }));
  issues.push(issue(14, { state: "CLOSED", closedAt: merged, createdAt: created(1000), closedByPullRequestsReferences: [{ number: 24, mergedAt: merged }] }));
  const prs = [21, 22, 23, 24].map((n, i) => pr(n, { mergedAt: merged, closes: [11 + i] }));
  const r = await W.measure("Q6", { gh: W.gh({ issues, prs }) });
  assert.strictEqual(r.value, 30, JSON.stringify(r));
});
test("3228 S5: D1 is the median hours from a merged PR's first commit to its merge", async () => {
  const merged = ago(D);
  const commit = (h) => ({ oid: `c${h}`, committedDate: new Date(Date.parse(merged) - h * H).toISOString(), authoredDate: new Date(Date.parse(merged) - h * H).toISOString() });
  const prs = [pr(31, { mergedAt: merged, commits: [commit(4), commit(1)] }), pr(32, { mergedAt: merged, commits: [commit(8)] }),
    pr(33, { mergedAt: merged, commits: [commit(2), commit(20)] }), pr(34, { commits: [commit(500)] })];
  const r = await W.measure("D1", { gh: W.gh({ prs }) });
  assert.strictEqual(r.value, 8, JSON.stringify(r));
});
caseEnd();

caseBegin("gh-issues-q3-candidates", "bin/lib/qcd-kpi/sources/gh-issues.js");
test("3228 S5: Q3 counts a later PR to the same issue and a reopen after merge, a PR hit by both once", async () => {
  const t = (d) => ago(d * D);
  const prs = [pr(41, { mergedAt: t(5), closes: [301] }), pr(42, { mergedAt: t(3), closes: [301] }),
    pr(43, { mergedAt: t(5), closes: [302] }), pr(44, { mergedAt: t(5), closes: [303] }),
    pr(45, { mergedAt: t(2), closes: [303] }), pr(46, { mergedAt: t(5), closes: [304] })];
  const issues = [issue(301, { state: "CLOSED", closedAt: t(3) }), issue(302, { state: "CLOSED", closedAt: t(1), reopenedAt: [t(4)] }),
    issue(303, { state: "CLOSED", closedAt: t(2), reopenedAt: [t(4)] }), issue(304, { state: "CLOSED", closedAt: t(5) })];
  const r = await W.measure("Q3", { gh: W.gh({ issues, prs }) });
  assert.strictEqual(W.v1Row("Q3").unit, "%");
  assert.ok(W.pct(r.value, 0.5), `want 50 (%), 3 of 6 merged PRs (41, 43, 44): ${JSON.stringify(r)}`);
});
caseEnd();

caseBegin("test-debt-q2", "bin/lib/qcd-kpi/sources/test-debt.js");
const TSV = ["# test-debt-ledger v1", "xfail\tlocal\ttests/a.sh\tc1\tpinned\tbaseline\t-\t-\t0\t-",
  "xfail\tlocal\ttests/a.sh\tc2\tpinned\tbaseline\t-\t-\t0\t-", "xfail\tlocal\ttests/b.js\tc1\tpinned\tbaseline\t-\t-\t0\t-",
  "xfail\tlocal\ttests/c.sh\tc1\tpinned\tbaseline\t-\t-\t0\t-", "skip\tlocal\ttests/d.sh\tc1\tpinned\tbaseline\t-\t-\t0\t-", ""].join("\n");
// q2Git({fetchFails, showFails}) -> git stub: fetch answers "", show answers TSV; .calls keeps "a b c" strings.
function q2Git(o = {}) {
  const fn = (args) => {
    const a = args.map(String);
    fn.calls.push(a.join(" "));
    if (a[0] === "fetch") { if (o.fetchFails) throw new Error("fatal: unable to access origin"); return ""; }
    if (a[0] === "show") { if (o.showFails) throw new Error("fatal: invalid object name"); return TSV; }
    throw new Error(`git fixture: unhandled ${a.join(" ")}`);
  };
  fn.calls = [];
  return fn;
}
const FETCH = "fetch --quiet origin main";
const SHOW = "show origin/main:tests/test-debt-ledger.tsv";
test("3228 S5: Q2 is the distinct path count of the xfail rows of origin/main's ledger", async () => {
  W.auditRun("node-a", H);
  const git = q2Git();
  const r = await W.measure("Q2", { git });
  assert.strictEqual(r.value, 3, JSON.stringify(r));
  assert.deepStrictEqual(git.calls, [FETCH, SHOW]);
});
test("3228 S5: Q2 -> unmeasured when git show fails", async () => {
  W.auditRun("node-a", H);
  const r = await W.measure("Q2", { git: q2Git({ showFails: true }) });
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
});
caseEnd();

caseBegin("test-debt-q2-audit-freshness", "bin/lib/qcd-kpi/sources/test-debt.js");
// PM (PML2): qcd-kpi runs before audit-test-debt and does not wait for it; Q2 reads the newest last-run under
// RUN_ALL_CACHE_DIR (sources-world.js pins it) and is unmeasured when audit has not completed within 30h.
test("3228 S5: Q2 with no test-debt-audit dir -> unmeasured (no completed run), git never called", async () => {
  const git = q2Git();
  const r = await W.measure("Q2", { git });
  assert.ok(typeof r.unmeasured === "string", JSON.stringify(r));
  assert.match(r.unmeasured, /audit-test-debt/);
  assert.match(r.unmeasured, /no completed run/);
  assert.deepStrictEqual(git.calls, []);
});
test("3228 S5: Q2 with a node dir but no last-run -> unmeasured (no completed run), git never called", async () => {
  W.auditRun("node-a", null);
  const git = q2Git();
  const r = await W.measure("Q2", { git });
  assert.match(String(r.unmeasured), /audit-test-debt/);
  assert.match(String(r.unmeasured), /no completed run/);
  assert.deepStrictEqual(git.calls, []);
});
test("3228 S5: Q2 uses the newest last-run across node dirs (40h-old node, 2h-old node -> measured)", async () => {
  W.auditRun("node-old", 40 * H);
  W.auditRun("node-new", 2 * H);
  const git = q2Git();
  const r = await W.measure("Q2", { git });
  assert.strictEqual(r.value, 3, JSON.stringify(r));
  assert.deepStrictEqual(git.calls, [FETCH, SHOW]);
});
test("3228 S5: Q2 with a last-run exactly 30h old is measured (boundary)", async () => {
  W.auditRun("node-a", 30 * H);
  const r = await W.measure("Q2", { git: q2Git() });
  assert.strictEqual(r.value, 3, JSON.stringify(r));
});
test("3228 S5: Q2 with a last-run 30h + 1 min old -> unmeasured (30h), git never called", async () => {
  W.auditRun("node-a", 30 * H + 60000);
  const git = q2Git();
  const r = await W.measure("Q2", { git });
  assert.match(String(r.unmeasured), /audit-test-debt/);
  assert.match(String(r.unmeasured), /30h/);
  assert.deepStrictEqual(git.calls, []);
});
test("3228 S5: Q2 -> unmeasured (fetch) when git fetch fails, and show is never called", async () => {
  W.auditRun("node-a", H);
  const git = q2Git({ fetchFails: true });
  const r = await W.measure("Q2", { git });
  assert.match(String(r.unmeasured), /fetch/);
  assert.deepStrictEqual(git.calls, [FETCH]);
});
caseEnd();

caseBegin("merge-review-q4", "bin/lib/qcd-kpi/sources/merge-review.js");
// Sessions map closing issues to concern ledgers; any format's ledger counts, only STATE=open rows count.
function q4World() {
  session(1, { issues: [101], ledgers: { "test-review": [["MEDIUM", "open"]] } });
  session(2, { issues: [102], ledgers: { "detail-plan": [["HIGH", "open"]], "test-review": [["MEDIUM", "open"]] } });
  session(3, { issues: [103], ledgers: { "test-review": [["LOW", "open"], ["HIGH", "resolved"]] } });
  session(4, { issues: [108] });
  session(5, { issues: [108], ledgers: { "outline-plan": [["MEDIUM", "open"]] } });
  return [pr(1, { mergedAt: ago(2 * D), closes: [101] }), pr(2, { mergedAt: ago(5 * D), closes: [102] }),
    pr(3, { mergedAt: ago(3 * D), closes: [103] }), pr(4, { mergedAt: ago(D), closes: [999] }),
    pr(5, { mergedAt: ago(D) }), pr(8, { mergedAt: ago(4 * D), closes: [108] })];
}
test("3228 S5: Q4 value counts PRs that left MEDIUM+ open, components.high those that left HIGH open", async () => {
  const r = await W.measure("Q4", { gh: W.gh({ prs: q4World() }) });
  assert.deepStrictEqual([r.unmeasured, r.value, r.components && r.components.high], [undefined, 3, 1], JSON.stringify(r));
});
test("3228 S5: Q4 leaves unmatched PRs out of the value and records unmatched=<n> in reason", async () => {
  const r = await W.measure("Q4", { gh: W.gh({ prs: q4World() }) });
  assert.match(String(r.reason), /unmatched=2\b/);
});
test("3228 S5: Q4 -> unmeasured when no merged PR can be matched to a session", async () => {
  const r = await W.measure("Q4", { gh: W.gh({ prs: [pr(4, { mergedAt: ago(D), closes: [999] }), pr(5, { mergedAt: ago(D) })] }) });
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
});
test("3228 S5: Q4 window is 30 days back from now — a merge 29 days ago counts, 31 days ago does not", async () => {
  session(6, { issues: [106], ledgers: { "test-review": [["MEDIUM", "open"]] } });
  session(7, { issues: [107], ledgers: { "detail-plan": [["HIGH", "open"]] } });
  const prs = [pr(6, { mergedAt: ago(29 * D), closes: [106] }), pr(7, { mergedAt: ago(31 * D), closes: [107] })];
  const r = await W.measure("Q4", { gh: W.gh({ prs }) });
  assert.deepStrictEqual([r.value, r.components && r.components.high], [1, 0], JSON.stringify(r));
});
test("3228 S5: a HIGH left at merge still reads high=1 on the next day's measurement, and HARD stays broken", async () => {
  const prs = q4World();
  const next = new Date(NOW.getTime() + D);
  const r = await W.measure("Q4", { gh: W.gh({ prs }), now: next });
  assert.strictEqual(r.components && r.components.high, 1, JSON.stringify(r));
  const J = F.load("bin/lib/qcd-kpi/judge.js");
  const verdict = J.judge(W.v1Row("Q4"), r, 6, next, { adoptedAt: "2026-12-01", activation: { hard: { met: true } } });
  assert.strictEqual(verdict.hard.breached, true);
});
caseEnd();

caseBegin("merge-review-q4-repo-match", "bin/lib/qcd-kpi/sources/merge-review.js");
test("3228 S5: Q4 matches a closing issue on repo and number — another repo's session with the same number is not counted", async () => {
  session(41, { issues: ["other-owner/tools#101"], ledgers: { "test-review": [["MEDIUM", "open"]] } });
  session(42, { issues: [102], ledgers: { "detail-plan": [["HIGH", "open"]] } });
  session(43, { issues: ["tools#103"], ledgers: { "test-review": [["MEDIUM", "open"]] } });
  const at = ago(D);
  const prs = [G.ghPr(1, { mergedAt: at, closes: [101] }), G.ghPr(2, { mergedAt: at, closes: [102] }),
    G.ghPr(3, { mergedAt: at, closes: [{ number: 101, repo: "other-owner/tools" }] }),
    G.ghPr(4, { mergedAt: at, closes: [{ number: 103, repo: "example-owner/tools" }] }), G.ghPr(5, { mergedAt: at, closes: [103] })];
  const r = await W.measure("Q4", { gh: G.realGh({ prs }) });
  assert.deepStrictEqual([r.value, r.components && r.components.high], [3, 1], JSON.stringify(r));
  assert.match(String(r.reason), /unmatched=2\b/);
});
caseEnd();

caseBegin("gh-issues-q3-q6-repo-match", "bin/lib/qcd-kpi/sources/gh-issues.js");
test("3228 S5: Q3 matches closing issues on repo and number — a later PR to another repo's same-numbered issue is no rework", async () => {
  const t = (d) => ago(d * D);
  const prs = [G.ghPr(41, { mergedAt: t(5), closes: [301] }), G.ghPr(42, { mergedAt: t(3), closes: [{ number: 301, repo: "other-owner/tools" }] }),
    G.ghPr(43, { mergedAt: t(5), closes: [302] }), G.ghPr(44, { mergedAt: t(3), closes: [302] })];
  const issues = [G.ghIssue(301, { state: "CLOSED", closedAt: t(5) }), G.ghIssue(302, { state: "CLOSED", closedAt: t(3) })];
  const gh = G.realGh({ issues, prs });
  const r = await W.measure("Q3", { gh });
  assert.ok(W.pct(r.value, 0.25), `want 25 (%), only PR 43 of 4: ${JSON.stringify(r)}`);
  const reopenAsk = gh.calls.find((a) => a[0] === "api" && a.includes("number=301") && a.includes("owner=other-owner"));
  assert.ok(reopenAsk && reopenAsk.includes("name=tools"), "the other repo's issue is asked of its own repo");
});
test("3228 S5: Q6 takes a merge time only from a PR of the same repo — another repo's same-numbered PR is not used", async () => {
  const merged = ago(D);
  const created = (h) => new Date(Date.parse(merged) - h * H).toISOString();
  const issues = [G.ghIssue(11, { state: "CLOSED", closedAt: merged, createdAt: created(10), labels: ["type:incident"], closedBy: [21] }),
    G.ghIssue(12, { state: "CLOSED", closedAt: merged, createdAt: created(500), labels: ["type:incident"], closedBy: [{ number: 22, repo: "other-owner/tools" }] })];
  const prs = [G.ghPr(21, { mergedAt: merged, closes: [11] }), G.ghPr(22, { mergedAt: merged })];
  const r = await W.measure("Q6", { gh: G.realGh({ issues, prs }) });
  assert.strictEqual(r.value, 10, JSON.stringify(r));
});
caseEnd();

caseBegin("gh-real-json-shapes", "bin/lib/qcd-kpi/sources/gh-issues.js");
// gh-real-shapes.js answers with gh's own field names and nesting, so a source reading a field gh does not
// print (or not requesting it with --json) fails here, unlike the hand-made stub above.
test("3228 S5: Q1 counts open issues from `gh issue list --json number`", async () => {
  const issues = [G.ghIssue(1), G.ghIssue(2), G.ghIssue(3), G.ghIssue(4, { state: "CLOSED", closedAt: ago(D) })];
  assert.strictEqual((await W.measure("Q1", { gh: G.realGh({ issues }) })).value, 3);
});
test("3228 S5: Q1 counts all 75 open issues past gh's default --limit of 30", async () => {
  const issues = Array.from({ length: 75 }, (_, i) => G.ghIssue(i + 1)).concat([G.ghIssue(76, { state: "CLOSED", closedAt: ago(D) })]);
  const gh = G.realGh({ issues });
  assert.strictEqual(JSON.parse(gh(["issue", "list", "--state", "open", "--json", "number"])).length, 30, "the stub caps at 30 without --limit");
  assert.strictEqual((await W.measure("Q1", { gh })).value, 75);
});
test("3228 S5: Q5 reads every page of `gh api graphql --paginate --slurp` (a reopen on the last page counts)", async () => {
  const closed = (n, o = {}) => G.ghIssue(n, Object.assign({ state: "CLOSED", createdAt: ago(9 * D), closedAt: ago(D) }, o));
  const issues = [closed(1), closed(2), closed(3), closed(4), closed(5, { reopenedAt: [ago(2 * D)] }), G.ghIssue(6)];
  const r = await W.measure("Q5", { gh: G.realGh({ issues }) });
  assert.ok(issues.length - 1 > 2 * G.PAGE, "the fixture spans three pages");
  assert.ok(W.pct(r.value, 0.2), `want 20 (%), 1 of 5 across three pages: ${JSON.stringify(r)}`);
});
test("3228 S5: Q3 reads closingIssuesReferences {number, repository} and the GraphQL reopen timeline", async () => {
  const t = (d) => ago(d * D);
  const prs = [G.ghPr(41, { mergedAt: t(5), closes: [301] }), G.ghPr(42, { mergedAt: t(3), closes: [301] }),
    G.ghPr(43, { mergedAt: t(5), closes: [302] }), G.ghPr(44, { mergedAt: t(5), closes: [304] })];
  const issues = [G.ghIssue(301, { state: "CLOSED", closedAt: t(3) }), G.ghIssue(302, { state: "CLOSED", closedAt: t(1), reopenedAt: [t(4)] }),
    G.ghIssue(304, { state: "CLOSED", closedAt: t(5) })];
  const r = await W.measure("Q3", { gh: G.realGh({ issues, prs }) });
  assert.ok(W.pct(r.value, 0.5), `want 50 (%), PRs 41 and 43 of 4: ${JSON.stringify(r)}`);
});
test("3228 S5: Q6 takes the merge time from `gh pr list` when closedByPullRequestsReferences carries no mergedAt", async () => {
  const merged = ago(D);
  const created = (h) => new Date(Date.parse(merged) - h * H).toISOString();
  const issues = [10, 30, 50].map((h, i) => G.ghIssue(11 + i, { state: "CLOSED", closedAt: merged, createdAt: created(h), labels: ["type:incident"], closedBy: [21 + i] }));
  issues.push(G.ghIssue(14, { state: "CLOSED", closedAt: merged, createdAt: created(1000), closedBy: [24] }));
  const prs = [21, 22, 23, 24].map((n, i) => G.ghPr(n, { mergedAt: merged, closes: [11 + i] }));
  const r = await W.measure("Q6", { gh: G.realGh({ issues, prs }) });
  assert.strictEqual(r.value, 30, JSON.stringify(r));
});
test("3228 S5: D1 reads commits {authoredDate, committedDate, ...} of `gh pr list --json commits`", async () => {
  const merged = ago(D);
  const before = (h) => new Date(Date.parse(merged) - h * H).toISOString();
  const prs = [G.ghPr(31, { mergedAt: merged, commitDates: [before(4), before(1)] }), G.ghPr(32, { mergedAt: merged, commitDates: [before(8)] }),
    G.ghPr(33, { mergedAt: merged, commitDates: [before(2), before(20)] })];
  assert.strictEqual((await W.measure("D1", { gh: G.realGh({ prs }) })).value, 8);
});
caseEnd();

caseBegin("gh-issues-reopen-inline-fragment", "bin/lib/qcd-kpi/sources/gh-issues.js");
// #3228 p3-1: timelineItems is a union; createdAt is selectable only inside `... on ReopenedEvent { }`.
const queryOf = (call) => String(call.find((x, i) => i > 0 && call[i - 1] === "-f" && x.startsWith("query=")) || "").slice("query=".length);
const graphqlCalls = (gh) => gh.calls.filter((a) => a[0] === "api" && a[1] === "graphql");
test("3228 p3-1: Q5's closed-issue query selects createdAt through the ReopenedEvent inline fragment", async () => {
  const issues = [G.ghIssue(1, { state: "CLOSED", createdAt: ago(9 * D), closedAt: ago(D), reopenedAt: [ago(2 * D)] }), G.ghIssue(2, { state: "CLOSED", createdAt: ago(9 * D), closedAt: ago(D) })];
  const gh = G.realGh({ issues });
  const r = await W.measure("Q5", { gh });
  const q = queryOf(graphqlCalls(gh)[0] || []);
  assert.match(q, G.REOPEN_FRAGMENT, q);
  assert.ok(!G.bareOnUnion(q), `createdAt selected on the union outside the fragment: ${q}`);
  assert.ok(W.pct(r.value, 0.5), `want 50 (%) measured: ${JSON.stringify(r)}`);
});
test("3228 p3-1: Q3's per-issue reopen query selects createdAt through the ReopenedEvent inline fragment", async () => {
  const t = (d) => ago(d * D);
  const prs = [G.ghPr(41, { mergedAt: t(5), closes: [302] }), G.ghPr(42, { mergedAt: t(5), closes: [304] })];
  const issues = [G.ghIssue(302, { state: "CLOSED", closedAt: t(1), reopenedAt: [t(4)] }), G.ghIssue(304, { state: "CLOSED", closedAt: t(5) })];
  const gh = G.realGh({ issues, prs });
  const r = await W.measure("Q3", { gh });
  const asks = graphqlCalls(gh).filter((a) => a.some((x) => /^number=\d+$/.test(x)));
  assert.ok(asks.length >= 1, "a reopen query per closing issue");
  for (const a of asks) assert.ok(G.REOPEN_FRAGMENT.test(queryOf(a)) && !G.bareOnUnion(queryOf(a)), queryOf(a));
  assert.ok(W.pct(r.value, 0.5), `want 50 (%), PR 41 of 2: ${JSON.stringify(r)}`);
});
test("3228 p3-1: counterpart — the fixture rejects a bare createdAt on the union, as GitHub does", () => {
  const gh = G.realGh({ issues: [G.ghIssue(1, { state: "CLOSED", closedAt: ago(D) })] });
  assert.throws(() => gh(["api", "graphql", "-f", "query=query { repository { issue(number: 1) { timelineItems(first: 1) { nodes { __typename createdAt } } } } }"]), /unions/);
});
// The fragment is present, yet createdAt is also selected on the union itself (on timelineItems, or beside the fragment).
const ask = (sel) => ["api", "graphql", "-f", `query=query { repository { issue(number: 1) { timelineItems(first: 1) { ${sel} } } } }`, "-F", "number=1"];
test("3228 p3-1: counterpart — the fixture rejects a bare createdAt on the union even next to the ReopenedEvent fragment", () => {
  const gh = G.realGh({ issues: [G.ghIssue(1, { state: "CLOSED", closedAt: ago(D), reopenedAt: [ago(2 * D)] })] });
  const frag = "nodes { __typename ... on ReopenedEvent { createdAt } }";
  assert.throws(() => gh(ask(`createdAt ${frag}`)), /unions/);
  assert.throws(() => gh(ask(frag.replace("__typename", "__typename createdAt"))), /unions/);
  const ok = JSON.parse(gh(ask(frag)));
  assert.deepStrictEqual(ok.data.repository.issue.timelineItems.nodes.map((x) => x.__typename), ["ReopenedEvent"]);
});
caseEnd();

caseBegin("gh-issues-d1-graphql-search", "bin/lib/qcd-kpi/sources/gh-issues.js");
// #3228 p3-2: D1 asks a graphql PR search (no `authors`), paged by pageInfo/$endCursor, and pages a PR's commits past 100.
const before = (merged, h) => new Date(Date.parse(merged) - h * H).toISOString();
function d1Query(gh) {
  const outer = graphqlCalls(gh).map(queryOf).find((q) => /on\s+PullRequest/.test(q));
  assert.ok(outer, `D1 asks a graphql PR search: ${JSON.stringify(gh.calls)}`);
  return outer;
}
test("3228 p3-2: D1's query selects no authors and pages by pageInfo {hasNextPage endCursor} and $endCursor", async () => {
  const merged = ago(D);
  const gh = G.realGh({ prs: [G.ghPr(31, { mergedAt: merged, commitDates: [before(merged, 6)] })] });
  const r = await W.measure("D1", { gh });
  const q = d1Query(gh);
  assert.doesNotMatch(q, /authors/);
  assert.match(q, /\$endCursor/);
  assert.match(q, /pageInfo\s*\{\s*hasNextPage\s+endCursor\s*\}/);
  assert.ok(!gh.calls.some((a) => a[0] === "pr" && a.includes("commits")), "no `gh pr list --json commits`");
  assert.strictEqual(r.value, 6, JSON.stringify(r));
});
test("3228 p3-2: D1 counts all 101 merged PRs across two search pages (median 51, not 50.5)", async () => {
  const merged = ago(D);
  const prs = Array.from({ length: 101 }, (_, i) => G.ghPr(1000 + i, { mergedAt: merged, commitDates: [before(merged, i + 1)] }));
  const gh = G.realGh({ prs });
  const r = await W.measure("D1", { gh });
  d1Query(gh);
  assert.ok(prs.length > G.PR_PAGE, "the fixture spans two pages");
  assert.strictEqual(r.value, 51, JSON.stringify(r));
});
test("3228 p3-2: D1 takes the oldest commit from the second commit page of a 101-commit PR", async () => {
  const merged = ago(D);
  const dates = Array.from({ length: 100 }, (_, i) => before(merged, i + 1)).concat([before(merged, 500)]);
  const gh = G.realGh({ prs: [G.ghPr(77, { mergedAt: merged, commitDates: dates })] });
  const r = await W.measure("D1", { gh });
  assert.strictEqual(r.value, 500, `the 101st commit (500h) is the first: ${JSON.stringify(r)}`);
  assert.ok(graphqlCalls(gh).some((a) => /pullRequest\s*\(/.test(queryOf(a))), "the remaining commits are asked of the PR");
});
test("3228 p3-2: D1's search $q names the repo, is:pr, is:merged and merged:>=<window start>; other PRs stay out", async () => {
  const merged = ago(D);
  const prs = [4, 6, 8].map((h, i) => G.ghPr(51 + i, { mergedAt: merged, commitDates: [before(merged, h)] }));
  prs.push(G.ghPr(60, { mergedAt: ago((W.v1Row("D1").window.days + 30) * D), commitDates: [before(merged, 1000)] }));
  prs.push(G.ghPr(61, { mergedAt: merged, commitDates: [before(merged, 2000)], repo: "other-owner/elsewhere" }));
  const gh = G.realGh({ prs });
  const r = await W.measure("D1", { gh });
  const call = graphqlCalls(gh).find((a) => /on\s+PullRequest/.test(queryOf(a))) || [];
  const q = String(call.find((x, i) => i > 0 && /^-[fF]$/.test(call[i - 1]) && x.startsWith("q=")) || "").slice(2);
  for (const term of [`repo:${G.REPO}`, "is:pr", "is:merged"]) assert.ok(q.split(/\s+/).includes(term), `${term} missing from $q: ${q}`);
  const since = (/(?:^|\s)merged:>=(\S+)/.exec(q) || [])[1];
  const start = NOW.getTime() - W.v1Row("D1").window.days * D;
  assert.ok(since && Math.abs(Date.parse(since) - start) <= D, `merged:>= is not the window start (${new Date(start).toISOString()}): ${q}`);
  assert.strictEqual(r.value, 6, `the median of PRs 51-53 only: ${JSON.stringify(r)}`);
});
caseEnd();

caseBegin("gh-issues-empty-window", "bin/lib/qcd-kpi/sources/gh-issues.js");
// #3228 p3-5: zero items in the window is {empty: reason}, not unmeasured; a gh failure stays unmeasured.
const isEmpty = (r) => typeof r.empty === "string" && r.empty !== "" && r.unmeasured === undefined && r.value === undefined;
test("3228 p3-5: Q5 with no issue closed in the window -> {empty}", async () => {
  const r = await W.measure("Q5", { gh: W.gh({ issues: [issue(1)] }) });
  assert.ok(isEmpty(r), JSON.stringify(r));
});
test("3228 p3-5: Q3 with no PR merged in the window -> {empty}", async () => {
  const r = await W.measure("Q3", { gh: W.gh({ prs: [pr(1, { mergedAt: ago(400 * D) }), pr(2)] }) });
  assert.ok(isEmpty(r), JSON.stringify(r));
});
test("3228 p3-5: Q6 with no incident closed by a PR in the window -> {empty}", async () => {
  const r = await W.measure("Q6", { gh: W.gh({ issues: [issue(1)] }) });
  assert.ok(isEmpty(r), JSON.stringify(r));
});
test("3228 p3-5: D1 with no PR merged in the window -> {empty}", async () => {
  const r = await W.measure("D1", { gh: W.gh({ prs: [pr(1)] }) });
  assert.ok(isEmpty(r), JSON.stringify(r));
});
test("3228 p3-5: counterpart — a gh failure of Q3 / Q5 / Q6 / D1 stays unmeasured, never empty", async () => {
  for (const id of ["Q3", "Q5", "Q6", "D1"]) {
    const r = await W.measure(id, { gh: W.gh({ fail: true }) });
    assert.ok(typeof r.unmeasured === "string" && r.empty === undefined, `${id}: ${JSON.stringify(r)}`);
  }
});
caseEnd();

caseBegin("user-waits-q7", "bin/lib/qcd-kpi/sources/user-waits.js");
test("3228 S5: Q7 is the median over sessions of userWaitCount minus answered routes, never below 0", async () => {
  const a = session(11, { records: W.prompts(4, ago(D)) });
  const b = session(12, { records: W.prompts(1, ago(D)) });
  const c = session(13, { records: W.prompts(0, ago(D)) });
  W.routes([[b, "answered"], [b, "answered"], [b, "answered"], [c, "answered"], [a, "jev-declined"], [a, "high"]]);
  const r = await W.measure("Q7");
  assert.strictEqual(r.value, 0, `clamped [4, 0, 0] -> 0, unclamped [4, -2, -1] -> -1: ${JSON.stringify(r)}`);
});
test("3228 S5: Q7 without answered routes is the median of the wait counts", async () => {
  session(11, { records: W.prompts(4, ago(D)) });
  session(12, { records: W.prompts(1, ago(D)) });
  session(13, { records: W.prompts(2, ago(D)) });
  assert.strictEqual((await W.measure("Q7")).value, 2);
});
caseEnd();

caseBegin("token-share-c1", "bin/lib/qcd-kpi/sources/token-share.js");
// review_tests runs [T1, T2]; A (deduplicated by message.id) and the subagent's C fall in it, B does not.
function c1World() {
  const T = (m) => new Date(Date.parse(ago(D)) + m * 60000).toISOString();
  const ev = (step, m, seq) => ({ kind: "step_status", step, status: "complete", at: T(m), seq });
  const A = W.assistant(T(12), "m-a", { input_tokens: 100 });
  session(21, {
    events: [ev("research", 0, 1), ev("write_tests", 10, 2), ev("review_tests", 20, 3), ev("write_code", 30, 4)],
    records: [W.user(T(1), "go"), A, A, W.assistant(T(25), "m-b", { output_tokens: 100 })],
    subagent: [Object.assign(W.assistant(T(15), "m-c", { input_tokens: 100 }), { isSidechain: true })],
  });
}
const weights = (output) => ({ kind: W.v1Row("C1").formula.kind, ...W.v1Row("C1").formula, weights: { input: 1, cache_write: 1.25, cache_read: 0.1, output } });
test("3228 S5: C1 is the weighted token share inside review_tests, main and subagent transcripts, ids counted once", async () => {
  c1World();
  const r = await W.measure("C1", { formula: weights(5) });
  assert.strictEqual(W.v1Row("C1").unit, "%");
  assert.ok(W.pct(r.value, 200 / 700), `want 28.57 (%): ${JSON.stringify(r)}`);
});
test("3228 S5: C1 reads ctx.formula.weights — changing the output weight changes the value", async () => {
  c1World();
  const r = await W.measure("C1", { formula: weights(1) });
  assert.ok(W.pct(r.value, 200 / 300), `want 66.67 (%): ${JSON.stringify(r)}`);
});
caseEnd();

caseBegin("step-reentry-c2", "bin/lib/qcd-kpi/sources/step-reentry.js");
// n review_tests segments, a reset back to review_tests between each.
function reentries(n, k) {
  const T = (m) => new Date(Date.parse(ago(D)) + m * 60000).toISOString();
  const events = [{ kind: "step_status", step: "write_tests", status: "complete", at: T(0), seq: 1 }];
  for (let i = 0; i < n; i++) {
    events.push({ kind: "step_status", step: "review_tests", status: "complete", at: T(2 * i + 1), seq: events.length + 1 });
    if (i < n - 1) events.push({ kind: "reset", from_step: "review_tests", at: T(2 * i + 2), seq: events.length + 1 });
  }
  return session(k, { events });
}
test("3228 S5: C2 is the median over sessions of (review_tests segments - 1)", async () => {
  reentries(3, 31);
  reentries(1, 32);
  reentries(2, 33);
  assert.strictEqual((await W.measure("C2")).value, 1);
});
test("3228 S5: C2 -> unmeasured when no session falls in the window", async () => {
  const r = await W.measure("C2");
  assert.ok(typeof r.unmeasured === "string" && r.unmeasured !== "", JSON.stringify(r));
});
caseEnd();
