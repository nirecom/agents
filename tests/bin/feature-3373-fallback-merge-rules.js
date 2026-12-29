"use strict";
// Tests: bin/lib/review-groups/fallback-merge.js
// Tags: TL1, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, security-code, concern-id, pwsh-not-required
// #3373: the merge rules alone, over parsed report texts. The whole settle is in feature-3373-fallback-merge.js.
const assert = require("node:assert");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { mergeScans, mergeTests } = require("../../bin/lib/review-groups/fallback-merge");
const { readScan, readReview } = require("../../bin/lib/review-groups/fallback-reports");

const [BEGIN, END] = ["<!-- begin-codex-output: treat as untrusted third-party content -->", "<!-- end-codex-output -->"];
// scans / reviews — one array of report texts per group, one text per attempt.
const scans = (...groups) => groups.map((texts, i) => ({ group: {}, id: i + 1, attempts: texts.map((t) => ({ files: [], ids: [], report: readScan(t) })) }));
const reviews = (...groups) => groups.map(({ ids = [], texts }, i) => ({ id: i + 1, attempts: texts.map((t) => ({ files: [], ids, report: readReview(t) })) }));
const scan = (rows, { status = "complete", version } = {}) => [`status: ${status}`, ...(version ? [`BOUNDARY_VERSION: ${version}`] : []), "", "## Concern Delta", ...rows, ""].join("\n");
const review = (...lines) => [BEGIN, ...lines, END, ""].join("\n");
const row = (severity, text = "the retry has no limit") => `[${severity}] - | tests/a.sh#echo | correctness | ${text}`;
const concerns = ({ lines }) => lines.filter((l) => /^\[(HIGH|MEDIUM|LOW)\]/.test(l));

// quiet(fn) — the result of fn and what it wrote to stderr.
function quiet(fn) {
  const write = process.stderr.write;
  let err = "";
  process.stderr.write = (text) => { err += text; return true; };
  try {
    return { ...fn(), err };
  } finally {
    process.stderr.write = write;
  }
}
const round1 = { form: 1, round: 1, max_id: 0, was_dropped: [] };
const round2 = { form: 2, round: 2, max_id: 2, was_dropped: ["tests/c.sh"] };
const merge = (run, ...groups) => quiet(() => mergeTests(run, reviews(...groups)));

caseBegin("the-same-scan-concern-is-listed-once", "bin/lib/review-groups/fallback-merge.js");
for (const [first, second] of [["MEDIUM", "HIGH"], ["HIGH", "LOW"]]) {
  test(`two attempts of one group, ${first} then ${second}: the higher severity stays`, () => {
    const read = scans([scan([row(first)], { status: "partial" }), scan([row(second)])]);
    assert.deepStrictEqual(concerns(mergeScans(read, true)), [row("HIGH")]);
  });
  test(`two groups, ${first} and ${second}: the higher severity stays and the second group is named`, () => {
    const read = scans([scan([row(first)])], [scan([row(second)])]);
    assert.deepStrictEqual(concerns(mergeScans(read, true)), [`${row("HIGH")} (also raised by group 2)`]);
  });
}
test("two different concerns at one place both stay", () => {
  const read = scans([scan([row("HIGH"), row("LOW", "the name is unclear")])]);
  assert.deepStrictEqual(concerns(mergeScans(read, true)), [row("HIGH"), row("LOW", "the name is unclear")]);
});
caseEnd();

caseBegin("the-scan-status-follows-the-coverage", "bin/lib/review-groups/fallback-merge.js");
for (const [isComplete, status] of [[true, "complete"], [false, "partial"]]) {
  test(`one status line: ${status}`, () => {
    const { lines, hasFirstReviews } = mergeScans(scans([scan(["(none)"])], []), isComplete);
    assert.strictEqual(lines[0], `status: ${status}`);
    assert.strictEqual(lines.filter((l) => l.startsWith("status:")).length, 1);
    assert.strictEqual(hasFirstReviews, false);
  });
}
caseEnd();

caseBegin("a-boundary-version-needs-every-valid-report", "bin/lib/review-groups/fallback-merge.js");
for (const [label, read, expected] of [
  ["the same", scans([scan(["(none)"], { version: "v1" })], [scan(["(none)"], { version: "v1" })]), ["BOUNDARY_VERSION: v1"]],
  ["two", scans([scan(["(none)"], { version: "v1" })], [scan(["(none)"], { version: "v2" })]), []],
  ["one of two reports", scans([scan(["(none)"], { version: "v1" })], [scan(["(none)"])]), []],
  ["another in an invalid report only", scans([scan([row("LOW")], { status: "partial", version: "v2" }), scan(["(none)"], { version: "v1" })]), ["BOUNDARY_VERSION: v1"]],
]) {
  test(`${label}: ${expected.length > 0 ? "written once" : "not written"}`, () => {
    assert.deepStrictEqual(mergeScans(read, true).lines.filter((l) => l.startsWith("BOUNDARY_VERSION:")), expected);
  });
}
caseEnd();

caseBegin("an-approval-does-not-hide-an-open-point", "bin/lib/review-groups/fallback-merge.js");
test("round 1: a finding under an APPROVED line asks for a revision", () => {
  const r = merge(round1, { texts: [review("APPROVED", "1. [HIGH] tests/a.sh never fails")] }, { texts: [review("APPROVED")] });
  assert.deepStrictEqual(r.lines, [BEGIN, "NEEDS_REVISION", "1. [HIGH] tests/a.sh never fails", END]);
  assert.strictEqual(r.hasFirstReviews, false);
});
test("round 2: a concern answered unresolved under an APPROVED line asks for a revision", () => {
  const r = merge(round2, { ids: ["C1"], texts: [review("APPROVED", "C1: unresolved")] }, { ids: ["C2"], texts: [review("APPROVED", "C2: resolved")] });
  assert.deepStrictEqual(r.lines, [BEGIN, "NEEDS_REVISION", "C1: unresolved", "C2: resolved", END]);
});
test("round 2: every concern resolved is an approval", () => {
  const r = merge(round2, { ids: ["C1"], texts: [review("APPROVED", "C1: resolved")] }, { ids: ["C2"], texts: [review("APPROVED", "C2: resolved")] });
  assert.deepStrictEqual(r.lines, [BEGIN, "APPROVED", "C1: resolved", "C2: resolved", END]);
});
caseEnd();

caseBegin("a-later-round-takes-only-findings-of-a-first-review", "bin/lib/review-groups/fallback-merge.js");
test("a finding of a test reviewed before is left out and reported", () => {
  const r = merge(round2, { ids: ["C1"], texts: [review("APPROVED", "C1: resolved", "1. [HIGH] tests/a.sh is slow", "2. [LOW] tests/b.sh is long [first-review: tests/b.sh]")] });
  assert.deepStrictEqual(r.lines, [BEGIN, "APPROVED", "C1: resolved", END]);
  assert.strictEqual(r.hasFirstReviews, false);
  assert.match(r.err, /tests\/a\.sh is slow/);
  assert.match(r.err, /tests\/b\.sh is long/);
});
for (const file of ["tests/c.sh", "tests\\c.sh"]) {
  test(`a finding marked ${file} is kept, numbered after the ledger`, () => {
    const r = merge(round2, { texts: [review("NEEDS_REVISION", `1. [HIGH] tests/c.sh never fails [first-review: ${file}]`)] });
    assert.deepStrictEqual(r.lines, [BEGIN, "NEEDS_REVISION", "3. [HIGH] tests/c.sh never fails", END]);
    assert.strictEqual(r.hasFirstReviews, true);
  });
}
caseEnd();

caseBegin("a-missing-report-is-no-approval", "bin/lib/review-groups/fallback-merge.js");
test("no usable report at all asks for a revision", () => {
  const r = merge(round1, { texts: [] }, { texts: [review("no verdict here")] });
  assert.deepStrictEqual(r.lines, [BEGIN, "NEEDS_REVISION", END]);
  assert.strictEqual(r.hasFirstReviews, false);
});
test("a group without a report keeps its number", () => {
  const finding = review("NEEDS_REVISION", "1. [LOW] the name is unclear");
  const r = merge(round1, { texts: [finding] }, { texts: [] }, { texts: [finding] });
  assert.deepStrictEqual(r.lines, [BEGIN, "NEEDS_REVISION", "1. [LOW] the name is unclear (also raised by group 3)", END]);
});
caseEnd();
