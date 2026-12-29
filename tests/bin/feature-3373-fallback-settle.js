"use strict";
// Tests: bin/settle-fallback-review, bin/lib/review-groups/fallback-settle.js, bin/lib/review-groups/fallback-reports.js
// Tags: TL2, scope:issue-specific, issue-3373, review-groups, cc-fallback, test-review, security-code, test-lang-exception:e2e, pwsh-not-required
// lang-check: ignore -- a test path with Japanese characters is an input under test
// #3373 Step 8: which group reports count, the one resend, and the files that stay unreviewed.
// TL3 gap: no real subagent writes the reports. The version check has its own file (-versions).
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { ROOT, Run, briefed, forget, body, testReport, scanReport, put } = require("./feature-3373-fallback/fixture");

const A = "tests/a.sh";
const B = "tests/b.sh";
const TWO = { [A]: body("alpha"), [B]: body("beta") };
const MEDIUM = "[MEDIUM] - | tests/b.sh#echo | correctness | the retry has no limit";
const FINDING = "1. [HIGH] tests/b.sh never fails";

const testTwo = () => briefed("tr2", "test-review", TWO);
const scanTwo = () => briefed("sc2", "security-code", TWO);
const testOne = () => briefed("tr1", "test-review", TWO, { env: { CODEX_REVIEW_MAX_DIFF_LINES: "5000" } });

// pair(fx) — the group that is to review A, then the group that is to review B, as their inputs say before any answer.
function pair(fx) {
  assert.strictEqual(fx.groups.length, 2, "precondition: one group per file");
  const owners = [fx.owner(A, "echo alpha 1"), fx.owner(B, "echo beta 1")];
  assert.notStrictEqual(owners[0].id, owners[1].id, "precondition: the two files are in different groups");
  return owners;
}
const final = (r) => { assert.strictEqual(r.rc, 0, r.err); assert.deepStrictEqual(r.groups, [], "no resend"); };

caseBegin("every-group-answered-settles-at-the-first-call", "bin/settle-fallback-review");
test("test-review: all approved and read is COMPLETE with one merged report", () => {
  const fx = testTwo();
  pair(fx).forEach((g) => put(g, testReport(["APPROVED"], [A, B])));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
  assert.match(r.merged, /^APPROVED/m);
  assert.strictEqual(r.merged.match(/begin-codex-output/g).length, 1);
  assert.match(r.next || "", /prestaged-report|run-fallback-review/);
  assert.deepStrictEqual(fx.dropped(), []);
  const again = fx.settle();
  assert.deepStrictEqual([again.reportPath, again.completeness], [r.reportPath, r.completeness], "a settled run gives the same result");
});
test("security-code: all scans complete is COMPLETE with one status line", () => {
  const fx = scanTwo();
  pair(fx).forEach((g) => put(g, scanReport("complete")));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
  assert.strictEqual(r.merged.match(/^status:/gm).length, 1);
});
caseEnd();

// "" — no report file. Each row: the answer of the group of B, and whether that report counts as valid.
const TEST_ROWS = [
  ["a revision with a readable finding", testReport(["NEEDS_REVISION", FINDING], [A, B]), true],
  ["no report", "", false],
  ["no verdict", testReport([FINDING], [A, B]), false],
  ["a revision that names nothing", testReport(["NEEDS_REVISION"], [A, B]), false],
  ["an unreadable finding line beside a readable one", testReport(["NEEDS_REVISION", FINDING, "2. tests/b.sh has no severity"], [A, B]), false],
  ["INPUT_ERROR", `INPUT_ERROR ${B}\n`, false],
];
const SCAN_ROWS = [
  ["complete with a readable finding", scanReport("complete", [MEDIUM]), true],
  ["partial with a readable finding", scanReport("partial", [MEDIUM]), false],
  ["complete with an unreadable line", scanReport("complete", [MEDIUM, "[MEDIUM] cut off he"]), false],
  ["failed", scanReport("failed"), false],
  ["no status line", scanReport(""), false],
  ["no report", "", false],
  ["INPUT_ERROR", `INPUT_ERROR ${B}\n`, false],
];
caseBegin("only-a-readable-report-counts-as-valid", "bin/lib/review-groups/fallback-reports.js");
for (const [start, rows, good] of [[testTwo, TEST_ROWS, testReport(["APPROVED"], [A, B])], [scanTwo, SCAN_ROWS, scanReport("complete")]]) {
  for (const [label, text, isValid] of rows) {
    test(`${start === testTwo ? "test-review" : "security-code"}: ${label} is ${isValid ? "valid" : "sent again"}`, () => {
      const fx = start();
      const [first, second] = pair(fx);
      put(first, good);
      if (text) put(second, text);
      const r = fx.settle();
      assert.strictEqual(r.rc, 0, r.err);
      assert.deepStrictEqual(r.groups.map((g) => g.id), isValid ? [] : [second.id]);
      if (isValid) {
        assert.strictEqual(r.completeness, "COMPLETE");
      } else {
        assert.strictEqual(r.completeness, undefined, "the run is not settled yet");
        assert.notStrictEqual(r.groups[0].report, second.report, "the second attempt has its own report path");
        assert.ok(r.groups[0].text.length > 0, "the resend has an input");
      }
    });
  }
}
caseEnd();

caseBegin("a-group-is-sent-again-once","bin/lib/review-groups/fallback-settle.js");
test("test-review: a good second answer recovers the group", () => {
  const fx = testTwo();
  const [first, second] = pair(fx);
  put(first, testReport(["APPROVED"], [A, B]));
  put(second, testReport(["no verdict"]));
  put(fx.settle().groups[0], testReport(["APPROVED"], [A, B]));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
});
test("test-review: no second answer settles as PARTIAL and leaves only that group's file", () => {
  const fx = testTwo();
  put(pair(fx)[0], testReport(["APPROVED"], [A, B]));
  assert.strictEqual(fx.settle().groups.length, 1);
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "PARTIAL");
  assert.deepStrictEqual(fx.dropped(), [B]);
});
test("test-review: the readable finding of an invalid first answer survives an approving second one", () => {
  const fx = testTwo();
  const [first, second] = pair(fx);
  put(first, testReport(["APPROVED"], [A, B]));
  put(second, testReport(["NEEDS_REVISION", FINDING, "2. tests/b.sh has no severity"], [A, B]));
  put(fx.settle().groups[0], testReport(["APPROVED"], [A, B]));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
  assert.match(r.merged, /^NEEDS_REVISION/m);
  assert.match(r.merged, /^\d+\. \[HIGH\] tests\/b\.sh never fails/m);
});
test("security-code: the finding of a partial first scan survives an empty second one", () => {
  const fx = scanTwo();
  const [first, second] = pair(fx);
  put(first, scanReport("complete"));
  put(second, scanReport("partial", [MEDIUM]));
  put(fx.settle().groups[0], scanReport("complete"));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
  assert.match(r.merged, /the retry has no limit/);
});
for (const [label, start, answer] of [["test-review", testTwo, ""], ["security-code", scanTwo, scanReport("partial", [MEDIUM])]]) {
  test(`${label}: no valid report at all is ABSENT and leaves the whole input unreviewed`, () => {
    const fx = start();
    for (const attempt of [pair(fx), null]) {
      const groups = attempt || fx.settle().groups;
      assert.strictEqual(groups.length, 2, "both groups are asked");
      if (answer) groups.forEach((g) => put(g, answer));
    }
    const r = fx.settle();
    final(r);
    assert.strictEqual(r.completeness, "ABSENT");
    assert.deepStrictEqual(fx.dropped(), [A, B]);
  });
}
caseEnd();

caseBegin("a-test-not-declared-as-read-is-unreviewed", "bin/lib/review-groups/fallback-settle.js");
test("only the undeclared test is sent again, and its READ: line completes the run", () => {
  const fx = testOne();
  put(fx.groups[0], testReport(["APPROVED"], [A]));
  const resend = fx.settle();
  assert.deepStrictEqual(resend.groups.map((g) => g.id), [fx.groups[0].id]);
  assert.ok(resend.groups[0].text.includes(B));
  put(resend.groups[0], testReport(["APPROVED"], [B]));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "COMPLETE");
});
test("a test declared both as read and as unreviewed is unreviewed", () => {
  const fx = testOne();
  const answer = testReport(["APPROVED", `UNREVIEWED: ${B}`], [A, B]);
  put(fx.groups[0], answer);
  const first = fx.settle();
  first.groups.forEach((g) => put(g, answer));
  const r = first.groups.length > 0 ? fx.settle() : first;
  final(r);
  assert.strictEqual(r.completeness, "PARTIAL");
  assert.deepStrictEqual(fx.dropped(), [B]);
});
test("a test edited after the brief and not declared is not sent again", () => {
  const fx = testOne();
  put(fx.groups[0], testReport(["APPROVED"], [A]));
  fx.stage(B, body("edited"));
  const r = fx.settle();
  fx.stage(B, TWO[B]);
  final(r);
  assert.strictEqual(r.completeness, "PARTIAL");
  assert.deepStrictEqual(fx.dropped(), [B]);
});
caseEnd();

caseBegin("a-file-a-scanner-declares-unreviewed-is-dropped-without-a-resend", "bin/lib/review-groups/fallback-settle.js");
test("security-code: UNREVIEWED: names the one file that stays unreviewed", () => {
  const fx = scanTwo();
  pair(fx).forEach((g) => put(g, `${scanReport("complete")}\n${g.text.includes("echo beta 1") ? `UNREVIEWED: ${B}\n` : ""}`));
  const r = fx.settle();
  final(r);
  assert.strictEqual(r.completeness, "PARTIAL");
  assert.deepStrictEqual(fx.dropped(), [B]);
});
caseEnd();

const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
  const p = path.join(e.parentPath || e.path, e.name);
  return `${p}\n${fs.readFileSync(p, "utf8")}`;
}).sort();
caseBegin("list-only-reads", "bin/settle-fallback-review");
test("--list twice prints the groups and the approved plan, changes nothing and uses up no resend", () => {
  const fx = testTwo();
  const before = [...files(fx.plans), ...files(fx.state)];
  const one = fx.settle("--list");
  const two = fx.settle("--list");
  assert.deepStrictEqual([one.rc, two.rc], [0, 0], one.err);
  assert.strictEqual(two.out, one.out);
  assert.deepStrictEqual(one.groups.map((g) => [g.id, g.input, g.report]), fx.groups.map((g) => [g.id, g.input, g.report]));
  assert.match(one.out, /^APPROVED_PLAN\t/m);
  assert.deepStrictEqual([...files(fx.plans), ...files(fx.state)], before, "no file changed");
  assert.strictEqual(fx.settle().groups.length, 2, "the first settle still resends");
});
caseEnd();

caseBegin("a-report-of-another-run-is-not-read", "bin/lib/review-groups/fallback-settle.js");
test("a report at the path of the previous brief leaves the new run unanswered", () => {
  const fx = testOne();
  const old = fx.groups[0];
  assert.strictEqual(fx.brief().rc, 0);
  put(old, testReport(["APPROVED"], [A, B]));
  const r = fx.settle();
  assert.strictEqual(r.completeness, undefined);
  assert.strictEqual(r.groups.length, 1, "the new run asks its group again");
  forget("tr1");
});
caseEnd();

const ODD = ["tests/two words.sh", "tests/日本語.sh", "tests/x].sh"];
caseBegin("a-path-with-spaces-or-non-ascii-is-matched-as-listed", "bin/lib/review-groups/fallback-reports.js");
for (const format of ["test-review", "security-code"]) {
  test(`${format}: only the odd path that was not read stays unreviewed`, () => {
    const fx = new Run(format, Object.fromEntries(ODD.map((p) => [p, "echo x\n"])), { env: { CODEX_REVIEW_MAX_DIFF_LINES: "5000" } });
    assert.strictEqual(fx.brief().rc, 0);
    assert.strictEqual(fx.groups.length, 1);
    for (const p of ODD) assert.ok(fx.groups[0].text.includes(p), `the input lists ${p}`);
    for (const missing of ODD) {
      if (missing === ODD[0]) fx.mark(); else fx.rewind();
      const read = ODD.filter((p) => p !== missing);
      const answer = format === "test-review" ? testReport(["APPROVED"], read) : `${scanReport("complete")}\nUNREVIEWED: ${missing}\n`;
      put(fx.groups[0], answer);
      const r = fx.settleToEnd();
      assert.strictEqual(r.completeness, "PARTIAL", missing);
      assert.deepStrictEqual(fx.dropped(), [missing]);
    }
  });
}
caseEnd();

caseBegin("a-wrong-call-is-refused", "bin/settle-fallback-review");
test("a run file that does not exist, and no --run, name no report", () => {
  const fx = new Run("security-code", { [A]: "x\n" });
  fx.run = path.join(fx.dir, "no-run.json");
  const missing = fx.settle();
  assert.ok(![0, 126, 127].includes(missing.rc), `the CLI itself refuses, got ${missing.rc}: ${missing.err}`);
  assert.deepStrictEqual([missing.reportPath, missing.completeness], [undefined, undefined]);
  const none = fx.exec("bash", [path.join(ROOT, "bin/settle-fallback-review")]);
  assert.ok(![0, 126, 127].includes(none.rc), `no --run is refused, got ${none.rc}: ${none.err}`);
});
caseEnd();
