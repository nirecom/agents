"use strict";
// tests/hooks/feature-3170-normalize-plan.js
// Tests: hooks/lib/diff-fingerprint/normalize-plan.js
// Tags: TL1, scope:issue-specific, normalized-key, table-driven, parser
// #3170 S1-1: the fence rule and the inline-code rule of normalizePlanText. Fence content keeps
// every byte, so a delimiter line with an info string inside an open fence never closes it, and a
// line holding a backslash-escaped backtick keeps its backticks.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const { normalizePlanText } = require(path.join(ROOT, "hooks/lib/diff-fingerprint/normalize-plan.js"));

// Each row: name, input, want (the exact normalized text); differ (optional) is a text that must
// normalize differently from input, so the row also proves the two are not "the same content".
function runTable(rows) {
  for (const { name, input, want, differ } of rows) {
    assert.strictEqual(normalizePlanText(input), want, `${name}: normalized text`);
    if (differ !== undefined) {
      assert.notStrictEqual(normalizePlanText(input), normalizePlanText(differ), `${name}: must not collapse with ${JSON.stringify(differ)}`);
    }
  }
}

caseBegin("an info-string delimiter inside an open fence is content, not a closer", "hooks/lib/diff-fingerprint/normalize-plan.js");
test("an info-string delimiter inside an open fence is content, not a closer", () => {
  runTable([
    { name: "js-info-string", input: "```\n```js\n`x`\n```\n", want: "```\n```js\n`x`\n```\n", differ: "```\n```js\nx\n```\n" },
    { name: "longer-info-string", input: "```\n````text\n`x`\n```\n", want: "```\n````text\n`x`\n```\n", differ: "```\n````text\nx\n```\n" },
    { name: "after-real-closer-normalized", input: "```\n```js\n`x`\n```\n`y`\n", want: "```\n```js\n`x`\n```\ny\n" },
  ]);
});
caseEnd();

caseBegin("a closer with trailing blanks or a longer bare closer still closes the fence", "hooks/lib/diff-fingerprint/normalize-plan.js");
test("a closer with trailing blanks or a longer bare closer still closes the fence", () => {
  runTable([
    { name: "trailing-blanks-closer", input: "```\n`a`\n``` \t\n`y`\n", want: "```\n`a`\n``` \t\ny\n" },
    { name: "longer-bare-closer", input: "```\n`a`\n`````\n`y`\n", want: "```\n`a`\n`````\ny\n" },
    { name: "shorter-closer-stays-open", input: "````\n```\n`a`\n````\n`y`\n", want: "````\n```\n`a`\n````\ny\n" },
    { name: "indented-blockquote-closer", input: "> ```\n> `a`\n> ```\n`y`\n", want: "> ```\n> `a`\n> ```\ny\n" },
  ]);
});
caseEnd();

caseBegin("a backslash-escaped backtick line keeps its backticks; plain inline code elsewhere is normalized", "hooks/lib/diff-fingerprint/normalize-plan.js");
test("a backslash-escaped backtick line keeps its backticks; plain inline code elsewhere is normalized", () => {
  runTable([
    { name: "escaped-pair-kept", input: "a \\`x\\` b\n", want: "a \\`x\\` b\n", differ: "a x b\n" },
    { name: "escaped-pair-vs-inline", input: "\\`x\\`\n", want: "\\`x\\`\n", differ: "`x`\n" },
    { name: "plain-inline-other-line", input: "\\`x\\`\nsee `y` here\n", want: "\\`x\\`\nsee y here\n" },
    { name: "plain-inline-alone", input: "see `y` here\n", want: "see y here\n" },
  ]);
});
caseEnd();

caseBegin("a paragraph holding a multi-backtick run keeps its inline code; the next paragraph or post-fence text is normalized", "hooks/lib/diff-fingerprint/normalize-plan.js");
test("a paragraph holding a multi-backtick run keeps its inline code; the next paragraph or post-fence text is normalized", () => {
  runTable([
    { name: "double-span-one-line-kept", input: "a ``b `x` c`` d\n", want: "a ``b `x` c`` d\n", differ: "a ``b x c`` d\n" },
    { name: "double-span-across-lines-kept", input: "``a\n`y`\nb``\n", want: "``a\n`y`\nb``\n", differ: "``a\ny\nb``\n" },
    { name: "next-paragraph-normalized", input: "``a\n`y`\nb``\n\n`z`\n", want: "``a\n`y`\nb``\n\nz\n" },
    { name: "after-fence-normalized", input: "a `` b `x`\n```\n`c`\n```\n`y`\n", want: "a `` b `x`\n```\n`c`\n```\ny\n" },
  ]);
});
caseEnd();
