"use strict";
// tests/bin/feature-3342-last-json-object.js
// Tests: bin/lib/last-json-object.js
// Tags: TL1, bin, issue-create, json, llm-output, table-driven, scope:issue-specific, pwsh-not-required
// #3342: how many complete JSON objects a model's answer holds decides whether it is an answer at all.

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd } = require("../lib/harness");

const FILE = path.resolve(__dirname, "..", "..", "bin", "lib", "last-json-object.js");
const { extractJsonObjects, lastJsonObject, flatten } = require(FILE);

// [label, text, every object found, in order]
const TEXTS = [
  ["no object", "nothing here", []],
  ["empty text", "", []],
  ["not text", undefined, []],
  ["one in prose", "so: {\"a\":1}, done", [{ a: 1 }]],
  ["several in order", "{\"a\":1} then {\"b\":2}\n{\"c\":3}", [{ a: 1 }, { b: 2 }, { c: 3 }]],
  ["nested counts once", "{\"a\":{\"b\":{\"c\":1}}}", [{ a: { b: { c: 1 } } }]],
  ["braces in a string", "{\"a\":\"} { }\"} {\"b\":1}", [{ a: "} { }" }, { b: 1 }]],
  ["escaped quotes in a string", "{\"a\":\"say \\\"}\\\" \\\\\"}", [{ a: "say \"}\" \\" }]],
  ["the last one is cut", "{\"a\":1} {\"b\":", [{ a: 1 }]],
  ["only a cut one", "{\"a\":", []],
  ["balanced but not JSON", "{not json} {\"a\":1}", [{ a: 1 }]],
  ["array and scalars", "[1, 2] 3 \"x\" true null", []],
  ["an empty object", "{}", [{}]],
];

caseBegin("extract-every-object", "bin/lib/last-json-object.js");
test("extract-every-object: complete objects only, in order of appearance", () => {
  for (const [label, text, want] of TEXTS) assert.deepStrictEqual(extractJsonObjects(text), want, label);
});
caseEnd();

caseBegin("last-object-or-null", "bin/lib/last-json-object.js");
test("last-object-or-null: the last complete object, null without one", () => {
  for (const [label, text, want] of TEXTS) assert.deepStrictEqual(lastJsonObject(text), want.length ? want.at(-1) : null, label);
});
caseEnd();

caseBegin("flatten-to-one-line", "bin/lib/last-json-object.js");
test("flatten-to-one-line: line breaks and tabs become one space, a value that is no text becomes empty", () => {
  for (const [value, want] of [["  a\r\n\tb\n", "a b"], ["plain", "plain"], [7, ""], [null, ""], [undefined, ""], [{}, ""]]) assert.strictEqual(flatten(value), want);
});
caseEnd();

caseBegin("fields-cli", "bin/lib/last-json-object.js");
test("fields-cli: the named fields of the last object, tab-separated; exit 1 without an object", () => {
  const run = (input) => spawnSync(process.execPath, [FILE, "--fields", "a,missing,b"], { input, encoding: "utf8", timeout: 30000 });
  const found = run("{\"a\":\"old\"} prose {\"a\":\"x\\ny\",\"b\":\"z\"}");
  assert.deepStrictEqual([found.status, found.stdout], [0, "x y\t\tz"]);
  for (const input of ["no object", "", "{\"a\":"]) {
    const none = run(input);
    assert.deepStrictEqual([none.status, none.stdout], [1, ""], input);
  }
});
caseEnd();
