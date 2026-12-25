"use strict";
// Tests: bin/lib/codex-reviewer/model-settings.js
// Tags: TL1, scope:issue-specific, issue-2929, codex, review, config, parser
// #2929 Step 22: readModelList(listPath) picks the reviewer model from the JSON `codex debug models` printed:
// the listed `gpt-<version>-sol` with the numerically largest version, at effort high. It returns
// { ok: true, model, effort } or { ok: false, reason }, and never settles for another model or effort.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cxr-model-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const MODULE = path.join(__dirname, "..", "..", "bin", "lib", "codex-reviewer", "model-settings.js");
// Loaded inside each case, so a missing module fails every case by name.
const read = (file) => require(MODULE).readModelList(file);
let n = 0;
const readText = (text) => {
  const file = path.join(TMP, `models-${++n}.json`);
  fs.writeFileSync(file, text);
  return read(file);
};
const LEVELS = ["low", "medium", "high"];
const entry = (slug, { visibility = "list", levels = LEVELS } = {}) =>
  ({ slug, display_name: slug, visibility, supported_reasoning_levels: levels.map((effort) => ({ effort, description: "x" })) });
const listOf = (...models) => JSON.stringify({ models: models.map((m) => (typeof m === "string" ? entry(m) : m)) });
const chosen = (got) => [got.ok, got.model, got.effort];

caseBegin("the-largest-version-wins", "bin/lib/codex-reviewer/model-settings.js");
test("versions compare as numbers, part by part, in any order of the list", () => {
  const rows = [
    ["one candidate", ["gpt-6-sol"], "gpt-6-sol"],
    ["6.10 over 6.9", ["gpt-6.10-sol", "gpt-6.9-sol"], "gpt-6.10-sol"],
    ["7 over 6.2", ["gpt-6.2-sol", "gpt-7-sol"], "gpt-7-sol"],
    ["10 over 9.9", ["gpt-9.9-sol", "gpt-10-sol"], "gpt-10-sol"],
    ["6.2 over 6", ["gpt-6-sol", "gpt-6.2-sol"], "gpt-6.2-sol"],
    ["6.2.1 over 6.2", ["gpt-6.2-sol", "gpt-6.2.1-sol"], "gpt-6.2.1-sol"],
    ["6.3 over 6.2.9", ["gpt-6.2.9-sol", "gpt-6.3-sol"], "gpt-6.3-sol"],
  ];
  for (const [name, slugs, want] of rows) {
    assert.deepStrictEqual(chosen(readText(listOf(...slugs))), [true, want, "high"], name);
    assert.deepStrictEqual(chosen(readText(listOf(...[...slugs].reverse()))), [true, want, "high"], `${name}, reversed`);
  }
});
caseEnd();

caseBegin("only-listed-sol-models-are-candidates", "bin/lib/codex-reviewer/model-settings.js");
const OTHERS = [
  ["a mini variant", entry("gpt-9-sol-mini")],
  ["text before the name", entry("x-gpt-9-sol")],
  ["another family", entry("gpt-9-luna")],
  ["no family", entry("gpt-9")],
  ["a version that is no number", entry("gpt-9a-sol")],
  ["an open version", entry("gpt-9.-sol")],
  ["a line break after the name", entry("gpt-9-sol\n")],
  ["a hidden model", entry("gpt-9-sol", { visibility: "hide" })],
  ["a model with no visibility", { slug: "gpt-9-sol", supported_reasoning_levels: [{ effort: "high" }] }],
];
test("a higher version that is no candidate does not win", () => {
  for (const [name, other] of OTHERS) {
    assert.deepStrictEqual(chosen(readText(listOf(other, "gpt-6-sol"))), [true, "gpt-6-sol", "high"], name);
  }
});
test("a list without a candidate fails", () => {
  for (const [name, other] of OTHERS) assert.strictEqual(readText(listOf(other)).ok, false, name);
});
caseEnd();

caseBegin("each-failure-has-its-own-reason", "bin/lib/codex-reviewer/model-settings.js");
test("broken JSON, an empty list and no high effort fail differently", () => {
  const rows = [
    ["broken JSON", '{"models":['],
    ["an empty list", '{"models":[]}'],
    ["no high effort", listOf(entry("gpt-6-sol", { levels: ["low", "medium"] }))],
  ];
  const reasons = rows.map(([name, text]) => {
    const got = readText(text);
    assert.strictEqual(got.ok, false, name);
    assert.match(got.reason, /^\S[^\r\n]*$/, name);
    return got.reason;
  });
  assert.strictEqual(new Set(reasons).size, rows.length, reasons.join(" | "));
});
test("an older model is not used when the largest one has no high effort", () => {
  assert.strictEqual(readText(listOf("gpt-6-sol", entry("gpt-7-sol", { levels: ["low", "xhigh"] }))).ok, false);
});
test("output of another shape fails instead of throwing", () => {
  for (const text of ["", "null", "[]", "{}", '{"models":{}}', '{"models":[null,5]}', '{"models":[{"slug":7,"visibility":"list"}]}',
    '{"models":[{"slug":"gpt-6-sol","visibility":"list"}]}']) {
    assert.strictEqual(readText(text).ok, false, text);
  }
  assert.strictEqual(read(path.join(TMP, "never-written.json")).ok, false, "no file");
});
caseEnd();
