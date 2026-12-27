"use strict";
// Tests: bin/github-issues/find-companion-issues/main.js, bin/github-issues/find-companion-issues/sources.js
// Tags: companion-issues, find-companion-issues, graphql, partial-error, TL2, scope:issue-specific
// #1682: candidates are read 20 per query, and one unreadable issue or field costs only what depends on it.
// gh and wip-state.sh are fakes answering from invented issues (feature-1682-companion/world.js).
// TL3 gap (what this test does NOT catch):
// - the errors, null shapes and page sizes the real GitHub GraphQL API gives;
// - the wip-state.sh check-many contract itself (feature-1682-wip-check-many.sh covers it).
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const assert = require("node:assert/strict");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { createWorld, span, refs, issues, PRIMARY } = require("./feature-1682-companion/world");

const restore = isolate();
const world = createWorld();
after(() => { world.remove(); restore(); });

const PARENT = { number: 500 };
const primary = (patch) => ({ [PRIMARY]: { title: "Plain topic", body: "", ...patch } });
const xrefStore = (numbers, more) => ({ issues: { ...primary({ body: refs(numbers) }), ...issues(numbers) }, ...more });
const numbersOf = (r) => r.rows.map((x) => x.number);
const comments = (count, last) => Array.from({ length: count }, (_, i) => (i === count - 1 ? last : `remark ${i}`));

caseBegin("batch-twenty-candidates-per-query", "bin/github-issues/find-companion-issues/sources.js");
test("20 candidates take one query and 21 take two", () => {
  const cases = [{ name: "20", input: span(201, 20), want: [20] }, { name: "21", input: span(201, 21), want: [20, 1] }];
  for (const { name, input, want } of cases) {
    const r = world.run(xrefStore(input));
    assert.deepEqual([r.status, r.gh("batch").map((c) => c.numbers.length), numbersOf(r)], [0, want, span(201, 5)], `${name}: ${r.stderr}`);
  }
});
test("a failed batch loses only its own candidates and is not tried again", () => {
  const r = world.run(xrefStore(span(201, 21), { rules: [{ kind: "batch", number: 221, do: "fail" }] }));
  assert.deepEqual([r.status, r.unreadable, r.rest, numbersOf(r)], [3, [221], [], span(201, 5)], r.stderr);
  assert.equal(r.gh("batch").length, 2);
});
caseEnd();

caseBegin("batch-one-bad-issue-in-a-query", "bin/github-issues/find-companion-issues/main.js");
test("a number that is no issue is dropped without a word", () => {
  const store = xrefStore([201, 202, 203]);
  store.issues[201] = { missing: true };
  const r = world.run(store);
  assert.deepEqual([r.status, r.unreadable, r.codes, numbersOf(r)], [0, [], [], [202, 203]], r.stderr);
});
test("an issue that answers with another error is listed as UNREADABLE", () => {
  const store = xrefStore([201, 202]);
  store.issues[201] = { nodeError: "SERVICE_UNAVAILABLE" };
  store.issues[202].body = "moss-private-text";
  const r = world.run(store);
  assert.deepEqual([r.status, r.unreadable, r.rest, numbersOf(r)], [3, [201], [], [202]], r.stderr);
  assert.ok(!`${r.stdout}${r.stderr}`.includes("moss-private-text"), "an issue body reached the output");
});
test("past five the unreadable are counted, in the order xref, sibling, search", () => {
  const bad = [301, 302, 205, 206, 201, 202, 203];
  const r = world.run({
    issues: { ...primary({ title: "harbor", body: "#301 #302", parent: PARENT }), ...Object.fromEntries(bad.map((n) => [n, { nodeError: "SERVICE_UNAVAILABLE" }])) },
    children: { 500: [{ number: 205 }, { number: 206 }, { number: 207, state: "closed" }] }, search: { harbor: [201, 202, 203, 205] },
  }, { identifiers: ["harbor"] });
  assert.deepEqual([r.status, r.rows, r.unreadable, r.rest], [3, [], [301, 302, 205, 206, 201], [2]], r.stderr);
});
caseEnd();

caseBegin("batch-comments-past-the-first-hundred", "bin/github-issues/find-companion-issues/sources.js");
test("the 101st comment of the primary and of a candidate both count", () => {
  const r = world.run({
    issues: {
      ...primary({ title: "harbor", body: "src/pine.sh", comments: comments(101, "#202") }),
      201: { title: "One", comments: comments(101, "lib/pine.sh") }, 202: { title: "Two" },
    }, search: { harbor: [201] },
  }, { identifiers: ["harbor"] });
  assert.deepEqual([r.status, r.rows.map((x) => [x.number, x.reason])], [0, [[201, "file:pine.sh"], [202, "xref"]]], r.stderr);
  assert.equal(r.gh("page").length, 2);
});
test("past the page slots the read part is used and comments-truncated is told", () => {
  const long = span(201, 4);
  const r = world.run({ issues: { ...primary({ body: refs(long), comments: comments(401, "end") }), ...issues(long, { comments: comments(501, "end") }) } });
  assert.deepEqual([r.status, numbersOf(r), r.unreadable], [3, long, []], r.stderr);
  assert.ok(r.codes.includes("comments-truncated"), r.stdout);
  const pages = r.gh("page").map((c) => c.numbers.includes(PRIMARY));
  assert.deepEqual([pages.filter(Boolean).length, pages.filter((p) => !p).length], [2, 3]);
});
caseEnd();

caseBegin("batch-partial-errors-of-a-candidate", "bin/github-issues/find-companion-issues/main.js");
test("each unreadable field of a candidate costs what the table says", () => {
  const E = "SERVICE_UNAVAILABLE";
  const r = world.run({
    issues: {
      ...primary({ title: "harbor", body: "#201 #202 #203 #204 src/pine.sh", parent: PARENT }), ...issues(span(201, 11)),
      201: { title: "parent unreadable", err: { parent: E } },
      202: { title: "readable", parent: PARENT },
      203: { title: "comments unreadable, xref", err: { comments: E } },
      204: { title: "second page unreadable, xref", comments: comments(101, "end"), err: { page2: E } },
      205: { title: "comments unreadable, file", body: "lib/pine.sh", err: { comments: E } },
      206: { title: "comments unreadable, nothing else", err: { comments: E } },
      207: { title: "second page unreadable, nothing else", comments: comments(101, "end"), err: { page2: E } },
      208: { title: "t", body: "pine.sh", err: { title: E } }, 209: { title: "b", body: "pine.sh", err: { body: E } },
      210: { title: "s", body: "pine.sh", err: { state: E } }, 211: { title: "l", body: "pine.sh", err: { labels: E } },
    }, search: { harbor: span(205, 7) },
  }, { identifiers: ["harbor"], args: ["--max-candidates", "20"] });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(r.rows.map((x) => [x.number, x.reason, x.sibling]), [
    [201, "xref", "unknown"], [202, "xref", "sibling"], [203, "xref", "not-sibling"], [204, "xref", "not-sibling"], [205, "file:pine.sh", "not-sibling"],
  ]);
  assert.deepEqual([r.unreadable, r.rest], [span(206, 5), [1]]);
  assert.deepEqual([r.codes, r.reasons.filter((c) => r.codes.includes(c))], [["comments-truncated", "parent-lookup-failed"], ["comments-truncated", "parent-lookup-failed"]]);
});
caseEnd();

caseBegin("batch-partial-errors-of-the-primary", "bin/github-issues/find-companion-issues/main.js");
test("each unreadable field of the primary costs what the table says", () => {
  const E = "SERVICE_UNAVAILABLE";
  const candidate = { 201: { title: "One", parent: PARENT } };
  const cases = [
    { name: "parent", input: { body: "#201", parent: PARENT, err: { parent: E } }, want: [3, ["parent-lookup-failed"], [[201, "unknown"]]] },
    { name: "comments", input: { body: "#201", comments: ["#202"], err: { comments: E } }, want: [3, ["comments-truncated"], [[201, "not-sibling"]]] },
    { name: "second comments page", input: { comments: ["#201", ...comments(100, "#202")], err: { page2: E } }, want: [3, ["comments-truncated"], [[201, "not-sibling"]]] },
    { name: "title", input: { body: "#201", err: { title: E } }, want: [4, null, []] },
    { name: "body", input: { comments: ["#201"], err: { body: E } }, want: [4, null, []] },
  ];
  for (const { name, input, want } of cases) {
    const r = world.run({ issues: { ...primary(input), ...candidate, ...issues([202]) } });
    assert.deepEqual([r.status, want[1] && r.codes, r.rows.map((x) => [x.number, x.sibling])], want, `${name}: ${r.stderr}`);
  }
});
test("a failed sibling list is told, and the sibling column still comes from the candidates", () => {
  const r = world.run({
    issues: { ...primary({ title: "harbor", body: "#201 #202", parent: PARENT }), 201: { title: "harbor paint", parent: PARENT }, 202: { title: "Two" } },
    children: { 500: [{ number: 201 }] }, rules: [{ kind: "siblings", do: "fail" }],
  }, { identifiers: ["harbor"] });
  assert.equal(r.status, 3, r.stderr);
  assert.ok(r.codes.includes("parent-lookup-failed"), r.stdout);
  assert.deepEqual(r.rows.map((x) => [x.number, x.reason, x.sibling]), [[201, "xref,ident:harbor,sibling-of:#500", "sibling"], [202, "xref", "not-sibling"]]);
});
caseEnd();

caseBegin("batch-siblings-of-a-cut-or-mixed-list", "bin/github-issues/find-companion-issues/sources.js");
// Only the sibling list names 201-203; the shared file name then makes a row of each that was read.
const siblingStore = (children, more) => ({
  issues: { ...primary({ body: "src/pine.sh", parent: PARENT }), ...issues([201, 202, 203], { body: "lib/pine.sh", parent: PARENT }) },
  children: { 500: children }, ...more,
});
test("a sibling list that fails midway keeps its complete lines and not the cut one", () => {
  const children = [201, 202, 203].map((number) => ({ number }));
  const whole = world.run(siblingStore(children));
  assert.deepEqual([whole.status, whole.codes, numbersOf(whole)], [0, [], [201, 202, 203]], whole.stderr);
  const r = world.run(siblingStore(children, { rules: [{ kind: "siblings", do: "cut" }] }));
  assert.deepEqual([r.status, r.codes, numbersOf(r)], [3, ["parent-lookup-failed"], [201, 202]], r.stderr);
});
test("a sibling that only the second page of the list names is a candidate", () => {
  // gh gives 30 sub-issues a page; closed ones fill the first.
  const firstPage = span(301, 30).map((number) => ({ number, state: "closed" }));
  const r = world.run(siblingStore([...firstPage, { number: 201 }]));
  assert.deepEqual([r.status, r.codes, numbersOf(r)], [0, [], [201]], r.stderr);
});
test("a sub-issue of another repository does not bring in the local issue of the same number", () => {
  const r = world.run(siblingStore([{ number: 201, repo: "acme/orchard" }, { number: 202, repo: "Acme/Lantern" }, { number: 203 }]));
  assert.deepEqual([r.status, r.gh("batch").map((c) => c.numbers), numbersOf(r)], [0, [[202, 203]], [202, 203]], r.stderr);
});
caseEnd();

caseBegin("batch-failures-that-leave-no-candidates", "bin/github-issues/find-companion-issues/main.js");
test("without the repo name or the primary the run ends in exit 4 with no candidate row", () => {
  const cases = [
    { name: "repo view fails", input: xrefStore([201], { rules: [{ kind: "repo", do: "fail" }] }) },
    { name: "primary query fails", input: xrefStore([201], { rules: [{ kind: "primary", do: "fail" }] }) },
    { name: "primary answer is no JSON", input: xrefStore([201], { rules: [{ kind: "primary", do: "garbage" }] }) },
    { name: "primary does not exist", input: { issues: { [PRIMARY]: { missing: true } } } },
  ];
  for (const { name, input } of cases) {
    const r = world.run(input);
    assert.deepEqual([r.status, r.rows, r.reported], [4, [], r.gh().length], `${name}: ${r.stderr}`);
  }
});
caseEnd();

caseBegin("batch-wip-filter-over-the-whole-ranking", "bin/github-issues/find-companion-issues/main.js");
test("30 candidates held by others do not hide the 31st, and all held gives an empty success", () => {
  const all = span(201, 31);
  const cases = [
    { name: "31st is free", input: { default: "other", byNumber: { 231: "none" } }, want: [231] },
    { name: "all held", input: { default: "other" }, want: [] },
  ];
  for (const { name, input, want } of cases) {
    const r = world.run(xrefStore(all, { wip: input }));
    assert.deepEqual([r.status, r.codes, numbersOf(r)], [0, [], want], `${name}: ${r.stderr}`);
    assert.deepEqual(r.wip.map((w) => [w.verb, w.need, w.numbers]), [["check-many", 5, all]], name);
  }
});
test("a candidate whose holder is not confirmed stays in its rank as unverified", () => {
  const cases = [
    { name: "unknown verdict", input: { byNumber: { 202: "unknown", 203: "same" } }, want: ["checked", "unverified", "checked"] },
    { name: "check stopped early", input: { stopAfter: 1, stopReason: "call-cap" }, want: ["checked", "unverified", "unverified"] },
    { name: "check could not start", input: { rc: 1 }, want: ["unverified", "unverified", "unverified"] },
  ];
  for (const { name, input, want } of cases) {
    const r = world.run(xrefStore([201, 202, 203], { wip: input }));
    assert.deepEqual([r.status, r.rows.map((x) => x.wip), numbersOf(r)], [3, want, [201, 202, 203]], `${name}: ${r.stderr}`);
    assert.ok(r.codes.includes("wip-unverified") && r.reasons.includes("wip-unverified"), name);
  }
});
caseEnd();

caseBegin("batch-inherited-input-conditions", "bin/github-issues/find-companion-issues/main.js");
test("exclusions, foreign parents and the title clean-up work end to end", () => {
  const store = {
    issues: {
      ...primary({ title: "harbor", body: "#201 #202 #203", parent: { number: 203, repo: "acme/orchard" } }),
      ...issues([201]), 202: { title: "Moss\ton the\npath" }, 203: { title: "Same number as a foreign parent" },
    }, search: { harbor: [PRIMARY] },
  };
  const r = world.run(store, { identifiers: ["harbor"], args: ["--exclude", " 201 , abc,"] });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.split("\n").filter(Boolean).map((l) => l.split("\t").slice(0, 4)), [
    ["202", "Mosson thepath", "xref", "OPEN"], ["203", "Same number as a foreign parent", "xref", "OPEN"],
  ]);
  assert.equal(r.gh("siblings").length, 0);
});
test("without identifiers nothing is searched and no candidate means an empty success", () => {
  const r = world.run({ issues: primary({ title: "harbor meadow" }), search: { harbor: [201], meadow: [201] } });
  assert.deepEqual([r.status, r.stdout, r.gh("search").length, r.gh("batch").length, r.wip.length], [0, "", 0, 0, 0], r.stderr);
  assert.equal(r.reported, 2);
});
caseEnd();
