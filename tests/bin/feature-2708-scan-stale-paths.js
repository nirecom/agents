"use strict";
// Tests: bin/sweep-issues/scan-stale-paths.js
// Tags: TL1, bin, sweep-issues, stale-paths, parser, table-driven, scope:issue-specific
// #2708: the exported extractPaths / uniquePaths / classifyIssue, and the row format --moves
// accepts. The rest of the CLI is covered by tests/bin/bin-sweep-issues-scan-stale-paths.sh.

const { isolate } = require("../lib/harness");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { test, after } = require("node:test");
const os = require("node:os");
const path = require("node:path");

after(isolate());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scan-stale-paths-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const TARGET = "bin/sweep-issues/scan-stale-paths.js";
const file = path.resolve(__dirname, "..", "..", TARGET);

// A module that runs its CLI on require would exit this process before any case runs, which
// reads as a pass. A child loads it first; only one that survives that is loaded here.
let mod = null;
let loadError = "";
const probe = spawnSync(process.execPath, ["-e", "require(process.argv[1]); process.stdout.write('loaded')", file], {
  input: "",
  encoding: "utf8",
  timeout: 30000,
});
if (probe.stdout === "loaded") mod = require(file);
else loadError = String(probe.stderr).trim().split("\n")[0] || `require ended the process (exit ${probe.status}); its CLI ran`;

function api(name) {
  if (mod === null) assert.fail(`cannot load ${TARGET}: ${loadError}`);
  assert.strictEqual(typeof mod[name], "function", `${TARGET} exports ${name}`);
  return mod[name];
}

// One expected occurrence; start / end index the original string, end excluded.
const at = (field, start, end, p, independent) => ({ path: p, field, start, end, independent });
const body = (start, end, p, independent) => at("body", start, end, p, independent);
const title = (start, end, p, independent) => at("title", start, end, p, independent);

const pathCases = [
  { name: "plain", body: "see bin/a.sh here", want: [body(4, 12, "bin/a.sh", true)] },
  { name: "trailing dot", body: "see bin/a.sh.", want: [body(4, 12, "bin/a.sh", true)] },
  { name: "in parentheses", body: "(bin/a.sh),", want: [body(1, 9, "bin/a.sh", true)] },
  { name: "in backticks", body: "`bin/a.sh`", want: [body(1, 9, "bin/a.sh", true)] },
  { name: "line suffix", body: "bin/a.sh:12", want: [body(0, 8, "bin/a.sh", true)] },
  { name: "next to Japanese letters", body: "\u5834\u6240\u306fbin/a.sh\u3067\u3059", want: [body(3, 11, "bin/a.sh", true)] },
  { name: "title only", title: "fix bin/a.sh", body: "plain text", want: [title(4, 12, "bin/a.sh", true)] },
  {
    name: "every occurrence, title first",
    title: "bin/a.sh",
    body: "bin/b.js bin/a.sh bin/b.js",
    want: [title(0, 8, "bin/a.sh", true), body(0, 8, "bin/b.js", true), body(9, 17, "bin/a.sh", true), body(18, 26, "bin/b.js", true)],
  },
  { name: "same path both ways", body: "bin/a.sh x/bin/a.sh", want: [body(0, 8, "bin/a.sh", true), body(11, 19, "bin/a.sh", false)] },
  // not independent: part of something larger
  { name: "URL", body: "https://example.com/bin/a.sh", want: [body(20, 28, "bin/a.sh", false)] },
  { name: "inner part of a longer path", body: "lib/src/bin/a.sh", want: [body(8, 16, "bin/a.sh", false)] },
  { name: "after a variable", body: "$ROOT/bin/a.sh", want: [body(6, 14, "bin/a.sh", false)] },
  { name: "backup suffix", body: "bin/a.js.bak", want: [body(0, 8, "bin/a.js", false)] },
  { name: "after a dot", body: ".bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a backslash", body: "\\bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a colon", body: ":bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after an at sign", body: "@bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a dollar sign", body: "$bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a tilde", body: "~bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a percent sign", body: "%bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a hash sign", body: "#bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a question mark", body: "?bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after an ampersand", body: "&bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after an equals sign", body: "=bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a plus sign", body: "+bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "after a hyphen", body: "-bin/a.sh", want: [body(1, 9, "bin/a.sh", false)] },
  { name: "before a slash", body: "bin/a.sh/x", want: [body(0, 8, "bin/a.sh", false)] },
  { name: "before a backslash", body: "bin/a.sh\\x", want: [body(0, 8, "bin/a.sh", false)] },
  { name: "before a hyphen", body: "bin/a.sh-x", want: [body(0, 8, "bin/a.sh", false)] },
  // not a path at all
  { name: "letter glued to the front", body: "xbin/a.sh", want: [] },
  { name: "path traversal", body: "bin/../a.sh", want: [] },
];

for (const c of pathCases) {
  test(`extractPaths: ${c.name}`, () => {
    const got = api("extractPaths")({ title: c.title || "t", body: c.body });
    assert.deepStrictEqual(got.map((o) => at(o.field, o.start, o.end, o.path, o.independent)), c.want, c.name);
  });
}

const issue = { number: 7, title: "bin/b.js", body: "x/bin/a.sh bin/b.js bin/a.sh" };

test("uniquePaths keeps first-seen order and the path that is not independent", () => {
  assert.deepStrictEqual(api("uniquePaths")(api("extractPaths")(issue)), ["bin/b.js", "bin/a.sh"]);
});

test("classifyIssue reads the states from the Map", () => {
  const row = (p, state) => [p, { path: p, state, target: null, reason: "" }];
  const got = api("classifyIssue")(issue, new Map([row("bin/b.js", "gone"), row("bin/a.sh", "unknown")]));
  assert.deepStrictEqual(
    [got.number, got.status, got.missing, got.total, got.tokensCsv],
    [7, "undetermined", 1, 2, "bin/b.js,bin/a.sh"],
  );
});

// scan(rows) — runs the CLI with a --moves file of these rows and one issue naming bin/gone.sh.
const GONE = "bin/gone.sh\tgone\t-\t-";
function scan(...rows) {
  const moves = path.join(tmp, "moves.tsv");
  fs.writeFileSync(moves, `${rows.join("\n")}\n`);
  const r = spawnSync(process.execPath, [file, "--moves", moves], {
    input: JSON.stringify([{ number: 1, title: "t", body: "see bin/gone.sh" }]),
    encoding: "utf8",
    timeout: 30000,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function assertAccepted(rows, name) {
  const got = scan(...rows);
  assert.deepStrictEqual([got.status, got.stdout], [0, "1\tstale\t1\t1\tbin/gone.sh\n"], `${name}: ${got.stderr}`);
}

test("--moves accepts a file with no header line", () => {
  assertAccepted([GONE], "no header");
});

const HEADER = "# moved-paths/1 head=0123abc history=complete reason=-";
const badRows = [
  { name: "column count", good: "bin/x.sh\texists\t-\t-", bad: ["bin/x.sh\texists\t-", "bin/x.sh\texists\t-\t-\t-"] },
  { name: "unknown state", good: "bin/x.sh\tunknown\t-\tshallow", bad: ["bin/x.sh\tdeleted\t-\t-", "bin/x.sh\tGone\t-\t-"] },
];

for (const c of badRows) {
  test(`--moves refuses a malformed row: ${c.name}`, () => {
    // The well-formed row first: a CLI that refuses every --moves file must not pass here.
    assertAccepted([HEADER, GONE, c.good], `${c.name}, well-formed`);
    for (const row of c.bad) {
      const got = scan(HEADER, GONE, row);
      assert.deepStrictEqual([got.status, got.stdout], [2, ""], `${c.name}: ${JSON.stringify(row)}`);
      assert.notStrictEqual(got.stderr.trim(), "", `${c.name}: stderr says why`);
    }
  });
}
