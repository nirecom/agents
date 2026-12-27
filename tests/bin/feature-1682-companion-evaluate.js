"use strict";
// Tests: bin/github-issues/find-companion-issues/evaluate.js
// Tags: companion-issues, find-companion-issues, evaluate, TL1, scope:issue-specific
// #3118: which candidates survive, why, and in what order. Pure functions on invented issues only.
// TL3 gap (what this test does NOT catch):
// - whether the rules pick useful companions for a real repository's issues.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
// lang-check: ignore -- the Japanese strings are test input.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");

// Loaded per call, so a missing module fails each case by itself.
const E = () => require("../../bin/github-issues/find-companion-issues/evaluate");

const IDS = ["lantern-keeper", "oak_index", "harbor", "meadow"];
const PARENT = { number: 500, repo: "acme/lantern" };
const OTHER_PARENT = { number: 600, repo: "acme/lantern" };
const issue = (number, patch) => ({ number, title: `Note ${number}`, body: "", comments: [], state: "OPEN", labels: [], parent: null, ...patch });
const primaryOf = (patch) => issue(100, { title: "Repair lantern-keeper drift", ...patch });
const evaluate = (primary, candidates, exclude) => E().evaluate({ primary, candidates, identifiers: IDS, exclude: exclude || [] });
const numbers = (rows) => rows.map((r) => r.number);

caseBegin("evaluate-extract-file-names", "bin/github-issues/find-companion-issues/evaluate.js");
test("extractFileNames gives sorted unique basenames of code files", () => {
  const cases = [
    { name: "empty text", input: "", want: [] },
    { name: "no code file", input: "see notes.txt and image.png", want: [] },
    { name: "json is not cut to js", input: "edit conf/foo.json", want: ["foo.json"] },
    { name: "json and js of one stem", input: "foo.json then foo.js", want: ["foo.js", "foo.json"] },
    { name: "directories are dropped and repeats merged", input: "a/pine.sh b/pine.sh ./pine.sh", want: ["pine.sh"] },
    { name: "every extension", input: "a.json b.js c.ts d.sh e.py f.md g.yaml h.yml i.go j.rb", want: ["a.json", "b.js", "c.ts", "d.sh", "e.py", "f.md", "g.yaml", "h.yml", "i.go", "j.rb"] },
    { name: "inside Japanese prose", input: "設定は conf/cedar.yaml、本体は「src/cedar.py」。", want: ["cedar.py", "cedar.yaml"] },
  ];
  for (const { name, input, want } of cases) assert.deepEqual(E().extractFileNames(input), want, name);
});
caseEnd();

caseBegin("evaluate-kw-words", "bin/github-issues/find-companion-issues/evaluate.js");
test("kwWords keeps the old word conditions", () => {
  const cases = [
    { name: "empty title", input: "", want: [] },
    { name: "three letters are too short, four are enough", input: "Fix oak bark", want: ["bark"] },
    { name: "numbers alone are no word", input: "2024 a2024 12345", want: ["a2024"] },
    { name: "identifiers are left to ident", input: "lantern-keeper meadow drift", want: ["drift"] },
    { name: "lower-cased, unique, sorted", input: "River river Amber", want: ["amber", "river"] },
    { name: "hyphen and underscore join a word", input: "slow-tide deep_well", want: ["deep_well", "slow-tide"] },
    { name: "Japanese title has no word", input: "灯台の点検を直す", want: [] },
    { name: "Latin word inside a Japanese title", input: "灯台のrepair手順", want: ["repair"] },
  ];
  for (const { name, input, want } of cases) assert.deepEqual(E().kwWords(input, IDS), want, name);
});
caseEnd();

caseBegin("evaluate-title-identifiers-and-search-order", "bin/github-issues/find-companion-issues/evaluate.js");
test("titleIdentifiers matches whole words, in dictionary order", () => {
  const cases = [
    { name: "no identifier", input: "Plain words", want: [] },
    { name: "part of a longer word", input: "harbors and submeadow lantern-keepers", want: [] },
    { name: "upper case and punctuation", input: "[Meadow] Lantern-Keeper: HARBOR", want: ["harbor", "lantern-keeper", "meadow"] },
    { name: "next to Japanese text", input: "harborの修理", want: ["harbor"] },
  ];
  for (const { name, input, want } of cases) assert.deepEqual(E().titleIdentifiers(input, IDS), want, name);
});
test("searchTerms puts joined words first, then longer, then dictionary order", () => {
  const cases = [
    { name: "none", input: [], want: [] },
    { name: "joined before a longer plain word", input: ["lighthouse", "a_b1"], want: ["a_b1", "lighthouse"] },
    { name: "longer first among plain words", input: ["harbor", "lighthouse", "oaks"], want: ["lighthouse", "harbor", "oaks"] },
    { name: "same length in dictionary order", input: ["meadow", "harbor"], want: ["harbor", "meadow"] },
    { name: "all three rules", input: ["meadow", "oak_index", "harbor", "lantern-keeper"], want: ["lantern-keeper", "oak_index", "harbor", "meadow"] },
  ];
  for (const { name, input, want } of cases) assert.deepEqual(E().searchTerms(input), want, name);
});
caseEnd();

caseBegin("evaluate-sibling-state", "bin/github-issues/find-companion-issues/evaluate.js");
test("siblingState tells three values apart", () => {
  const cases = [
    { name: "same parent", input: [PARENT, { ...PARENT }], want: "sibling" },
    { name: "another parent", input: [PARENT, OTHER_PARENT], want: "not-sibling" },
    { name: "same number in another repo", input: [PARENT, { number: 500, repo: "acme/harbor" }], want: "not-sibling" },
    { name: "candidate has none", input: [PARENT, null], want: "not-sibling" },
    { name: "primary has none", input: [null, PARENT], want: "not-sibling" },
    { name: "neither has one", input: [null, null], want: "not-sibling" },
    { name: "candidate unreadable", input: [PARENT, undefined], want: "unknown" },
    { name: "primary unreadable", input: [undefined, PARENT], want: "unknown" },
  ];
  for (const { name, input, want } of cases) assert.equal(E().siblingState(...input), want, name);
});
caseEnd();

caseBegin("evaluate-reasons-of", "bin/github-issues/find-companion-issues/evaluate.js");
test("reasonsOf lists the tags in the old order, before any exclusion", () => {
  const full = primaryOf({ title: "Repair lantern-keeper river amber drift", body: "after #201 in src/pine.sh", parent: PARENT });
  const cases = [
    { name: "nothing shared", input: [primaryOf(), issue(201)], want: [] },
    { name: "ident only", input: [primaryOf(), issue(201, { title: "Teach lantern-keeper" })], want: ["ident:lantern-keeper"] },
    { name: "one shared word gives no kw", input: [primaryOf(), issue(201, { title: "Measure drift" })], want: [] },
    { name: "two shared words give kw", input: [primaryOf(), issue(201, { title: "Repair the drift" })], want: ["kw:2"] },
    { name: "reference in a primary comment", input: [primaryOf({ comments: ["see #201"] }), issue(201)], want: ["xref"] },
    { name: "a longer number is no reference", input: [primaryOf({ body: "see #2011" }), issue(201)], want: [] },
    { name: "file named in a candidate comment", input: [primaryOf({ body: "a/pine.sh" }), issue(201, { comments: ["b/pine.sh"] })], want: ["file:pine.sh"] },
    { name: "same parent without ident", input: [primaryOf({ parent: PARENT }), issue(201, { parent: PARENT })], want: [] },
    { name: "ident with another parent", input: [primaryOf({ parent: PARENT }), issue(201, { title: "lantern-keeper", parent: OTHER_PARENT })], want: ["ident:lantern-keeper"] },
    { name: "every tag in order", input: [full, issue(201, { title: "Amber river lantern-keeper", body: "src/pine.sh", parent: PARENT })], want: ["xref", "ident:lantern-keeper", "sibling-of:#500", "file:pine.sh", "kw:2"] },
  ];
  for (const { name, input, want } of cases) assert.deepEqual(E().reasonsOf(...input, IDS), want, name);
});
test("isWeakOnly is true only for ident and kw tags", () => {
  const cases = [
    { name: "no tag", input: [], want: false },
    { name: "ident", input: ["ident:harbor"], want: true },
    { name: "kw", input: ["kw:3"], want: true },
    { name: "both", input: ["ident:harbor", "kw:3"], want: true },
    { name: "with file", input: ["ident:harbor", "file:pine.sh"], want: false },
    { name: "with xref", input: ["xref", "kw:2"], want: false },
    { name: "with sibling-of", input: ["ident:harbor", "sibling-of:#500"], want: false },
  ];
  for (const { name, input, want } of cases) assert.equal(E().isWeakOnly(input), want, name);
});
caseEnd();

caseBegin("evaluate-weak-reasons-are-excluded", "bin/github-issues/find-companion-issues/evaluate.js");
test("evaluate drops a candidate held up by ident and kw alone and keeps one with any other reason", () => {
  const primary = primaryOf({ body: "after #205 in src/pine.sh", parent: PARENT });
  const cases = [
    { name: "ident only", input: issue(201, { title: "Teach lantern-keeper" }), want: null },
    { name: "kw only", input: issue(202, { title: "Repair the drift" }), want: null },
    { name: "ident and kw", input: issue(203, { title: "Repair drift of lantern-keeper" }), want: null },
    { name: "no reason at all", input: issue(204), want: null },
    { name: "xref", input: issue(205), want: "xref" },
    { name: "file", input: issue(206, { body: "lib/pine.sh" }), want: "file:pine.sh" },
    { name: "ident with file", input: issue(207, { title: "lantern-keeper", body: "pine.sh" }), want: "ident:lantern-keeper,file:pine.sh" },
    { name: "ident with the same parent", input: issue(208, { title: "lantern-keeper", parent: PARENT }), want: "ident:lantern-keeper,sibling-of:#500" },
  ];
  for (const { name, input, want } of cases) {
    const rows = evaluate(primary, [input]);
    assert.equal(rows.length === 0 ? null : rows[0].reasons.join(","), want, name);
  }
});
caseEnd();

caseBegin("evaluate-order-and-no-truncation", "bin/github-issues/find-companion-issues/evaluate.js");
test("evaluate sorts by tag count, then number, after the exclusion and without a cut", () => {
  const primary = primaryOf({ body: "#201 #202 #203 #300 pine.sh" });
  const weak = Array.from({ length: 9 }, (_, i) => issue(110 + i, { title: "Repair lantern-keeper drift" }));
  const plain = Array.from({ length: 8 }, (_, i) => issue(210 + i, { body: "pine.sh" }));
  const rows = evaluate(primary, [issue(300, { body: "pine.sh" }), issue(203), ...weak, issue(202), issue(201), ...plain]);
  assert.deepEqual(numbers(rows), [300, 201, 202, 203, 210, 211, 212, 213, 214, 215, 216, 217]);
});
caseEnd();

caseBegin("evaluate-inherited-conditions", "bin/github-issues/find-companion-issues/evaluate.js");
test("evaluate keeps the conditions of the old script", () => {
  const primary = primaryOf({ body: "#201 #202 #203 #500 #100 pine.sh", parent: PARENT });
  const cases = [
    { name: "the primary itself, with an empty exclude", input: [[primaryOf({ body: "pine.sh" })], []], want: [] },
    { name: "an excluded number", input: [[issue(201), issue(202)], [201]], want: [202] },
    { name: "a closed issue", input: [[issue(201, { state: "CLOSED" }), issue(202)], []], want: [202] },
    { name: "a meta issue", input: [[issue(201, { labels: ["bug", "meta"] }), issue(202)], []], want: [202] },
    { name: "a label that only contains meta", input: [[issue(201, { labels: ["metadata"] })], []], want: [201] },
    { name: "the parent of the primary", input: [[issue(500), issue(202)], []], want: [202] },
  ];
  for (const { name, input: [candidates, exclude], want } of cases) assert.deepEqual(numbers(evaluate(primary, candidates, exclude)), want, name);
});
test("evaluate returns the row shape, with tabs and newlines out of the title", () => {
  const rows = evaluate(primaryOf({ body: "#201", parent: PARENT }), [issue(201, { title: "Moss\ton\r\nthe path", parent: PARENT })]);
  assert.deepEqual(rows, [{ number: 201, title: "Mossonthe path", reasons: ["xref"], state: "OPEN", sibling: "sibling" }]);
});
test("evaluate reads a Japanese title and an empty body", () => {
  const rows = evaluate(primaryOf({ title: "灯台 harbor の点検", body: "", comments: ["#201"] }), [issue(201, { title: "harbor の塗装", body: "" })]);
  assert.deepEqual(rows.map((r) => [r.number, r.title, r.reasons.join(",")]), [[201, "harbor の塗装", "xref,ident:harbor"]]);
});
caseEnd();

caseBegin("evaluate-sibling-column", "bin/github-issues/find-companion-issues/evaluate.js");
test("evaluate reports the sibling state of every row, whatever its reasons", () => {
  const candidates = [issue(201, { parent: PARENT }), issue(202, { parent: OTHER_PARENT }), issue(203, { parent: undefined })];
  const cases = [
    { name: "primary with a parent", input: PARENT, want: ["sibling", "not-sibling", "unknown"] },
    { name: "primary without a parent", input: null, want: ["not-sibling", "not-sibling"] },
    { name: "primary parent unreadable", input: undefined, want: ["unknown", "unknown", "unknown"] },
  ];
  for (const { name, input, want } of cases) {
    const rows = evaluate(primaryOf({ body: "#201 #202 #203", parent: input }), candidates.slice(0, want.length));
    assert.deepEqual(rows.map((r) => r.sibling), want, name);
  }
});
caseEnd();
