"use strict";
// The reviewer is given the same verdict rules as the survey, before any issue text (#3342, from #1761 and #1912).
// Run by feature-3342-issue-review.js, which holds the case markers; each export registers the tests of one case.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./fixture");
const { VERDICTS } = require("../../../bin/github-issues/lib/validate-review-verdict");

const textOf = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
let text;
const material = () => (text ??= textOf(X.request(X.survey()).material));

function rulesFirst() {
  test("the same_fix key, then the cascade rules in order, then the candidates", () => {
    const all = material().split("\n");
    const lineOf = (part) => all.findIndex((l) => l.includes(part));
    const at = [lineOf("\"same_fix\""), ...["IC-C1", "IC-C2", "IC-C3", "IC-C4"].map(lineOf), all.indexOf("[CANDIDATES START]")];
    assert.ok(!at.includes(-1), at.join(" "));
    assert.deepStrictEqual(at, [...at].sort((a, b) => a - b));
  });
}

function oneTable() {
  test("each verdict has exactly one row in the same_fix table", () => {
    const rows = [...material().matchAll(/^\s*\|\s*`?([\w-]+)`?\s*\|\s*`?(?:true|false)`?\s*\|/gm)].map((m) => m[1]);
    assert.deepStrictEqual(rows.sort(), [...VERDICTS].sort());
  });
}

function verbatim() {
  test("the cascade file is in the material verbatim, and the material is larger", () => {
    const cascade = textOf(path.join(X.ROOT, "skills", "_shared", "issue-verdict-cascade.md")).trim();
    assert.ok(cascade.length > 0);
    assert.ok(material().includes(cascade));
    assert.ok(material().length > cascade.length);
  });
}

module.exports = { rulesFirst, oneTable, verbatim };
