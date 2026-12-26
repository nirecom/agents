"use strict";
// Tests: bin/sweep-issues/rewrite-paths.js
// Tags: TL2, sweep-issues, paths, table-driven, scope:issue-specific
// #2708: rewriteIssue replaces the moved paths of an issue title and body, and reports the rest.
// TL3 gap (what this test does NOT catch):
// - how GitHub renders the rewritten body; feature-2708-close-gate.sh covers the edit that sends it.

require("../lib/harness");
const assert = require("node:assert");
const { test } = require("node:test");
const path = require("node:path");

let mod = {};
let loadError = "";
try {
  mod = require(path.resolve(__dirname, "../../bin/sweep-issues/rewrite-paths.js"));
} catch (err) {
  loadError = String(err.message).split("\n")[0];
}
function rewrite(title, body) {
  assert.strictEqual(typeof mod.rewriteIssue, "function", `rewriteIssue is not available: ${loadError}`);
  return mod.rewriteIssue({ title, body }, moves);
}

const MOVES = [
  ["bin/old.sh", "moved", "bin/new.sh", ""], ["hooks/a.js", "moved", "hooks/lib/a.js", ""],
  ["bin/chain.sh", "moved", "bin/old.sh", ""], ["bin/split.sh", "ambiguous", null, "multiple-targets"],
  ["bin/gone.sh", "gone", null, ""], ["bin/typo.sh", "never-existed", null, ""],
  ["bin/lost.sh", "unknown", null, "shallow"], ["bin/live.sh", "exists", null, ""],
];
const moves = new Map(MOVES.map(([p, state, target, reason]) => [p, { path: p, state, target, reason }]));

const T = "a title";
// name | title | body | want title | want body without the note | changed | remaining
const ROWS = [
  ["one path in the body", T, "run bin/old.sh now", T, "run bin/new.sh now", "bin/old.sh>bin/new.sh@body", ""],
  ["title only", "fix bin/old.sh", "no path", "fix bin/new.sh", "no path", "bin/old.sh>bin/new.sh@title", ""],
  ["title and body", "bin/old.sh", "bin/old.sh", "bin/new.sh", "bin/new.sh", "bin/old.sh>bin/new.sh@body bin/old.sh>bin/new.sh@title", ""],
  ["two paths, two targets", T, "bin/old.sh and hooks/a.js", T, "bin/new.sh and hooks/lib/a.js", "bin/old.sh>bin/new.sh@body hooks/a.js>hooks/lib/a.js@body", ""],
  ["every occurrence", T, "bin/old.sh\nbin/old.sh", T, "bin/new.sh\nbin/new.sh", "bin/old.sh>bin/new.sh@body", ""],
  ["a target that moved itself is not replaced twice", T, "bin/chain.sh bin/old.sh", T, "bin/old.sh bin/new.sh", "bin/chain.sh>bin/old.sh@body bin/old.sh>bin/new.sh@body", ""],
  ["backquotes, brackets and punctuation", T, "`bin/old.sh`, (bin/old.sh) \"bin/old.sh\": bin/old.sh.", T, "`bin/new.sh`, (bin/new.sh) \"bin/new.sh\": bin/new.sh.", "bin/old.sh>bin/new.sh@body", ""],
  ["Japanese text on both sides", T, "\u300cbin/old.sh\u300d\u3068bin/old.sh\u3092", T, "\u300cbin/new.sh\u300d\u3068bin/new.sh\u3092", "bin/old.sh>bin/new.sh@body", ""],
  ["a URL beside an independent path", T, "https://example.com/blob/main/bin/old.sh and bin/old.sh", T, "https://example.com/blob/main/bin/old.sh and bin/new.sh", "bin/old.sh>bin/new.sh@body", "bin/old.sh=not-independent@body"],
  ["the other states stay and are reported", T, "bin/old.sh bin/split.sh bin/gone.sh bin/typo.sh bin/lost.sh bin/live.sh", T, "bin/new.sh bin/split.sh bin/gone.sh bin/typo.sh bin/lost.sh bin/live.sh", "bin/old.sh>bin/new.sh@body", "bin/gone.sh=gone@body bin/lost.sh=unknown@body bin/split.sh=ambiguous@body bin/typo.sh=never-existed@body"],
  ["several targets alone change nothing", "bin/split.sh", "see bin/split.sh", "bin/split.sh", "see bin/split.sh", "", "bin/split.sh=ambiguous@body bin/split.sh=ambiguous@title"],
  ["no path at all", T, "plain words\n", T, "plain words\n", "", ""],
  ["a live path only", T, "bin/live.sh", T, "bin/live.sh", "", ""],
];
// name | text around the path, `*` marks bin/old.sh | independent
const NEIGHBOURS = [
  ...[..."x9_./\\:@$~%#?&=+-"].map((c) => [`preceded by ${c}`, `${c}*`, false]),
  ...["x", "_", "/", "\\", "-", ".bak"].map((c) => [`followed by ${c}`, `*${c}`, false]),
  ...["*", "(*)", "[*]", "'*'", "*,", "*;", "*:", "*!", "*."].map((c) => [`written as ${c}`, c, true]),
];

const joined = (rows, form) => [...new Set(rows.map(form))].sort().join(" ");
const trimEnd = (s) => s.replace(/\s+$/, "");

// The body is `want`, a blank line, and the note exactly once as the last line.
function assertNoted(want, got) {
  const note = mod.UPDATED_NOTE;
  assert.ok(typeof note === "string" && note.trim(), "UPDATED_NOTE is not exported");
  const lines = trimEnd(got).split("\n");
  assert.strictEqual(lines.filter((l) => l.includes(note)).length, 1, "the note appears once");
  assert.strictEqual(lines.pop(), note, "the note is the last line");
  assert.strictEqual(lines.pop(), "", "a blank line precedes the note");
  assert.strictEqual(trimEnd(lines.join("\n")), trimEnd(want), "body");
}

for (const [name, title, body, wantTitle, wantBody, changed, remaining] of ROWS) {
  test(`rewrites: ${name}`, () => {
    const got = rewrite(title, body);
    assert.strictEqual(got.title, wantTitle, "title");
    assert.strictEqual(joined(got.changed, (c) => `${c.path}>${c.target}@${c.field}`), changed, "changed");
    assert.strictEqual(joined(got.remaining, (r) => `${r.path}=${r.reason}@${r.field}`), remaining, "remaining");
    if (changed) assertNoted(wantBody, got.body);
    else assert.strictEqual(got.body, wantBody, "an unchanged body stays as given");
  });
}

for (const [name, around, independent] of NEIGHBOURS) {
  test(`${independent ? "replaces" : "leaves alone"} a path ${name}`, () => {
    const body = `run ${around.replace("*", "bin/old.sh")} end`;
    const got = rewrite(T, body);
    if (independent) return assertNoted(body.replace("bin/old.sh", "bin/new.sh"), got.body);
    assert.strictEqual(got.body, body);
    assert.deepStrictEqual(got.changed, []);
  });
}

test("a second rewrite adds no second note", () => {
  const first = rewrite(T, "bin/old.sh").body;
  assertNoted("hooks/lib/a.js bin/new.sh", rewrite(T, `hooks/a.js ${first}`).body);
});

test("the note names no path", () => {
  assert.doesNotMatch(String(mod.UPDATED_NOTE || "bin/x"), /(bin|hooks|skills|tests|rules|agents|install|docs)\//);
});
