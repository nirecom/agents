"use strict";
// Tests: bin/lib/review-groups/fallback-check.js
// Tags: TL2, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, pwsh-not-required
// #3373: a round takes a grouped fallback report only when it is the settled result of the current run.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { Run, body, testReport, put } = require("./feature-3373-fallback/fixture");

const [A, B] = ["tests/a.sh", "tests/b.sh"];
const CLI = "bin/lib/review-groups/fallback-check.js";

// settledRun() — one real brief, settled as COMPLETE and rewound for each test.
let shared;
function settledRun() {
  if (!shared) {
    const fx = new Run("test-review", { [A]: body("alpha"), [B]: body("beta") });
    const brief = fx.brief();
    assert.strictEqual(brief.rc, 0, brief.err);
    fx.groups.forEach((g) => put(g, testReport(["APPROVED"], [A, B])));
    const settled = fx.settle();
    assert.strictEqual(settled.completeness, "COMPLETE", settled.err);
    fx.report = settled.reportPath;
    fx.runDir = path.dirname(fx.run);
    fx.mark();
    shared = fx;
  }
  shared.rewind();
  return shared;
}
const argsOf = (fx, over = {}) => Object.entries({ dir: fx.runDir, session: fx.sid, format: "test-review", report: fx.report, ...over })
  .flatMap(([name, value]) => [`--${name}`, value]);
const check = (fx, over) => fx.node(CLI, ...argsOf(fx, over));
function edit(file, change) {
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...change }));
}
function refused(r, reason) {
  assert.strictEqual(r.rc, 1, r.err);
  assert.match(r.err, reason);
  assert.strictEqual(r.out, "");
}

caseBegin("a-settled-report-is-described", "bin/lib/review-groups/fallback-check.js");
test("the report of the settled run prints its completeness, round and flags", () => {
  const r = check(settledRun());
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, "completeness=COMPLETE\nround=1\nfirst_reviews=0\nwas_dropped=0\n");
});
test("the values come from settled.json", () => {
  const fx = settledRun();
  edit(path.join(fx.runDir, "settled.json"), { completeness: "PARTIAL", round: 2, first_reviews: true, was_dropped: true });
  const r = check(fx);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, "completeness=PARTIAL\nround=2\nfirst_reviews=1\nwas_dropped=1\n");
});
caseEnd();

caseBegin("a-report-that-is-not-the-settled-result-is-refused", "bin/lib/review-groups/fallback-check.js");
test("no run.json", () => {
  const fx = settledRun();
  fs.rmSync(path.join(fx.runDir, "run.json"));
  refused(check(fx), /no brief was made/);
});
test("a run without settled.json", () => {
  const fx = settledRun();
  fs.rmSync(path.join(fx.runDir, "settled.json"));
  refused(check(fx), /not settled/);
});
test("the settled.json of an earlier run", () => {
  const fx = settledRun();
  edit(path.join(fx.runDir, "run.json"), { run_id: "0123456789abcdef" });
  refused(check(fx), /not settled/);
});
for (const [label, over] of [["session", { session: "another-session" }], ["format", { format: "security-code" }]]) {
  test(`another ${label}`, () => refused(check(settledRun(), over), /belongs to another review/));
}
test("another report file, even with the same text", () => {
  const fx = settledRun();
  const copy = path.join(fx.plans, "copy.md");
  fs.copyFileSync(fx.report, copy);
  refused(check(fx, { report: copy }), /another file/);
});
test("a report file that does not exist", () => {
  const fx = settledRun();
  refused(check(fx, { report: path.join(fx.plans, "none.md") }), /cannot read/);
});
test("a report changed after it was settled", () => {
  const fx = settledRun();
  fs.appendFileSync(fx.report, "APPROVED\n");
  refused(check(fx), /changed after it was settled/);
});
test("a sent version changed after the brief", () => {
  const fx = settledRun();
  edit(path.join(fx.runDir, "run.json"), { sent_sha256: "0".repeat(64) });
  refused(check(fx), /changed after the brief/);
});
caseEnd();

caseBegin("a-wrong-argument-is-refused", "bin/lib/review-groups/fallback-check.js");
test("a missing, an unknown and an empty argument exit 2", () => {
  const fx = settledRun();
  const all = argsOf(fx);
  for (const [args, reason] of [
    [all.slice(0, -2), /--report is required/],
    [[...all, "--extra", "1"], /unknown argument: --extra/],
    [all.slice(0, -1), /--report requires a value/],
  ]) {
    const r = fx.node(CLI, ...args);
    assert.strictEqual(r.rc, 2, r.err);
    assert.match(r.err, reason);
    assert.strictEqual(r.out, "");
  }
});
caseEnd();
