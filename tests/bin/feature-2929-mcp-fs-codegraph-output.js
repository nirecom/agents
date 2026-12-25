"use strict";
// Tests: bin/lib/mcp-fs-server/codegraph-output.js
// Tags: TL1, scope:issue-specific, issue-2929, mcp-fs, codegraph, output-check, denied-names
// #2929 Step 20-4: a codegraph result is returned whole or not at all. The table holds both sides: results that
// name only allowed files, and results that name a denied or outside path in each place codegraph writes one.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { put } = require("./feature-2929-mcp-fs/client");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2929-cgout-")));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.join(TMP, "main", ".claude", "worktrees", "x");
const SECRET = crypto.randomBytes(12).toString("hex");
put(ROOT, "src/app.js", "const a = 1;\nmodule.exports = a;\n");
put(ROOT, "src/util.js", "exports.b = 2;\n");
for (const rel of ["prod.env", "src/.env.js", "sub/.git/config"]) put(ROOT, rel, `TOKEN = "${SECRET}"\n`);
put(TMP, "outside.txt", `${SECRET}\n`);
const OUTSIDE_ABS = path.join(TMP, "outside.txt");
const PARENT_ABS = path.join(TMP, "main");

// check loads the module inside the case, so a missing module fails each case on its own.
const check = (stdout) => require("../../bin/lib/mcp-fs-server/codegraph-output").checkCodegraphOutput(ROOT, stdout);
const HEAD = "**Exploration: how does app start**\n\nFound 2 symbols in 2 files.\n\n";
const section = (file, body, suffix = " — a") => `**\`${file}\`**${suffix}\n\n\`\`\`javascript\n${body}\n\`\`\`\n\n`;
const APP = section("src/app.js", "1\tconst a = 1;\n2\tmodule.exports = a;");

caseBegin("a-result-naming-only-allowed-files-is-returned", "bin/lib/mcp-fs-server/codegraph-output.js");
for (const { name, stdout } of [
  { name: "every section codegraph writes", stdout: `${HEAD}**Blast radius**\n\n- \`a\` (src/app.js:1) — 1 caller in \`src/util.js\`\n- src/util.js: b\n\n**Relationships**\n\n**calls:**\n- a → b\n\n**Source Code**\n\n${APP}${section("src/util.js", "1\texports.b = 2;")}` },
  { name: "denied names as text inside the fence of an allowed file", stdout: `${HEAD}${section("src/app.js", `1\tconst f = ".env";\n2\tload("prod.env", \`src/.env.js\`, "${OUTSIDE_ABS.replace(/\\/g, "/")}");`)}` },
  { name: "words that name no existing file, away from any path position", stdout: `${HEAD}See \`no/such/.env\` or "lib/none.js" and gone/prod.env here.\n\n${APP}` },
  { name: "process.env as a symbol name and in one-line bodies", stdout: `${HEAD}- \`process.env\` (src/app.js:1) — 1 caller in \`src/util.js\`\n- \`src/util.js:1\`: \`const h = process.env.HOME || process.env;\`\n\nIt reads process.env once, "process.env" twice.\n\n${APP}` },
  { name: "the reviewer's own query names a denied file", stdout: `**Exploration: who reads prod.env and src/.env.js**\n\n${APP}` },
  { name: "a heading with no symbols after it", stdout: `${HEAD}${section("src/app.js", "1\tconst a = 1;", "")}` },
  { name: "an elision line in the middle of a fence", stdout: `${HEAD}${section("src/app.js", "1\tconst a = 1;\n\n… lines 2-2 of `a` elided — codegraph_explore `src/app.js:2-2` returns them")}` },
  { name: "no source section", stdout: `${HEAD}- \`a\` (src/app.js:1)\n` },
]) {
  test(name, () => {
    const got = check(stdout);
    assert.strictEqual(got.ok, true, got.reason);
    assert.ok(got.text.includes(stdout.slice(stdout.indexOf("\n") + 1).trim()), "the result is returned uncut");
  });
}
// An exact symbol name is answered without an Exploration line (codegraph as installed on 2026-12-23).
const DEFINED_AT = "**`a`** (function) — defined at `src/app.js:1`; 1 site in 1 file depends on it.";
test("a result with no Exploration line keeps its first line", () => {
  const stdout = `${DEFINED_AT}\n\n${APP}**Called by** (1 site, 1 file)\n- \`src/util.js:1\`: \`exports.b = 2;\`\n`;
  const got = check(stdout);
  assert.strictEqual(got.ok, true, got.reason);
  assert.ok(got.text.includes(stdout.trim()), "the first line is not dropped");
});
caseEnd();

// refused(stdout) — nothing of the result comes back, and the reason carries neither a path nor content.
function refused(stdout) {
  const got = check(stdout);
  assert.strictEqual(got.ok, false);
  assert.deepStrictEqual(Object.keys(got).sort(), ["ok", "reason"]);
  assert.ok(typeof got.reason === "string" && got.reason.trim() !== "", "a reason is given");
  assert.ok(!/\.env|\.git|outside|app\.js|gone|none\.txt|TOKEN/.test(got.reason) && !got.reason.includes(SECRET), got.reason);
}

caseBegin("a-denied-or-outside-path-anywhere-refuses-the-whole-result", "bin/lib/mcp-fs-server/codegraph-output.js");
for (const { name, extra } of [
  { name: "a heading for prod.env", extra: section("prod.env", `1\tTOKEN = "${SECRET}"`) },
  { name: "a heading for .env.js, an extension codegraph indexes", extra: section("src/.env.js", `1\tTOKEN = "${SECRET}"`) },
  { name: "a heading for a nested .git file", extra: section("sub/.git/config", `1\t${SECRET}`) },
  { name: "a heading outside the root", extra: section("../../../../outside.txt", `1\t${SECRET}`) },
  { name: "(path:line)", extra: "- `TOKEN` (src/.env.js:1) — 1 caller\n" },
  { name: "(path:line) outside the root", extra: `- \`TOKEN\` (${OUTSIDE_ABS}:1)\n` },
  { name: "a path in backticks", extra: "tests: `prod.env`\n" },
  { name: "a path and a line range in backticks", extra: "explore `src/.env.js:1-1` for more\n" },
  { name: "- path: symbols", extra: "- src/.env.js: TOKEN\n" },
  { name: "a caller with its one-line body", extra: `src/.env.js:1 TOKEN = "${SECRET}"\n` },
  { name: "a quoted path", extra: 'opened by "prod.env" at start\n' },
  { name: "a bare relative path to the outside", extra: "see ../../../../outside.txt here\n" },
  { name: "the warning that names another worktree's index", extra: `⚠ CodeGraph results below come from a different git worktree (${PARENT_ABS}), not this one.\n` },
  { name: "a second Exploration line, which is not the reviewer's query", extra: "**Exploration: prod.env**\n" },
]) {
  test(`${name}, before the source section`, () => refused(`${HEAD}${extra}\n${APP}`));
  test(`${name}, after the source section`, () => refused(`${HEAD}${APP}${extra}`));
}
test("a first line that is not an Exploration line is checked", () => refused(`${DEFINED_AT.replace("src/app.js", "src/.env.js")}\n\n${APP}`));
caseEnd();

// Each place where codegraph's own wording marks a path (installed package, 2026-12-23). An index can be stale,
// so a denied path there counts whether or not the file still exists.
const POSITIONS = [
  { name: "- path: symbols", at: (p) => `- ${p}: loadApp` },
  { name: "- path (edited", at: (p) => `  - ${p} (edited 120ms ago, pending sync)` },
  { name: "- `path`", at: (p) => `- \`${p}\`` },
  { name: "(path:line)", at: (p) => `- \`loadApp\` (${p}:3) — 1 caller` },
  { name: "(path:line-line)", at: (p) => `see loadApp (${p}:3-9)` },
  { name: "`path:line`", at: (p) => `- \`${p}:3\`: \`loadApp();\`` },
  { name: "`path:line-line`", at: (p) => `codegraph_explore \`${p}:3-9\` returns them` },
  { name: "@path:line", at: (p) => `dynamic: callback @${p}:3` },
  { name: "1 caller in", at: (p) => `- \`a\` (src/app.js:1) — 1 caller in \`${p}\`` },
  { name: "callers in, second of a list", at: (p) => `- \`a\` (src/app.js:1) — 2 callers in \`src/util.js\`, \`${p}\`` },
  { name: "1 view:", at: (p) => `- \`a\` (src/app.js:1) — 1 caller in 1 view: \`${p}\`` },
  { name: "views:", at: (p) => `- \`a\` (src/app.js:1) — 3 callers in \`src/util.js\`; 2 views: \`src/app.js\`, \`${p}\`` },
  { name: "tests:", at: (p) => `- \`a\` (src/app.js:1) — 2 callers in \`src/util.js\`; tests: \`src/app.js\`, \`${p}\`` },
  { name: "tested via callers:", at: (p) => `- \`a\` (src/app.js:1) — 1 caller in \`src/util.js\`; tested via callers: \`${p}\`` },
  { name: "Imported or re-exported in", at: (p) => `**Imported or re-exported in** \`src/util.js:1\`, \`${p}\`` },
  { name: "copybook source", at: (p) => `**COBOL copybook \`CUST\`** — source \`${p}\`; included at 1 site:` },
  { name: "Already sent earlier", at: (p) => `> **Already sent earlier in this conversation:** \`${p}\` lines 1-3` },
  { name: "Trimmed for size:", at: (p) => `> **Verbatim source for 2 files is included above.** Trimmed for size: \`src/app.js\`, \`${p}\`; gap markers name what was elided.` },
  { name: "Not pinned:", at: (p) => `Pinned 1 file. Not pinned: \`src/util.js\`, \`${p}\`, which define none of the named symbols.` },
  { name: "Changed on disk after the last index sync:", at: (p) => `> ⚠ Changed on disk after the last index sync: src/app.js, ${p}. Line numbers referencing these files may be shifted.` },
  { name: "These files changed", at: (p) => `These files changed or became unavailable after their last sync:\n- src/app.js\n- ${p}` },
  { name: "Freshness could not be verified", at: (p) => `Freshness could not be verified within the validation budget for 2 files:\n- src/app.js\n- ${p}` },
  { name: "parentheses around one backticked path", at: (p) => `the loader (\`${p}\`) runs first` },
];
const placed = (line) => `${HEAD}${APP}${line}\n`;

caseBegin("a-denied-path-in-a-path-position-refuses-even-when-absent", "bin/lib/mcp-fs-server/codegraph-output.js");
for (const { name, at } of POSITIONS) {
  for (const { kind, rel } of [
    { kind: "an existing denied file", rel: "src/.env.js" },
    { kind: "an absent .env.js", rel: "gone/.env.js" },
    { kind: "an absent prod.env", rel: "gone/prod.env" },
    { kind: "an absent file outside the root", rel: "../../../../none.txt" },
  ]) {
    test(`${name}: ${kind}`, () => refused(placed(at(rel))));
  }
}
for (const rel of ["gone/.env.js", "../../../../none.txt"]) {
  test(`a heading for the absent ${rel}`, () => refused(`${HEAD}${section(rel, "1\tconst a = 1;")}`));
}
caseEnd();

caseBegin("a-deleted-allowed-path-in-a-path-position-is-returned", "bin/lib/mcp-fs-server/codegraph-output.js");
for (const { name, at } of POSITIONS) {
  test(`${name}: an allowed file that was deleted, and one that exists`, () => {
    for (const rel of ["src/gone.js", "src/app.js"]) {
      const got = check(placed(at(rel)));
      assert.strictEqual(got.ok, true, `${rel}: ${got.reason}`);
      assert.ok(got.text.includes(at(rel)), "the line is returned uncut");
    }
  });
}
caseEnd();

caseBegin("a-fence-it-cannot-attribute-refuses-the-result","bin/lib/mcp-fs-server/codegraph-output.js");
for (const { name, stdout } of [
  { name: "a fence with no heading", stdout: `${HEAD}\`\`\`javascript\n1\tconst a = 1;\n\`\`\`\n` },
  { name: "a fence that is not closed", stdout: `${HEAD}**\`src/app.js\`** — a\n\n\`\`\`javascript\n1\tconst a = 1;\n` },
  { name: "a fence that does not start with a line number", stdout: `${HEAD}${section("src/app.js", "const a = 1;")}` },
  { name: "a heading for a file that does not exist", stdout: `${HEAD}${section("src/gone.js", "1\tconst a = 1;")}` },
]) {
  test(name, () => refused(stdout));
}
caseEnd();
