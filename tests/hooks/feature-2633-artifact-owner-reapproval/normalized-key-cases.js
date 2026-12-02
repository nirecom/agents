"use strict";
// Normalized plan-key cases for ../feature-2633-artifact-owner-reapproval.js, which owns the case
// markers and the isolate() pins. Each export takes the node:test context and runs its rows as subtests.
// #3170 S1-1 / S1-4: the plan-artifact key is taken over the closed normalization list (CRLF, a
// whitespace-only line, a run of blank lines, the backticks of a plain inline code), only outside
// fences, and carries the `n1:` version prefix. Every difference off the list keeps its own key.
// Driven through the public computeArtifactKey only; the normalizer module is not called directly.
// TL3 gap: a plan written by a real planner (editor line endings, a CRLF checkout on Windows) is
// only seen in a live session; here the bytes are written by the test.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const FP = path.join(ROOT, "hooks/lib/diff-fingerprint");

// keyOf(body, name) -> computeArtifactKey over a fresh session's `name` plan (default intent) holding body.
function keyOf(body, name = "intent") {
  const sid = crypto.randomUUID();
  const dir = process.env.WORKFLOW_PLANS_DIR;
  fs.writeFileSync(path.join(dir, `${sid}-${name}.md`), body);
  return require(FP).computeArtifactKey(dir, sid, [name]);
}

// The closed list itself: one row per item, each a pair the item must fold together.
const LIST = [
  ["1 CRLF and LF", "# T\r\n\r\nline one\r\nline two\r\n", "# T\n\nline one\nline two\n"],
  ["2 whitespace-only line", "a\n \t  \nb\n", "a\n\nb\n"],
  ["3 run of blank lines", "a\n\n\n\nb\n", "a\n\nb\n"],
  ["4 backticks of a plain inline code", "run `npm test` now\n", "run npm test now\n"],
];
const ARTIFACTS = ["intent", "outline", "detail"];

async function closedList(t) {
  await t.test("the normalization list has exactly four plan items", () => {
    assert.strictEqual(LIST.length, 4);
  });
  for (const art of ARTIFACTS) {
    for (const [name, a, b] of LIST) {
      await t.test(`${art}: list item ${name}: both inputs give one key`, () => {
        const ka = keyOf(a, art);
        assert.ok(ka, "key must not be null");
        assert.strictEqual(ka, keyOf(b, art));
      });
    }
  }
  await t.test("CRLF folds inside a fence too (item 1 applies everywhere)", () => {
    assert.strictEqual(keyOf("```\r\nx\r\n```\r\n"), keyOf("```\nx\n```\n"));
  });
  await t.test("items 2-4 still apply outside a closed fence in the same document", () => {
    const fence = "```\ncode\n```\n";
    assert.strictEqual(keyOf(fence + "a\n\n\n\nb `c`\n"), keyOf(fence + "a\n\nb c\n"));
  });
  await t.test("the key carries the n1: version prefix over a full 64-hex digest", () => {
    assert.match(String(keyOf("# T\n")), /^n1:[0-9a-f]{64}$/);
  });
}

// Differences off the list: each pair must keep two keys (these hold today and lock the list).
const OFF_LIST = [
  ["width of a mid-line space run", "a b\n", "a  b\n"],
  ["trailing whitespace", "a\n", "a \n"],
  ["blank lines inside a fence", "```\na\n\nb\n```\n", "```\na\n\n\nb\n```\n"],
  ["indent", "  a\n", "a\n"],
  ["punctuation", "a.\n", "a\n"],
  ["whitespace inside an inline code", "`a b`\n", "`a  b`\n"],
  ["letter case", "Run\n", "run\n"],
  ["emphasis marks", "*a*\n", "a\n"],
  ["heading level", "# a\n", "## a\n"],
  ["list marker", "- a\n", "* a\n"],
];

// Fence shapes: inside each one a blank-line run and inline-code backticks are not normalized.
const FENCES = [
  ["2-space indented fence", "  ```\n", "  ```\n"],
  ["4-space indented fence", "    ```\n", "    ```\n"],
  ["tab indented fence", "\t```\n", "\t```\n"],
  ["fence inside a list item", "- item\n  ```\n", "  ```\n"],
  ["fence inside a blockquote", "> ```\n", "> ```\n"],
  ["four-backtick fence holding a three-backtick line", "````\n```\n", "````\n"],
  ["unclosed fence", "```\n", ""],
];

async function offListAndFences(t) {
  for (const [name, a, b] of OFF_LIST) {
    await t.test(`off the list: ${name} keeps two keys`, () => {
      assert.notStrictEqual(keyOf(a), keyOf(b));
    });
  }
  for (const [name, open, close] of FENCES) {
    await t.test(`fence shape: ${name} keeps blank-line runs as written`, () => {
      assert.notStrictEqual(keyOf(`${open}a\n\nb\n${close}`), keyOf(`${open}a\n\n\nb\n${close}`));
    });
    await t.test(`fence shape: ${name} keeps inline-code backticks as written`, () => {
      assert.notStrictEqual(keyOf(`${open}x \`y\`\n${close}`), keyOf(`${open}x y\n${close}`));
    });
  }
  // The outline's fence is three backticks only, so a `~~~` block is ordinary text.
  await t.test("a tilde block is not a fence: its blank-line runs and inline-code backticks fold", () => {
    assert.strictEqual(keyOf("~~~\na\n\n\nb\n~~~\n"), keyOf("~~~\na\n\nb\n~~~\n"));
    assert.strictEqual(keyOf("~~~\nx `y`\n~~~\n"), keyOf("~~~\nx y\n~~~\n"));
  });
  await t.test("a line holding three backticks mid-line keeps its inline-code backticks", () => {
    assert.notStrictEqual(keyOf("see ``` and `x` here\n"), keyOf("see ``` and x here\n"));
  });
  await t.test("an inline code holding a backtick is off item 4", () => {
    assert.notStrictEqual(keyOf("``a`b``\n"), keyOf("a`b\n"));
  });
}

module.exports = { closedList, offListAndFences };
