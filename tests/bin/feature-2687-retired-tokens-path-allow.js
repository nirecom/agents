"use strict";
// Tests: bin/lib/check-migration-blocks/retired-tokens.js
// Tags: TL2, bin, migration-blocks, retired-tokens, lint, pre-commit, scope:issue-specific
// #2687 C4-5: the registry line kinds `path` (a token matched against the file path) and
// `allow` (a glob whose files skip the migration's re and path tokens, never its words).
// Every case runs the PR's checker on a fixture repo in --staged and --all alike, through the
// #2820 fixture. Split from feature-2820-retired-tokens.js, which is at its time budget.
const { caseBegin, caseEnd } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const F = require("./feature-2820-retired-tokens/fixture");

after(() => F.finish());

const PATH_LINE = `# path ${F.DEMO_ID} (?<![A-Za-z0-9])old_mod(?![a-z])`;
const ALLOW = (glob, reason) => `# allow ${F.DEMO_ID} ${glob}${reason ? ` ${reason}` : ""}`;
const REASON = "other sense, line-reviewed #2687";
const OK_LINE = "const ok = 1;\n";
const PATH_MESSAGE = new RegExp(`^hooks/old_mod\\.js: error: retired token '[^']+' of migration ${F.DEMO_ID} in the file path$`, "m");

// name | registry lines | fixture files | expected rc | output that must / must not appear
const cases = [
  { name: "path token in the file path fails with the path message",
    lines: [PATH_LINE], files: { "hooks/old_mod.js": OK_LINE },
    rc: 1, match: [PATH_MESSAGE], absent: [] },
  { name: "path token not in the file path passes, and content is not a path",
    lines: [PATH_LINE],
    files: { "hooks/new_mod.js": OK_LINE, "hooks/old_model.js": OK_LINE, "hooks/c.js": "require('./old_mod');\n" },
    rc: 0, match: [], absent: [] },
  { name: "allow skips the re and path tokens of its files",
    lines: [PATH_LINE, ALLOW("hooks/{old_mod.js,legacy.js}", REASON)],
    files: { "hooks/old_mod.js": "old_call(1);\n", "hooks/legacy.js": "old_call(2);\n" },
    rc: 0, match: [], absent: [] },
  { name: "allow covers only its glob",
    lines: [PATH_LINE, ALLOW("hooks/{old_mod.js,legacy.js}", REASON)],
    files: { "hooks/legacy.js": "old_call(2);\n", "hooks/other.js": "old_call(3);\n" },
    rc: 1, match: [/hooks\/other\.js:1\b/], absent: [/hooks\/legacy\.js/] },
  { name: "allow keeps the word tokens of its files, and is not except",
    lines: [ALLOW("hooks/legacy.js", REASON)],
    files: { "hooks/legacy.js": "const x = OLD_TOKEN;\nold_call(1);\n" },
    rc: 1, match: [/hooks\/legacy\.js:1\b/], absent: [/hooks\/legacy\.js:2\b/, /^EXCEPTED/m] },
  // The accepted twin of the next row: its rc 2 therefore comes from the empty reason.
  { name: "allow with a reason is accepted",
    lines: [ALLOW("hooks/legacy.js", "other sense #2687")], files: { "hooks/legacy.js": OK_LINE },
    rc: 0, match: [], absent: [] },
  { name: "allow without a reason is a usage error",
    lines: [ALLOW("hooks/legacy.js", "")], files: { "hooks/legacy.js": OK_LINE },
    rc: 2, match: [/\S/], absent: [] },
];

caseBegin("registry path and allow line table", "bin/lib/check-migration-blocks/retired-tokens.js");
for (const { name, lines, files, rc, match, absent } of cases) {
  test(name, () => {
    const res = F.both(F.makeRepo(files, { registry: F.demoRegistry(lines) }));
    for (const mode of ["staged", "all"]) {
      const r = res[mode];
      const out = r.stdout + r.stderr;
      assert.strictEqual(r.rc, rc, `${name} --${mode}: ${F.show(r)}`);
      for (const re of match) assert.match(out, re, `${name} --${mode}: ${F.show(r)}`);
      for (const re of absent) assert.doesNotMatch(out, re, `${name} --${mode}: ${F.show(r)}`);
    }
  });
}
caseEnd();
