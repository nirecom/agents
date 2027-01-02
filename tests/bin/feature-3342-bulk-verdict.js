"use strict";
// tests/bin/feature-3342-bulk-verdict.js
// Tests: bin/github-issues/issue-review, bin/github-issues/lib/validate-review-verdict.js, bin/filing-approval-dialog
// Tags: TL2, bin, issue-create, issue-review, bulk, filing-approval, confirm-gate, worth-filing, table-driven, scope:issue-specific, pwsh-not-required
// #3342: a bulk filing has one parent the caller chose. The reviewer accepts that parent or objects;
// an objection reaches the user as an objection, not as two equal verdicts that "differ".

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

after(isolate());
const X = require("./feature-3342-issue-review/fixture");
const D = require("./feature-3329-filing-dialog/fixture");
const G = require("./feature-3342-bulk-verdict/gate");
after(X.cleanup);
after(D.W.cleanup);

const WHY = "These rows belong to the storage work, not to the parser.";
const ROWS = "First title\t\t- one\nSecond title\t\t- two\n";
const accept = (over) => X.answer({ verdict: "bulk-sub-of", target: 50, reason: "The parent fits.", ...over });
const object = (over) => X.answer({ verdict: "objection", target: null, reason: WHY, ...over });
function settled(answer) {
  X.ghIssues({ issues: { 51: {} } });
  const req = X.request(X.bulkSurvey(), { manifest: X.writeFile("rows.tsv", ROWS) });
  return { req, ...X.settle(req, answer) };
}

caseBegin("bulk-acceptance-is-upheld", "bin/github-issues/lib/validate-review-verdict.js");
test("bulk-acceptance-is-upheld: the same verdict on the same parent completes the review", () => {
  const { status, final } = settled(accept());
  assert.strictEqual(status, "upheld");
  assert.deepStrictEqual([final.verdict, final.target, final.review.verdict, final.review.target], ["bulk-sub-of", 50, "bulk-sub-of", 50]);
  assert.ok(!final.review.objection);
});
caseEnd();

caseBegin("bulk-objection-is-disputed", "bin/github-issues/lib/validate-review-verdict.js");
test("bulk-objection-is-disputed: it is marked, keeps the reason and adds no verdict word", () => {
  const { status, final } = settled(object());
  assert.strictEqual(status, "disputed");
  assert.strictEqual(final.verdict, "bulk-sub-of");
  assert.deepStrictEqual([final.review.status, final.review.verdict, final.review.objection, final.review.reason], ["disputed", "bulk-sub-of", true, WHY]);
});
caseEnd();

caseBegin("bulk-answers-outside-the-two", "bin/github-issues/lib/validate-review-verdict.js");
test("bulk-answers-outside-the-two: another parent or another verdict completes no review", () => {
  const rows = [
    ["another parent", accept({ target: 51 })], ["no parent", accept({ target: null })], ["the parent as text", accept({ target: "50" })],
    ["extra children", accept({ children: [51] })], ["extra related", accept({ related: [51] })], ["same_fix true", accept({ same_fix: true })],
    ["none", X.answer()], ["sub-of the same parent", X.answer({ verdict: "sub-of", target: 50 })],
    ["reopen", X.answer({ verdict: "reopen", target: 51, same_fix: true })], ["sibling", X.answer({ verdict: "sibling", related: [51] })],
    ["objection without a reason", object({ reason: "" })], ["objection without a severity", object({ severity: undefined })],
  ];
  for (const [label, answer] of rows) {
    const { status, final } = settled(answer);
    assert.strictEqual(status, "invalid", label);
    assert.strictEqual(final.review.status, "invalid", label);
    assert.strictEqual(final.verdict, "bulk-sub-of", `${label}: the caller's verdict was replaced`);
  }
});
caseEnd();

caseBegin("objection-only-in-bulk", "bin/github-issues/lib/validate-review-verdict.js");
test("objection-only-in-bulk: the two bulk answers are no answers to a survey", () => {
  for (const answer of [object(), accept({ target: 11 })]) {
    assert.strictEqual(X.settle(X.request(X.survey()), answer).status, "invalid", answer.verdict);
  }
});
caseEnd();

caseBegin("objection-dialog-says-so", "bin/filing-approval-dialog");
test("objection-dialog-says-so: the user reads the reviewer's reason, and it is not the accepted dialog", () => {
  for (const CONV_LANG of ["english", "japanese"]) {
    const ask = (answer) => {
      const r = settled(answer);
      return D.dialog(D.W.newSid(), D.confirmArgs({ claim: r.req.file, final: r.out }, { reasons: "G0" }), { CONV_LANG }).payload.questions[0];
    };
    const [accepted, objected] = [ask(accept()), ask(object())];
    assert.notStrictEqual(objected.question, accepted.question, CONV_LANG);
    assert.ok(objected.question.includes(WHY), `${CONV_LANG}: ${objected.question}`);
    assert.ok(!accepted.question.includes(WHY), CONV_LANG);
    assert.ok(!objected.question.includes("bulk-sub-of"), `${CONV_LANG}: two equal verdicts are shown as a difference`);
    assert.deepStrictEqual(objected.options, accepted.options, `${CONV_LANG}: the choices stay the same`);
  }
});
caseEnd();

caseBegin("bulk-verdict-survives-a-review-nobody-answered", "bin/github-issues/issue-review");
test("bulk-verdict-survives-a-review-nobody-answered: it never degrades to sub-of", () => {
  const { status, final } = settled(undefined);
  assert.strictEqual(status, "invalid");
  assert.deepStrictEqual([final.verdict, final.target, final.survey.verdict, final.survey.target], ["bulk-sub-of", 50, "bulk-sub-of", 50]);
  assert.ok(!("provenance" in final) && !("provenance_layer" in final));
  assert.strictEqual(final.review.worth_filing, null);
});
caseEnd();

caseBegin("an-agreed-verdict-asks-nothing-at-the-gate", "bin/github-issues/issue-review");
G.agreed();
caseEnd();
caseBegin("a-disputed-verdict-asks-through-g2", "bin/github-issues/issue-review");
G.disputed();
caseEnd();
caseBegin("an-incomplete-review-asks-through-g4", "bin/github-issues/issue-review");
G.incomplete();
caseEnd();
