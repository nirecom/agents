#!/usr/bin/env node
"use strict";
// Tests: bin/workflow/lib/directive-args.js
// Tags: TL1, unit, directive-args, parse-flags, session-id, feature-3275, scope:issue-specific, pwsh-not-required
// #3275: direct cases for the argument layer the drivers (review-tests gate.js, run-tests scripts,
// make-outline-plan-driver.js) share. isSession guards the id a driver pastes into a RUN= line, so the
// metacharacter rows are the injection boundary; parseFlags returns null on every malformed argv.

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { caseBegin, caseEnd } = require("../lib/harness");

const MOD = path.join(__dirname, "..", "..", "bin", "workflow", "lib", "directive-args.js");
const { parseFlags, isSession, quotablePath } = require(MOD);
const SPEC = { valued: { "--session": "session", "--format": "format" }, bool: { "--dry-run": "dryRun" } };

caseBegin("parse-flags-normal", "bin/workflow/lib/directive-args.js");
test("valued and boolean flags map onto their names, in any order", () => {
  assert.deepStrictEqual(parseFlags(["--dry-run", "--session", "s1", "--format", "f"], SPEC), { dryRun: true, session: "s1", format: "f" });
  assert.deepStrictEqual(parseFlags(["--format", "f", "--session", "s1"], SPEC), { format: "f", session: "s1" });
});
test("an empty argv yields an empty object, not null", () => {
  assert.deepStrictEqual(parseFlags([], SPEC), {});
});
test("a spec without a valued or bool table is accepted", () => {
  assert.deepStrictEqual(parseFlags(["--dry-run"], { bool: SPEC.bool }), { dryRun: true });
  assert.deepStrictEqual(parseFlags(["--session", "s"], { valued: SPEC.valued }), { session: "s" });
  assert.deepStrictEqual(parseFlags([], {}), {});
});
caseEnd();

caseBegin("parse-flags-errors", "bin/workflow/lib/directive-args.js");
for (const [label, argv] of [
  ["unknown flag", ["--bogus"]],
  ["unknown flag after a valid one", ["--session", "s1", "--bogus", "x"]],
  ["positional argument", ["s1"]],
  ["valued flag with no value at the end", ["--session"]],
  ["valued flag missing its value after a valid pair", ["--format", "f", "--session"]],
  ["repeated valued flag", ["--session", "a", "--session", "b"]],
  ["prototype key is not a flag", ["__proto__", "x"]],
  ["inherited Object method name is not a flag", ["toString", "x"]],
]) {
  test(`parseFlags returns null on: ${label}`, () => {
    assert.strictEqual(parseFlags(argv, SPEC), null);
  });
}
test("parseFlags returns null on a boolean flag the spec does not list", () => {
  assert.strictEqual(parseFlags(["--dry-run"], { valued: SPEC.valued }), null);
});
caseEnd();

caseBegin("parse-flags-edges", "bin/workflow/lib/directive-args.js");
test("a repeated boolean flag is accepted and stays true", () => {
  assert.deepStrictEqual(parseFlags(["--dry-run", "--dry-run"], SPEC), { dryRun: true });
});
test("a valued flag takes the next token verbatim, even an empty string or a flag-looking one", () => {
  assert.deepStrictEqual(parseFlags(["--session", ""], SPEC), { session: "" });
  assert.deepStrictEqual(parseFlags(["--session", "--dry-run"], SPEC), { session: "--dry-run" });
});
test("COMPOSITION: such a flag-looking or empty value then fails isSession, so it never reaches a RUN= line", () => {
  assert.strictEqual(isSession(parseFlags(["--session", "--dry-run"], SPEC).session), false);
  assert.strictEqual(isSession(parseFlags(["--session", ""], SPEC).session), false);
});
caseEnd();

caseBegin("is-session-accepts", "bin/workflow/lib/directive-args.js");
for (const id of ["a", "7", "abc123", "0f8fad5b-d9cb-469f-a165-70867728950e", "A1._-z", "session.v2_x-y"]) {
  test(`isSession accepts ${JSON.stringify(id)}`, () => {
    assert.strictEqual(isSession(id), true);
  });
}
caseEnd();

caseBegin("is-session-rejects", "bin/workflow/lib/directive-args.js");
for (const id of [
  "", "-abc", ".abc", "_abc", "a b", "a;rm -rf x", "a&&b", "a|b", "a$(id)", "a${X}", "a`id`", "a'b", "a\"b",
  "a>b", "a<b", "a/b", "a\\b", "../x", "abc\n", "a\nb", "a\rb", "a\tb", "a*", "a?", "a~", "a!b", "\u00e9a",
]) {
  test(`isSession rejects ${JSON.stringify(id)}`, () => {
    assert.strictEqual(isSession(id), false);
  });
}
for (const [label, v] of [["undefined", undefined], ["null", null], ["number", 123], ["array", ["abc"]], ["object", { toString: () => "abc" }]]) {
  test(`isSession rejects a non-string (${label})`, () => {
    assert.strictEqual(isSession(v), false);
  });
}
caseEnd();

caseBegin("quotable-path", "bin/workflow/lib/directive-args.js");
test("quotablePath turns backslashes into forward slashes and keeps a plain path", () => {
  assert.strictEqual(quotablePath("C:\\git\\repo\\x.md"), "C:/git/repo/x.md");
  assert.strictEqual(quotablePath("/tmp/a b/x.md"), "/tmp/a b/x.md");
});
for (const p of ["a\"b", "a$b", "a`b", "a!b", "a\rb", "a\nb", "", undefined, null, 5]) {
  test(`quotablePath returns null for ${JSON.stringify(p) || String(p)}`, () => {
    assert.strictEqual(quotablePath(p), null);
  });
}
caseEnd();
