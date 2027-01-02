"use strict";
// tests/skills/feature-3342-review-routes.js
// Tests: skills/issue-create/scripts/issue-create-driver/issue-review.js, skills/issue-create/scripts/issue-create-driver/decide.js, skills/issue-create/scripts/issue-create-driver/filing.js
// Tags: TL2, issue-create, skill-driver, bulk-dispatch, filing-approval, scope:issue-specific, issue-3342
// #3342: every route of /issue-create asks for its review the same way, and bulk files the rows that were reviewed.
// The issue-review CLI is the real one here; only the reviewer's answer is made up.
// TL3 gap (what this test does NOT catch):
// - A live reviewer (PM session or issue-create-reviewer Agent) that reads the material of each route and answers it.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const H = require("./feature-3331-drivers/harness");
const { makeIcWorld } = require("./feature-3331-issue-create-driver/world");

const T = makeIcWorld({ realReview: true });
after(T.cleanup);

const ROWS = "one\tBackground: a Changes: b\ntwo\tBackground: it's `c` Changes: $(d)\n";
const PARENT = { number: 7, title: "parent", state: "open", body: "b", labels: [], relation_status: "resolved", parent_number: null,
  parent_is_meta: false, has_sub_issues: false };
const WHY = "The parent is about another component.";
const ACCEPT = { verdict: "bulk-sub-of", target: 9 };
const OBJECT = { verdict: "objection", target: null, reason: WHY, severity: "HIGH" };

const replyOf = (over) => ({ verdict: "none", target: null, children: [], related: [], reason: "It fits.", worth_filing: true, same_fix: false, severity: "MEDIUM", ...over });
const requestIdOf = (f, prompt) => path.basename(prompt.reply_path).slice(`${f.sid}-issue-review-`.length, -"-reply.json".length);
// answered(f, r, over): the reviewer r launches answers; -> the next answer of the driver and what was read.
function answered(f, r, over) {
  const prompt = T.askedAgent(r);
  const material = fs.readFileSync(prompt.material_path, "utf8");
  const id = requestIdOf(f, prompt);
  return { id, material, next: T.reviewed(r, f, JSON.stringify({ request_id: id, ...replyOf(over) })) };
}
const finalOf = (r, flag) => JSON.parse(fs.readFileSync(T.opt(T.named(r).find((c) => c.args.includes(flag)).args, flag), "utf8"));

function placed(f) {
  const out = T.opt(T.named(T.start(f))[0].args, "--out");
  fs.copyFileSync(T.survey(f, { verdict: "sub-of", target: 7, candidates: [PARENT] }).path, out);
  return T.at(f, "route", undefined, "ROUTE=artifact\n");
}
function surveyedBy(result) {
  return (f) => {
    T.start(f);
    return result === "complete" ? T.at(f, "survey", result, T.survey(f)) : T.at(f, "survey", result);
  };
}
const bulkOf = (gate = "no") => {
  const f = T.fixture({ req: { skip_survey: true, parent: 9, manifest: T.file(ROWS) } });
  T.stage(f, { gate });
  return f;
};
const keptOf = (f) => path.join(T.plansDir, `${f.sid}-bulk-dispatch-9.tsv`);

const ROUTES = [
  { route: "survey", open: surveyedBy("complete"), verdict: "none" },
  { route: "no candidates", open: surveyedBy("no_candidates"), verdict: "none" },
  { route: "placement", fixture: { req: { placement_parent: 7 } }, open: placed, answer: { verdict: "sub-of", target: 7 }, verdict: "sub-of", flags: { "--parent": "7" } },
  { route: "another host", fixture: { remote: "https://git.example.com/example/app.git", req: { repo: undefined } }, open: T.start, verdict: "none" },
  { route: "bulk", open: T.start, answer: ACCEPT, verdict: "bulk-sub-of",
    flags: { "--parent": "9", "--manifest": (p) => assert.ok(p) }, bulk: true },
];
const fixtureOf = ({ fixture = {}, bulk }) => (bulk ? bulkOf() : T.fixture(fixture));

caseBegin("every-route-one-review", "skills/issue-create/scripts/issue-create-driver/issue-review.js");
for (const row of ROUTES) {
  test(`every route: ${row.route} is reviewed once by the same request, then filed`, () => {
    const f = fixtureOf(row);
    const { next, material } = answered(f, row.open(f), row.answer);
    assert.ok(material.includes("[PROPOSAL START]"), "the material holds the proposal");
    assert.strictEqual(material.includes("[MANIFEST START]"), Boolean(row.bulk));
    T.assertDispatch(next, f, row.verdict, row.flags, { bulk: row.bulk });
    assert.strictEqual(finalOf(next, "--final-artifact").review.status, "upheld");
  });
}
caseEnd();

caseBegin("approved-gate-reviews-again", "skills/issue-create/scripts/issue-create-driver/decide.js");
for (const row of [ROUTES[0], ROUTES[4]]) {
  test(`after a G3 approval the ${row.route} route asks again under a new request`, () => {
    const f = fixtureOf(row);
    T.stage(f, { gate: "G3" });
    const first = answered(f, row.open(f), row.answer);
    T.assertConfirm(first.next, f, "G3");
    T.stage(f, { gate: "no" });
    const second = answered(f, T.at(f, "decide", "approved"), row.answer);
    assert.notStrictEqual(second.id, first.id);
    T.assertDispatch(second.next, f, row.verdict, row.flags, { bulk: row.bulk });
  });
}
caseEnd();

caseBegin("the-accepted-content-is-what-is-filed", "skills/issue-create/scripts/issue-create-driver/filing.js");
test("an approved unreviewed filing: the final artifact holds the hashes of the printed title and body file", () => {
  // Bytes that a trim, a line-end rewrite or a second flattening of the title would change.
  const body = "\n## Background\n\nThe cache isn't cleared.\r\nSecond line.  \n\n## Changes\n\n- Clear `it`\r\n\n\n";
  const f = T.fixture({ req: { title: "  Two  spaces\tand `x` ", body } });
  T.reviewed(ROUTES[0].open(f), f, "{}");
  const next = T.at(f, "unreviewed", "approved");
  const pass = T.assertDispatch(next, f, "none");
  const { review, filing_content: content } = finalOf(next, "--final-artifact");
  assert.strictEqual(review.status, "invalid", "a broken reply completes no review");
  const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
  assert.deepStrictEqual([content.title_sha256, content.body_sha256],
    [sha(T.opt(pass, "--title")), sha(fs.readFileSync(T.opt(pass, "--body-file")))]);
});
caseEnd();

caseBegin("bulk-files-the-reviewed-rows","skills/issue-create/scripts/issue-create-driver/filing.js");
test("bulk: the material, the hash and the filed manifest come from the same bytes", () => {
  const f = bulkOf();
  const { next, material } = answered(f, T.start(f), ACCEPT);
  for (const row of ROWS.trim().split("\n")) assert.ok(material.includes(row), `${row}\n${material}`);
  T.assertDispatch(next, f, "bulk-sub-of", ROUTES[4].flags, { bulk: true });
  const filed = fs.readFileSync(keptOf(f));
  assert.strictEqual(filed.toString("utf8"), ROWS);
  const { filing_content: content } = finalOf(next, "--final-artifact");
  assert.deepStrictEqual([content.manifest_sha256, content.manifest_rows], [crypto.createHash("sha256").update(filed).digest("hex"), 2]);
});
caseEnd();

// objected() -> a bulk filing whose reviewer does not want the rows under this parent, at the question.
function objected() {
  const f = bulkOf("G1");
  const { next } = answered(f, T.start(f), OBJECT);
  T.assertConfirm(next, f, "G1");
  return { f, next };
}

caseBegin("bulk-objection-has-no-other-side", "skills/issue-create/scripts/issue-create-driver/decide.js");
test("bulk objection: the reviewer's side is neither offered nor taken, and the user can still file", () => {
  const { f, next } = objected();
  const { review } = finalOf(next, "--final");
  assert.deepStrictEqual([review.status, review.objection, review.reason], ["disputed", true, WHY]);
  for (const line of next.out.split(/\r?\n/).filter((l) => l.includes("--at decide"))) assert.ok(!/\breviewer\b/.test(line), line);
  T.assertHeld(T.at(f, "decide", "reviewer"));
  T.assertDispatch(T.at(f, "decide", "approved"), f, "bulk-sub-of", ROUTES[4].flags, { bulk: true });
  assert.strictEqual(fs.readFileSync(keptOf(f), "utf8"), ROWS);
});
test("bulk objection: a declined filing stops for good", () => {
  const { f } = objected();
  T.assertStopped(T.at(f, "decide", "declined"), f);
  assert.ok(!fs.existsSync(keptOf(f)), "the rows outlived the refusal");
  H.assertHalt(T.at(f, "decide", "approved"), "blocked");
});
caseEnd();

// Each way a bulk filing ends with no filing after its rows were kept for the review.
const ENDS = [
  ["the unreviewed filing is refused", "no", "{}", (f) => T.at(f, "unreviewed", "declined")],
  ["the gate defers the finding", "no+defer: yes", null, (f, next) => next],
  ["the gate fails", { out: "", exit: 1 }, null, (f, next) => next],
];

caseBegin("bulk-rows-go-with-the-run", "skills/issue-create/scripts/issue-create-driver/filing.js");
for (const [label, gate, broken, end] of ENDS) {
  test(`bulk rows: nothing is left when ${label}`, () => {
    const f = bulkOf(gate);
    const first = T.start(f);
    const next = broken ? T.reviewed(first, f, broken) : answered(f, first, ACCEPT).next;
    T.assertHeld(end(f, next));
    assert.ok(!fs.existsSync(keptOf(f)), "the rows outlived the run");
  });
}
caseEnd();
