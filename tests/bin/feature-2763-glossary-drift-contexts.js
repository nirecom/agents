"use strict";
// Tests: bin/lib/glossary-drift.js, bin/lib/glossary-drift/, hooks/lib/glossary-term.js, bin/check-glossary-drift
// Tags: TL2, bin, glossary, glossary-drift, scope:issue-specific
// #2763 / #2767: the drift matcher splits matching into the identifier context and the prose
// context (rules: docs/architecture/claude-code/glossary-check.md#matching-rules). Dispatch only;
// the parts live in feature-2763-glossary-drift-contexts/, the fixture is feat-2529's.
// TL3 gap: none for the matcher (pure functions over a string); acceptance.js spawns the real
// bin/check-glossary-drift CLI against a fixture repo, so only a live session's commit-time hook
// wiring is not driven here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");
const { after, test } = require("node:test");

const restore = isolate();
const F = require("./feat-2529-glossary-drift/fixture");
after(() => {
  F.finish();
  restore();
});

caseBegin("identifier-context-table", "bin/lib/glossary-drift.js");
test("identifier-context-table", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier").run(F)));
caseEnd();

caseBegin("declared-identifier-spellings", "bin/lib/glossary-drift.js");
test("declared-identifier-spellings", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier").runDeclared(F)));
caseEnd();

caseBegin("stage-inputs-intent-fields", "bin/lib/glossary-drift.js");
test("stage-inputs-intent-fields", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/stage-inputs").run(F)));
caseEnd();

caseBegin("long-run-linear-time", "bin/lib/glossary-drift.js");
test("long-run-linear-time", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/perf").run(F)));
caseEnd();

caseBegin("identifier-ranges-oracle", "bin/lib/glossary-drift.js");
test("identifier-ranges-oracle", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/perf").runOracle(F)));
caseEnd();

caseBegin("singular-export", "hooks/lib/glossary-term.js");
test("singular-export", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier").runSingular(F)));
caseEnd();

caseBegin("prose-context-table", "bin/lib/glossary-drift.js");
test("prose-context-table", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/prose").run(F)));
caseEnd();

caseBegin("prose-short-forms-and-background-words", "bin/lib/glossary-drift.js");
test("prose-short-forms-and-background-words", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/prose").runShortForms(F)));
caseEnd();

caseBegin("acceptance-through-the-cli", "bin/check-glossary-drift");
test("acceptance-through-the-cli", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/acceptance").run(F)));
caseEnd();

caseBegin("acceptance-declared-and-long-line", "bin/check-glossary-drift");
test("acceptance-declared-and-long-line", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/acceptance").runDeclared(F)));
caseEnd();

// #3169: a whole lowercase kebab token and a camelCase token are left out of the prose scan.
caseBegin("kebab-camel-token-exclusion-table", "bin/lib/glossary-drift.js");
test("kebab-camel-token-exclusion-table", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/kebab-camel").run(F)));
caseEnd();

caseBegin("kebab-camel-token-exclusion-linear-time", "bin/lib/glossary-drift.js");
test("kebab-camel-token-exclusion-linear-time", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/kebab-camel").runPerf(F)));
caseEnd();

caseBegin("kebab-camel-token-exclusion-through-the-cli", "bin/check-glossary-drift");
test("kebab-camel-token-exclusion-through-the-cli", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/kebab-camel").runAcceptance(F)));
caseEnd();

// A word that its raw line shows in use as an identifier is no prose finding.
caseBegin("identifier-use-examples-and-casing", "bin/lib/glossary-drift.js");
test("identifier-use-examples-and-casing", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runCasing(F)));
caseEnd();

caseBegin("identifier-use-keys-options-and-tables", "bin/lib/glossary-drift.js");
test("identifier-use-keys-options-and-tables", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runKeysAndOptions(F)));
caseEnd();

caseBegin("identifier-use-container-words", "bin/lib/glossary-drift.js");
test("identifier-use-container-words", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runContainers(F)));
caseEnd();

caseBegin("identifier-use-container-word-list", "bin/lib/glossary-drift.js");
test("identifier-use-container-word-list", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runContainerList(F)));
caseEnd();

caseBegin("identifier-use-bare-and-multi-word", "bin/lib/glossary-drift.js");
test("identifier-use-bare-and-multi-word", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runBareAndMultiWord(F)));
caseEnd();

caseBegin("identifier-use-linear-time", "bin/lib/glossary-drift.js");
test("identifier-use-linear-time", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/identifier-use").runPerf(F)));
caseEnd();

caseBegin("identifier-use-through-stage-inputs", "bin/lib/glossary-drift.js");
test("identifier-use-through-stage-inputs", () => noNewFailures(F.failureCount, () => require("./feature-2763-glossary-drift-contexts/stage-inputs").runIdentifierUse(F)));
caseEnd();
