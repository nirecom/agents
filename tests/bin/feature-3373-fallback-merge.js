"use strict";
// Tests: bin/lib/review-groups/merge-tests.js, bin/lib/review-groups/merge-concerns.js, bin/lib/review-groups/fallback-settle.js, bin/lib/review-groups/fallback-reports.js
// Tags: TL2, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, security-code, concern-id, test-lang-exception:e2e, pwsh-not-required
// #3373 Step 9: the group reports become one report the loop reads, and an earlier concern is judged by its own group.
// TL3 gap: no real subagent writes the reports.
const assert = require("node:assert");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { Run, briefed, body, testReport, scanReport, put, section } = require("./feature-3373-fallback/fixture");

const [A, B, C] = ["tests/a.sh", "tests/b.sh", "tests/c.sh"];
const ALL = [A, B, C];
const TWO = { [A]: body("alpha"), [B]: body("beta") };
const two = (format) => briefed(format, format, TWO);
// answer(groups, texts) — one report per group, in group order.
function answer(fx, ...texts) {
  assert.strictEqual(fx.groups.length, texts.length, "precondition: one group per answer");
  fx.groups.forEach((g, i) => put(g, texts[i]));
}
const lines = (r) => r.merged.split(/\r?\n/);
const numbered = (r) => lines(r).filter((l) => /^C?\d+\. /.test(l));
const scanLine = (sev, file, text) => `[${sev}] - | ${file}#echo | correctness | ${text}`;

caseBegin("merge-tests-is-the-merge-the-codex-review-uses", "bin/lib/review-groups/merge-tests.js");
test("mixed verdicts ask for a revision and the findings are numbered anew", () => {
  const { mergeTestReviews } = require("../../bin/lib/review-groups/merge-tests");
  const merged = mergeTestReviews([["APPROVED"], ["NEEDS_REVISION", "1. [HIGH] tests/a.sh never fails"], ["NEEDS_REVISION", "1. [LOW] tests/b.sh has an unclear name"]]);
  assert.deepStrictEqual(merged, ["NEEDS_REVISION", "1. [HIGH] tests/a.sh never fails", "2. [LOW] tests/b.sh has an unclear name"]);
});
caseEnd();

caseBegin("a-concern-line-is-read-in-one-place", "bin/lib/review-groups/merge-concerns.js");
test("parseConcern gives the fields of an anchored line and null for a torn one", () => {
  const { parseConcern } = require("../../bin/lib/review-groups/merge-concerns");
  const c = parseConcern("[HIGH] C3 | tests/a.sh#echo | correctness | the retry has no limit");
  assert.deepStrictEqual([c.severity, c.id, c.file, c.anchor, c.category, c.text], ["HIGH", "C3", A, "echo", "correctness", "the retry has no limit"]);
  for (const torn of ["[HIGH] - | tests/a.sh#ec", "the retry has no limit", ""]) assert.strictEqual(parseConcern(torn), null, JSON.stringify(torn));
});
test("splitDelta parts the text before the delta from the delta", () => {
  const { splitDelta } = require("../../bin/lib/review-groups/merge-concerns");
  const line = scanLine("LOW", A, "the name is unclear");
  const { body: before, section } = splitDelta(["status: complete", "", "## Concern Delta", line]);
  assert.ok(before.includes("status: complete"));
  assert.ok(!before.includes(line));
  assert.ok(section.includes(line));
});
caseEnd();

caseBegin("findings-of-two-groups-keep-apart", "bin/lib/review-groups/fallback-settle.js");
test("test-review: two findings numbered 1 become 1 and 2, also in the C<N>. form", () => {
  const fx = two("test-review");
  answer(fx, testReport(["NEEDS_REVISION", "1. [HIGH] tests/a.sh never fails"], [A, B]), testReport(["NEEDS_REVISION", "C1. [LOW] tests/b.sh has an unclear name"], [A, B]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.deepStrictEqual(numbered(r), ["1. [HIGH] tests/a.sh never fails", "2. [LOW] tests/b.sh has an unclear name"]);
  assert.ok(lines(r).includes("NEEDS_REVISION"));
});
test("test-review: an approval beside a round 1 HIGH keeps the revision and the unmarked HIGH", () => {
  const fx = two("test-review");
  answer(fx, testReport(["APPROVED"], [A, B]), testReport(["NEEDS_REVISION", "1. [HIGH] tests/b.sh never fails"], [A, B]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.deepStrictEqual(numbered(r), ["1. [HIGH] tests/b.sh never fails"]);
  assert.ok(!lines(r).includes("APPROVED"));
});
test("security-code: a group with nothing to say does not hide the finding of the other", () => {
  const fx = two("security-code");
  const finding = scanLine("HIGH", B, "the retry has no limit");
  answer(fx, scanReport("complete"), scanReport("complete", [finding]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.deepStrictEqual(lines(r).filter((l) => /\[(HIGH|MEDIUM|LOW)\]/.test(l)).map((l) => l.replace(/^- /, "")), [finding]);
});
caseEnd();

caseBegin("a-report-cut-off-in-its-delta-keeps-its-whole-lines", "bin/lib/review-groups/fallback-reports.js");
test("security-code: the readable line survives, the torn line does not, the group stays unreviewed", () => {
  const fx = two("security-code");
  const whole = scanLine("HIGH", B, "the retry has no limit");
  const cut = `status: partial\n\n## Concern Delta\n${whole}\n[MEDIUM] - | tests/b.sh#ec`;
  answer(fx, scanReport("complete"), cut);
  const r = fx.settleToEnd();
  assert.strictEqual(r.completeness, "PARTIAL", r.err);
  assert.ok(r.merged.includes(whole));
  assert.ok(!r.merged.includes("tests/b.sh#ec\n") && !/\[MEDIUM\]/.test(r.merged));
});
caseEnd();

caseBegin("the-boundary-version-is-kept-only-when-every-group-gave-the-same", "bin/lib/review-groups/fallback-reports.js");
test("security-code: one value is written once, two values are not written", () => {
  const fx = two("security-code");
  const versioned = (v) => scanReport("complete").replace("status: complete\n", `status: complete\nBOUNDARY_VERSION: ${v}\n`);
  answer(fx, versioned("v1"), versioned("v1"));
  assert.deepStrictEqual(lines(fx.settle()).filter((l) => l.startsWith("BOUNDARY_VERSION:")), ["BOUNDARY_VERSION: v1"]);
  fx.rewind();
  answer(fx, versioned("v1"), versioned("v2"));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.ok(!/^BOUNDARY_VERSION:/m.test(r.merged));
});
caseEnd();

// Round 2 with two open concerns (C1 of a.sh, C2 of b.sh) and c.sh never reviewed.
let second;
function roundTwo() {
  if (!second) {
    second = new Run("test-review", { [A]: body("alpha"), [B]: body("beta"), [C]: body("gamma") });
    second.seedRound1({ concerns: [["HIGH", "tests/a.sh never fails"], ["LOW", "tests/b.sh has an unclear name"]], dropped: [C] });
    second.first = second.brief();
    second.mark();
  }
  assert.strictEqual(second.first.rc, 0, second.first.err);
  assert.strictEqual(second.groups.length, 3, "precondition: one group per file");
  second.rewind();
  return second;
}
// say(fx, answers) — each group answers with the lines keyed by the text its input holds, else APPROVED.
function say(fx, answers) {
  for (const g of fx.groups) {
    const key = Object.keys(answers).find((k) => new RegExp(k).test(g.text));
    put(g, testReport(key ? answers[key] : ["APPROVED"], ALL));
  }
}

caseBegin("an-earlier-concern-is-answered-by-its-own-group", "bin/lib/review-groups/fallback-settle.js");
test("C1 resolved by its group stays resolved when another group calls it unresolved", () => {
  const fx = roundTwo();
  say(fx, { "\\bC1\\b": ["APPROVED", "C1: resolved"], "\\bC2\\b": ["NEEDS_REVISION", "C1: unresolved", "C2: unresolved"] });
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.deepStrictEqual(lines(r).filter((l) => /^C\d+:/.test(l)).sort(), ["C1: resolved", "C2: unresolved"]);
  assert.match(r.err, /C1/, "the dropped answer is reported");
});
caseEnd();

caseBegin("a-resend-asks-only-about-the-tests-left-out", "bin/lib/review-groups/fallback-settle.js");
test("one group of three tests: only the undeclared one and its own concern are sent again", () => {
  const fx = new Run("test-review", { [A]: body("alpha"), [B]: body("beta"), [C]: body("gamma") }, { env: { CODEX_REVIEW_MAX_DIFF_LINES: "5000" } });
  fx.seedRound1({ concerns: [["HIGH", "tests/a.sh never fails"], ["LOW", "tests/b.sh has an unclear name"]], dropped: [C] });
  const brief = fx.brief();
  assert.strictEqual(brief.rc, 0, brief.err);
  assert.strictEqual(fx.groups.length, 1, "precondition: one group");
  assert.match(fx.groups[0].text, /\bC1\b[^]*\bC2\b/, "precondition: the group is asked about both concerns");
  put(fx.groups[0], testReport(["NEEDS_REVISION", "C1: resolved", "C2: unresolved"], [A, C]));
  const [again, ...others] = fx.settle().groups;
  assert.deepStrictEqual([again && again.id, others.length], [fx.groups[0].id, 0]);
  const targets = section(again.text, "Review targets");
  assert.deepStrictEqual(ALL.filter((p) => targets.includes(p)), [B]);
  assert.deepStrictEqual(["C1", "C2"].filter((id) => new RegExp(`\\b${id}\\b`).test(again.text)), ["C2"]);
  assert.ok(!section(again.text, "First review in this round").includes(C), "the test already read is not asked for again");
  put(again, testReport(["APPROVED", "C2: resolved"], [B]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
});
caseEnd();

const UPSTREAM = "[upstream-inconsistency cause=upstream-gap recommend=B source=detail] section: Step 5 ; quote: «the deletion is sent again» ; downstream: «tests/c.sh» ; defect: the plan names no input ; reason: the test cannot fail";
caseBegin("a-later-round-takes-new-findings-only-for-a-first-review","bin/lib/review-groups/fallback-reports.js");
test("only the finding marked for the never reviewed file stays, numbered after the ledger, without its mark", () => {
  const fx = roundTwo();
  say(fx, {
    "\\bC1\\b": ["NEEDS_REVISION", "C1: unresolved", "1. [HIGH] tests/a.sh has no assertion"],
    "\\bC2\\b": ["NEEDS_REVISION", "C2: resolved", `1. [HIGH] tests/b.sh is slow [first-review: ${B}]`],
    "## First review in this round": ["NEEDS_REVISION", `1. [HIGH] ${UPSTREAM} [first-review: ${C}]`],
  });
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.deepStrictEqual(numbered(r).map((l) => l.replace(/^C/, "")), [`3. [HIGH] ${UPSTREAM}`]);
  assert.match(r.err, /tests\/a\.sh has no assertion/);
  assert.match(r.err, /tests\/b\.sh is slow/);
});
test("a revision whose only findings are left out still settles", () => {
  const fx = roundTwo();
  say(fx, { "\\bC1\\b": ["APPROVED", "C1: resolved"], "\\bC2\\b": ["NEEDS_REVISION", "C2: resolved", "1. [HIGH] tests/b.sh is slow"] });
  const r = fx.settle();
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.completeness, "COMPLETE");
  assert.deepStrictEqual(numbered(r), []);
});
test("an approval whose only finding is left out stays an approval", () => {
  const fx = roundTwo();
  say(fx, { "\\bC1\\b": ["APPROVED the fix holds", "C1: resolved", "1. [HIGH] tests/a.sh has no assertion"], "\\bC2\\b": ["APPROVED", "C2: resolved"] });
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.ok(lines(r).includes("APPROVED"), r.merged);
  assert.ok(!lines(r).includes("NEEDS_REVISION"), r.merged);
  assert.deepStrictEqual(numbered(r), []);
  assert.match(r.err, /tests\/a\.sh has no assertion/);
});
caseEnd();

caseBegin("a-finding-outweighs-the-approval-of-its-own-report", "bin/lib/review-groups/fallback-reports.js");
test("round 1: APPROVED with a reason over a HIGH of the same report is a revision that keeps the HIGH", () => {
  const fx = two("test-review");
  answer(fx, testReport(["APPROVED the tests look fine", "C1. [HIGH] tests/a.sh never fails"], [A, B]), testReport(["APPROVED"], [A, B]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, "COMPLETE", r.err);
  assert.ok(lines(r).includes("NEEDS_REVISION"), r.merged);
  assert.ok(!lines(r).includes("APPROVED"), r.merged);
  assert.deepStrictEqual(numbered(r), ["1. [HIGH] tests/a.sh never fails"]);
});
caseEnd();
