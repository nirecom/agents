"use strict";
// Tests: bin/workflow/test-diff-scope
// Tags: TL1, bin, run-tests, baseline, test-diff-scope, digest, diff-set, scope:issue-specific
// The diff set (working tree diff plus untracked files) and the digest: a HEAD-only advance keeps
// it, a content change moves it, a git failure yields `error`. One row per input path.

const assert = require("node:assert/strict");
const { SCOPES, UNRELATED, git, writeFiles, makeRepo, scopeOf, scopeRows, checkCase } = require("./common");

const T = "tests/bin/t.js";
const HELPER = { [T]: "// Tests: lib/target.js\nrequire(\"../lib/helper\");\n", "tests/lib/helper.js": "module.exports = 1;\n" };
const HEX = /^[0-9a-f]{64}$/;

function untrackedFileIsInTheDiffSet() {
  checkCase({ name: "untracked-file-read-by-the-test", test: T, want: "inside",
    base: { [T]: "// Tests: lib/target.js\nconst fs = require(\"fs\");\nconst path = require(\"path\");\n"
      + "fs.readdirSync(path.join(__dirname, \"../cases\"));\n", "tests/cases/c1.txt": "a\n" },
    change: { "tests/cases/new.txt": "new\n" } });
}

function digestSurvivesAHeadOnlyAdvance() {
  for (const { name, base, change } of [
    { name: "outside", base: HELPER, change: UNRELATED },
    { name: "inside", base: HELPER, change: { "tests/lib/helper.js": "module.exports = 2;\n" } },
    { name: "undeterminable", base: { [T]: "require(process.argv[2]);\n" }, change: UNRELATED },
  ]) {
    const { dir, base: sha } = makeRepo(base);
    writeFiles(dir, change);
    const before = scopeOf(dir, sha, T);
    assert.equal(before.scope, name, `${name}: scope before the advance (reason: ${before.reason})`);
    assert.match(before.digest, HEX, `${name}: digest is a sha256`);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "advance"]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", "empty"]);
    const after = scopeOf(dir, sha, T);
    assert.equal(after.scope, before.scope, `${name}: scope after the advance`);
    assert.equal(after.digest, before.digest, `${name}: digest unchanged when only HEAD advances`);
  }
}

function digestFollowsContent() {
  for (const { name, base, first, second } of [
    { name: "inside-dependency-content", base: HELPER,
      first: { "tests/lib/helper.js": "module.exports = 2;\n" }, second: { "tests/lib/helper.js": "module.exports = 3;\n" } },
    { name: "undeterminable-diff-set-content", base: { [T]: "require(process.argv[2]);\n" },
      first: { "other/unrelated.txt": "one\n" }, second: { "other/unrelated.txt": "two\n" } },
  ]) {
    const { dir, base: sha } = makeRepo(base);
    writeFiles(dir, first);
    const one = scopeOf(dir, sha, T);
    writeFiles(dir, second);
    const two = scopeOf(dir, sha, T);
    assert.equal(two.scope, one.scope, `${name}: scope stays`);
    assert.notEqual(two.digest, one.digest, `${name}: digest moves with the content`);
  }
}

function gitFailureYieldsError() {
  const { dir } = makeRepo(HELPER);
  writeFiles(dir, UNRELATED);
  const row = scopeOf(dir, "0000000000000000000000000000000000000000", T);
  assert.equal(row.digest, "error", `bogus-base: digest (scope ${row.scope}, reason ${row.reason})`);
  assert.ok(SCOPES.includes(row.scope), `bogus-base: scope ${row.scope} in the vocabulary`);
}

function oneRowPerPath() {
  const { dir, base } = makeRepo({ ...HELPER, "tests/bin/u.js": "require(process.argv[2]);\n" });
  writeFiles(dir, UNRELATED);
  const paths = [T, "tests/bin/u.js"];
  const rows = scopeRows(dir, base, paths);
  assert.deepEqual([...rows.keys()].sort(), [...paths].sort(), "one row per input path");
  for (const p of paths) {
    const row = rows.get(p);
    assert.ok(row.fields.length >= 4, `${p}: four tab fields`);
    assert.ok(SCOPES.includes(row.scope), `${p}: scope ${row.scope} in the vocabulary`);
  }
  assert.equal(rows.get(T).scope, "outside", "helper-only test is outside");
  assert.equal(rows.get("tests/bin/u.js").scope, "undeterminable", "dynamic require is undeterminable");
  assert.ok(rows.get("tests/bin/u.js").reason.length > 0, "undeterminable row carries a reason");
}

module.exports = { untrackedFileIsInTheDiffSet, digestSurvivesAHeadOnlyAdvance, digestFollowsContent, gitFailureYieldsError, oneRowPerPath };
