"use strict";
// Tests: bin/sweep-issues/issue-refs.js
// Tags: TL1, bin, sweep-issues, issue-reference, parser, table-driven, scope:issue-specific
// #2708: extractRefs reads issue references out of prose, branchIssue out of a branch name.
// Pure functions over text; nothing is spawned.

const { isolate } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const path = require("node:path");

after(isolate());

const TARGET = "bin/sweep-issues/issue-refs.js";
let mod = null;
let loadError = "";
try {
  mod = require(path.resolve(__dirname, "..", "..", TARGET));
} catch (err) {
  loadError = String(err.message).split("\n")[0];
}
function api(name) {
  if (mod === null) assert.fail(`cannot load ${TARGET}: ${loadError}`);
  assert.strictEqual(typeof mod[name], "function", `${TARGET} exports ${name}`);
  return mod[name];
}

const REPO = "octo/demo";
const URL = "https://github.com/octo/demo/issues";
const lines = (...parts) => parts.join("\n");

const refCases = [
  // #N in prose
  { name: "bare #N", text: "see #12 for details", want: [12] },
  { name: "#N is the whole text", text: "#12", want: [12] },
  { name: "#N in parentheses", text: "fixed (#12)", want: [12] },
  { name: "#N before a period", text: "Fixes #12.", want: [12] },
  { name: "#N in a comma list", text: "#12,#13", want: [12, 13] },
  { name: "#N next to Japanese letters", text: "\u4fee\u6b63\u306f#12\u3092\u53c2\u7167", want: [12] },
  { name: "#N as markdown link text", text: "[#12](https://example.com/x)", want: [12] },
  { name: "#N at a line start", text: lines("a", "#12", "b"), want: [12] },
  // the number is read whole
  { name: "#123 is not #12", text: "see #123", want: [123] },
  { name: "#12 and #123 are two issues", text: "#123 then #12", want: [12, 123] },
  // alphanumerics on either side
  { name: "letter before #", text: "abc#12", want: [] },
  { name: "digit before #", text: "9#12", want: [] },
  { name: "letter after the number", text: "#12abc", want: [] },
  { name: "colour-like token", text: "colour #12ab34", want: [] },
  { name: "# without a number", text: "# heading and #word", want: [] },
  // owner/repo#N
  { name: "this repo's owner/repo#N", text: "see octo/demo#12", want: [12] },
  { name: "owner/repo#N ignores letter case", text: "see Octo/DEMO#12", want: [12] },
  { name: "owner/repo#N reads the whole number", text: "octo/demo#123", want: [123] },
  { name: "owner/repo#N with a letter after", text: "octo/demo#12a", want: [] },
  { name: "another repo's owner/repo#N", text: "see other/repo#12", want: [] },
  { name: "same owner, another repo", text: "see octo/other#12", want: [] },
  { name: "repo name that only starts the same", text: "see octo/demo-extra#12", want: [] },
  { name: "owner that only ends the same", text: "see xocto/demo#12", want: [] },
  { name: "repo name without owner", text: "see demo#12", want: [] },
  { name: "dot in the repo name is literal", repo: "octo/demo.js", text: "octo/demoXjs#12 octo/demo.js#13", want: [13] },
  // issue URL
  { name: "this repo's issue URL", text: `see ${URL}/12`, want: [12] },
  { name: "issue URL ignores letter case", text: "https://github.com/Octo/Demo/issues/12", want: [12] },
  { name: "issue URL reads the whole number", text: `${URL}/123`, want: [123] },
  { name: "issue URL before a period", text: `See ${URL}/12.`, want: [12] },
  { name: "issue URL as a markdown link target", text: `[title](${URL}/12)`, want: [12] },
  { name: "comment anchor adds no second number", text: `${URL}/12#issuecomment-3456`, want: [12] },
  { name: "issue URL with a letter after", text: `${URL}/12abc`, want: [] },
  { name: "another repo's issue URL", text: "https://github.com/other/repo/issues/12", want: [] },
  { name: "issue URL of a repo that only starts the same", text: "https://github.com/octo/demo-extra/issues/12", want: [] },
  { name: "same path on another host", text: "https://gitlab.com/octo/demo/issues/12", want: [] },
  { name: "look-alike host", text: "https://github.com.example.com/octo/demo/issues/12", want: [] },
  // code
  { name: "inline code", text: "run `git show #12` now", want: [] },
  { name: "double-backtick inline code", text: "a ``x ` #12`` b", want: [] },
  { name: "owner/repo#N in inline code", text: "`octo/demo#12`", want: [] },
  { name: "issue URL in inline code", text: `\`${URL}/12\``, want: [] },
  { name: "prose around inline code still counts", text: "#1 `#2` #3", want: [1, 3] },
  { name: "unclosed backtick opens no code", text: "a ` b #12", want: [12] },
  { name: "backtick fence", text: lines("#1", "```", "#2", "```", "#3"), want: [1, 3] },
  { name: "backtick fence with an info string", text: lines("```js", "// #2", "```", "#3"), want: [3] },
  { name: "tilde fence", text: lines("~~~", "#2", "~~~", "#3"), want: [3] },
  { name: "fence with CRLF line ends", text: "#1\r\n```\r\n#2\r\n```\r\n#3", want: [1, 3] },
  { name: "shorter fence does not close a longer one", text: lines("````", "```", "#2", "```", "#3", "````", "#4"), want: [4] },
  { name: "other fence character does not close", text: lines("```", "~~~", "#2", "```", "#3"), want: [3] },
  { name: "unclosed fence runs to the end", text: lines("#1", "```", "#2"), want: [1] },
  // shape of the result
  { name: "empty text", text: "", want: [] },
  { name: "ascending by number, not by text", text: "#100 #20 #3", want: [3, 20, 100] },
  { name: "duplicates across forms collapse", text: `#12 octo/demo#12 ${URL}/12 #12`, want: [12] },
  { name: "all three forms together", text: `#3 octo/demo#2 ${URL}/1 other/repo#9`, want: [1, 2, 3] },
];

for (const { name, text, repo = REPO, want } of refCases) {
  test(`extractRefs: ${name}`, () => {
    assert.deepStrictEqual(api("extractRefs")(text, { repo }), want, name);
  });
}

test("extractRefs: the target repo is compared without letter case", () => {
  assert.deepStrictEqual(api("extractRefs")("octo/demo#12", { repo: "Octo/Demo" }), [12]);
});

test("extractRefs: calling twice gives the same answer", () => {
  const extractRefs = api("extractRefs");
  assert.deepStrictEqual(extractRefs("#1 `#2` #3", { repo: REPO }), [1, 3]);
  assert.deepStrictEqual(extractRefs("#1 `#2` #3", { repo: REPO }), [1, 3]);
});

// Issue text is written by anyone, so a crafted body must not stall the scan.
const hostileCases = [
  { name: "backticks", text: "` ".repeat(30000) },
  { name: "slashes and word characters", text: "a/".repeat(30000) },
  { name: "hash signs", text: "#".repeat(60000) },
];
for (const { name, text } of hostileCases) {
  test(`extractRefs: long run of ${name} ends quickly`, () => {
    const extractRefs = api("extractRefs");
    const started = Date.now();
    assert.deepStrictEqual(extractRefs(`${text}\n\n#12`, { repo: REPO }), [12], name);
    assert.ok(Date.now() - started < 5000, `${name}: ${Date.now() - started} ms`);
  });
}

const branchCases = [
  { name: "feature", branch: "feature/2708-sweep-issues", want: 2708 },
  { name: "fix", branch: "fix/12-crash", want: 12 },
  { name: "refactor", branch: "refactor/12-split", want: 12 },
  { name: "docs", branch: "docs/12-readme", want: 12 },
  { name: "chore", branch: "chore/12-bump", want: 12 },
  { name: "refs/heads/ prefix", branch: "refs/heads/feature/2708-sweep-issues", want: 2708 },
  { name: "only the first number counts", branch: "feature/12-2411-argv", want: 12 },
  { name: "release/2026", branch: "release/2026", want: null },
  { name: "refs/heads/release/2026", branch: "refs/heads/release/2026", want: null },
  { name: "unknown type with the right shape", branch: "release/2026-spring", want: null },
  { name: "number inside the slug", branch: "feature/pin-2411-argv", want: null },
  { name: "type that only ends the same", branch: "hotfix/12-crash", want: null },
  { name: "prefix before the type", branch: "user/feature/12-crash", want: null },
  { name: "no slug", branch: "feature/2708", want: null },
  { name: "empty slug", branch: "feature/2708-", want: null },
  { name: "letters glued to the number", branch: "feature/12abc-crash", want: null },
  { name: "main", branch: "main", want: null },
  { name: "empty", branch: "", want: null },
];

for (const { name, branch, want } of branchCases) {
  test(`branchIssue: ${name}`, () => {
    assert.strictEqual(api("branchIssue")(branch), want, name);
  });
}
