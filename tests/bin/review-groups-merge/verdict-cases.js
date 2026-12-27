"use strict";
// The test-review merge cases of tests/bin/review-groups-merge.js (#3337 Step 14): the verdict line, the findings,
// the IDs of earlier rounds and the UNREVIEWED lines of several groups. Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");

// verdictCases({ merge, merged, count }) — the entry's runners of merge.js.
module.exports = function verdictCases({ merge, merged, count }) {
  const format = "test-review";
  const REVISE = "NEEDS_REVISION\n1. [HIGH] cat:test the edge is missing\n";
  for (const { name, answers, want } of [
    { name: "all APPROVED", answers: ["APPROVED\n", "APPROVED\n"], want: "APPROVED" },
    { name: "the first NEEDS_REVISION", answers: [REVISE, "APPROVED\n"], want: "NEEDS_REVISION" },
    { name: "the last NEEDS_REVISION", answers: ["APPROVED\n", REVISE], want: "NEEDS_REVISION" },
  ]) {
    test(`${name}: ${want} is the only verdict line`, () => {
      const text = merged(answers, { format });
      assert.deepStrictEqual(text.split("\n").filter((l) => /^(APPROVED|NEEDS_REVISION)$/.test(l)), [want]);
      assert.strictEqual(count(text, /\[HIGH\] cat:test the edge is missing/g), want === "APPROVED" ? 0 : 1);
    });
  }
  test("a group without a verdict line, or with an empty answer, exits 1 and names that group", () => {
    for (const bad of ["looks fine\n", ""]) {
      for (const [answers, group] of [[["APPROVED\n", bad], 2], [[bad, "APPROVED\n"], 1]]) {
        const { rc, stderr } = merge(answers, { format });
        assert.strictEqual(rc, 1, `${JSON.stringify(answers)}: ${stderr}`);
        assert.match(stderr, new RegExp(`group ${group} gave no verdict`));
      }
    }
  });
  test("the concerns of every group are kept, and an ID named by two groups once", () => {
    const text = merged(["NEEDS_REVISION\n1. [HIGH] one\nC1: still\n", "NEEDS_REVISION\n1. [LOW] two\nC1: still open\n"], { format });
    assert.match(text, /^\d+\. \[HIGH\] one/m);
    assert.match(text, /^\d+\. \[LOW\] two/m);
    assert.strictEqual(count(text, /^C1: /gm), 1, text);
  });
  test("an ID resolved by one group and unresolved by another stays unresolved, in either order", () => {
    const answer = (state) => `NEEDS_REVISION\nC1: ${state}\n`;
    const idLines = (...states) => merged(states.map(answer), { format }).split("\n").filter((l) => l.startsWith("C1: "));
    assert.deepStrictEqual(idLines("resolved", "unresolved"), ["C1: unresolved"]);
    assert.deepStrictEqual(idLines("unresolved", "resolved"), ["C1: unresolved"]);
    assert.deepStrictEqual(idLines("resolved", "resolved"), ["C1: resolved"]);
  });
  test("an UNREVIEWED line of a group is kept once, even when the other group decides the verdict", () => {
    const partial = "APPROVED\nUNREVIEWED: two.txt\n";
    for (const answers of [[partial, REVISE], [REVISE, partial], [partial, "APPROVED\n"]]) {
      const lines = merged(answers, { format }).split("\n").filter((l) => l.startsWith("UNREVIEWED: "));
      assert.deepStrictEqual(lines, ["UNREVIEWED: two.txt"], JSON.stringify(answers));
    }
  });
  test("a new finding of two groups is one entry with the higher severity, another wording stays apart", () => {
    const text = merged([
      "NEEDS_REVISION\n1. [LOW] cat:test the edge is missing\n",
      "NEEDS_REVISION\n1. [MEDIUM] cat:test the start is missing\n2. [HIGH] Cat:test the  edge is missing\n",
    ], { format });
    assert.deepStrictEqual(text.split("\n").filter((l) => /^\d+\. /.test(l)), [
      "1. [HIGH] cat:test the edge is missing (also raised by group 2)",
      "2. [MEDIUM] cat:test the start is missing",
    ]);
  });
};
