"use strict";
// tests/bin/feature-3342-review-facts.js
// Tests: bin/github-issues/lib/issue-review/facts.js, bin/github-issues/lib/validate-review-verdict.js
// Tags: TL2, bin, issue-create, issue-review, review-verdict, gh, table-driven, scope:issue-specific, pwsh-not-required
// #3342: a reviewer may name an issue the survey did not find. Its facts are read again from the
// target repository before the verdict counts; gh is scripted, candidate-relations.sh is the real one.

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const X = require("./feature-3342-issue-review/fixture");

after(isolate());
after(X.cleanup);

const facts = "bin/github-issues/lib/issue-review/facts.js";
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const settled = (artifact, answer) => X.settle(X.request(artifact), X.answer(answer));
const reopen = (target) => ({ verdict: "reopen", target, same_fix: true });
const sibling = (related) => ({ verdict: "sibling", related });
const none = { candidates: [] };

caseBegin("number-outside-the-survey-is-read-again", "bin/github-issues/lib/issue-review/facts.js");
test("number-outside-the-survey-is-read-again: a verdict on an issue the reviewer found counts", () => {
  const rows = [
    ["reopen", {}, reopen(40), [40]],
    ["sub-of", {}, { verdict: "sub-of", target: 40 }, [40]],
    ["make-parent", {}, { verdict: "make-parent", children: [11, 40] }, [40]],
    ["sibling", {}, sibling([11, 40, 41]), [40, 41]],
    ["reopen, no survey candidate", none, reopen(40), [40]],
    ["sub-of, no survey candidate", none, { verdict: "sub-of", target: 40 }, [40]],
  ];
  for (const [label, over, answer, read] of rows) {
    X.ghIssues({ issues: { 40: {}, 41: {} } });
    const r = settled(X.survey(over), answer);
    assert.strictEqual(r.status, "disputed", `${label}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.final.review.verdict, answer.verdict, label);
    assert.deepStrictEqual(X.viewed(), read, label);
  }
});
caseEnd();

caseBegin("found-issue-is-recorded-as-the-reviewers", "bin/github-issues/lib/issue-review/facts.js");
test("found-issue-is-recorded-as-the-reviewers: it joins the candidates, marked and without a session claim", () => {
  X.ghIssues({ issues: { 40: { title: "Older report", state: "CLOSED", parent: 9, meta: true } } });
  const { final } = settled(X.survey(), reopen(40));
  const found = final.candidates.filter((c) => c.reviewer_found === true);
  assert.deepStrictEqual(found.map((c) => [c.number, c.title, c.state, c.relation_status, c.parent_number, c.parent_is_meta]), [[40, "Older report", "closed", "resolved", 9, true]]);
  assert.ok(!("closes_session" in found[0]));
  assert.ok(!("body" in found[0]), "the final artifact carries no issue body");
  assert.ok(final.candidates.filter((c) => c.number !== 40).every((c) => !("reviewer_found" in c)));
});
caseEnd();

caseBegin("surveyed-numbers-cost-no-gh-call", "bin/github-issues/lib/issue-review/facts.js");
test("surveyed-numbers-cost-no-gh-call: what the survey resolved is not read a second time", () => {
  X.ghIssues();
  assert.strictEqual(settled(X.survey(), reopen(11)).status, "disputed");
  assert.deepStrictEqual(X.gh.calls(), []);
});
caseEnd();

caseBegin("numbers-without-facts-complete-no-review", "bin/github-issues/lib/issue-review/facts.js");
test("numbers-without-facts-complete-no-review: an issue that cannot be confirmed carries no verdict", () => {
  const view = (rule) => ({ match: "^issue view 40\\b", ...rule });
  const graphql = (rule) => ({ match: "^api graphql ", ...rule });
  const rows = [
    ["a number that does not exist", {}],
    ["a pull request", { pulls: [40] }],
    ["an issue of another repository only", { issues: { 40: {} }, repo: "other/app" }],
    ["gh issue view fails", { issues: { 40: {} }, view: view({ stderr: "HTTP 502", exit: 1 }) }],
    ["gh issue view prints no JSON", { issues: { 40: {} }, view: view({ stdout: "<html>" }) }],
    ["gh issue view answers another number", { issues: { 40: { view: { number: 41 } } } }],
    ["the relation lookup fails", { issues: { 40: {} }, graphql: graphql({ stderr: "no network", exit: 1 }) }],
    ["the relation lookup prints no JSON", { issues: { 40: {} }, graphql: graphql({ stdout: "<html>" }) }],
  ];
  for (const [label, gh] of rows) {
    X.ghIssues(gh);
    const r = settled(X.survey(), reopen(40));
    assert.ok(X.gh.calls().length > 0, `${label}: the number was never looked up`);
    assert.strictEqual(r.status, "invalid", `${label}: ${r.stdout}${r.stderr}`);
    assert.strictEqual(r.final.review.status, "invalid", label);
    assert.match(r.reason, /40/, `${label}: the reason does not name the number`);
  }
});
caseEnd();

caseBegin("one-unconfirmed-number-spoils-the-answer", "bin/github-issues/lib/issue-review/facts.js");
test("one-unconfirmed-number-spoils-the-answer: the rest of the list does not stand alone", () => {
  X.ghIssues({ issues: { 40: {} }, pulls: [41] });
  assert.strictEqual(settled(X.survey(), sibling([11, 40, 41])).status, "invalid");
});
caseEnd();

caseBegin("found-child-obeys-the-orphan-rule", "bin/github-issues/lib/validate-review-verdict.js");
test("found-child-obeys-the-orphan-rule: an issue that has a parent is not moved under a new one", () => {
  X.ghIssues({ issues: { 40: { parent: 9 } } });
  assert.strictEqual(settled(X.survey(), { verdict: "make-parent", children: [11, 40] }).status, "invalid");
});
caseEnd();

caseBegin("numbers-to-read-are-bounded", "bin/github-issues/lib/issue-review/facts.js");
test("numbers-to-read-are-bounded: 25 new numbers are read, 26 are refused without a gh call", () => {
  const issues = Object.fromEntries(range(200, 26).map((n) => [n, {}]));
  X.ghIssues({ issues });
  // 25 search candidates as well: an issue the reviewer found does not count against the survey's ceiling.
  const full = X.survey({ candidates: range(100, 25).map((n) => X.candidate(n)) });
  assert.strictEqual(settled(full, sibling(range(200, 25))).status, "disputed");
  X.ghIssues({ issues });
  assert.strictEqual(settled(full, sibling(range(200, 26))).status, "invalid");
  assert.deepStrictEqual(X.gh.calls(), []);
});
caseEnd();

caseBegin("fix-in-session-is-not-widened", "bin/github-issues/lib/validate-review-verdict.js");
test("fix-in-session-is-not-widened: only a surveyed candidate the session closes can take the work", () => {
  const fix = (target) => ({ verdict: "fix-in-session", target, same_fix: true });
  const artifact = X.survey({ candidates: [X.candidate(11, { closes_session: true }), X.candidate(12)] });
  X.ghIssues({ issues: { 40: {} } });
  assert.strictEqual(settled(artifact, fix(11)).status, "disputed");
  assert.strictEqual(settled(artifact, fix(12)).status, "invalid");
  assert.strictEqual(settled(artifact, fix(40)).status, "invalid");
});
caseEnd();

caseBegin("survey-cannot-claim-reviewer-found", "bin/github-issues/lib/validate-review-verdict.js");
test("survey-cannot-claim-reviewer-found: the mark in a survey artifact makes it invalid", () => {
  X.ghIssues();
  for (const value of [true, false]) {
    const r = X.request(X.survey());
    const forged = X.survey({ candidates: [X.candidate(11, { reviewer_found: value }), X.candidate(12)] });
    const file = X.writeFile("survey.json", JSON.stringify(forged));
    assert.strictEqual(X.settle({ ...r, file }, X.answer()).status, "invalid", `reviewer_found: ${value}`);
  }
});
caseEnd();

caseBegin("target-repository-decides-every-lookup", "bin/github-issues/lib/issue-review/facts.js");
test("target-repository-decides-every-lookup: gh is asked about the repository the issue goes to", () => {
  X.ghIssues({ issues: { 40: {} }, repo: "other/app" });
  assert.strictEqual(settled(X.survey({ target_repo: "other/app" }), reopen(40)).status, "disputed");
  for (const c of X.gh.calls()) assert.match(c.args.join(" "), /--repo other\/app|owner: *"other", *name: *"app"/, facts);
});
caseEnd();
