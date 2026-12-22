"use strict";
// Tests: hooks/confirm-forge-target-ownership/detect.js
// Tags: TL1, hook, graphql, forge, issue-create, scope:issue-specific
// #2831: graphqlBodyReadable(flags) is lifted out of classifyGraphql so enforce-issue-create can
// share the "can the document be read" judgment. classifyGraphql (through classifyEndpoint) must
// keep its verdicts. flags come from the real pflag walk (hooks/lib/gh-api-argv.js).

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..");
const detect = require(path.join(ROOT, "hooks", "confirm-forge-target-ownership", "detect.js"));
const { scanGhApiFlags } = require(path.join(ROOT, "hooks", "lib", "gh-api-argv.js"));

// rows: argv after `api`, the raw tokens (as typed), whether the body is readable, and the
// classifyEndpoint scope today.
const Q_READ = "query=query { viewer { login } }";
const Q_MUT = "query=mutation { createIssue(input: {}) { issue { number } } }";
const ROWS = [
  { name: "literal read query", argv: ["graphql", "-f", Q_READ], readable: true, scope: "out" },
  { name: "literal mutation", argv: ["graphql", "-f", Q_MUT], readable: true, scope: "in" },
  { name: "-F query=@file", argv: ["graphql", "-F", "query=@q.graphql"], readable: false, scope: "in" },
  { name: "--input file", argv: ["graphql", "--input", "body.json"], readable: false, scope: "in" },
  { name: "empty value", argv: ["graphql", "-f", "query="], readable: false, scope: "in" },
  { name: "value with $", argv: ["graphql", "-f", "query=$Q"], raw: [null, null, 'query="$Q"'], readable: false, scope: "in" },
  { name: "value with backtick", argv: ["graphql", "-f", "query=x"], raw: [null, null, "query=`cat q`"], readable: false, scope: "in" },
];

function flagsOf(row) {
  const raw = row.raw ? row.raw.map((r, i) => (r === null ? row.argv[i] : r)) : row.argv;
  return scanGhApiFlags(row.argv.slice(1), raw.slice(1)).flags;
}

caseBegin("graphql-body-readable-export", "hooks/confirm-forge-target-ownership/detect.js");
test("#2831 detect.js exports graphqlBodyReadable", () => {
  assert.strictEqual(typeof detect.graphqlBodyReadable, "function");
});
caseEnd();

caseBegin("graphql-body-readable-forms", "hooks/confirm-forge-target-ownership/detect.js");
for (const row of ROWS) {
  test(`#2831 graphqlBodyReadable: ${row.name} -> ${row.readable}`, () => {
    assert.strictEqual(typeof detect.graphqlBodyReadable, "function", "export missing");
    assert.strictEqual(detect.graphqlBodyReadable(flagsOf(row)), row.readable);
  });
}
caseEnd();

caseBegin("classify-graphql-unchanged", "hooks/confirm-forge-target-ownership/detect.js");
for (const row of ROWS) {
  test(`#2831 classifyEndpoint(graphql) unchanged: ${row.name} -> ${row.scope}`, () => {
    const fullText = `gh api ${row.argv.join(" ")}`;
    assert.strictEqual(detect.classifyEndpoint("graphql", flagsOf(row), fullText).scope, row.scope);
  });
}
caseEnd();
