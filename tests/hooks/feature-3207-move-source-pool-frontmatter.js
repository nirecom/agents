"use strict";
// Tests: hooks/pre-commit.d/checks/tests-frontmatter/frontmatter-gate.js, hooks/lib/test-gates/frontmatter/staged.js, hooks/lib/test-gates/self-impl-judge.js
// Tags: TL2, hooks, pre-commit, frontmatter, self-impl, scope:issue-specific
// #3207: the frontmatter gate subtracts what a same-commit move source already had at HEAD:
// MISSING_HARNESS_SOURCE when a same-language source did not load the helper, and each
// SELF_IMPLEMENTED_HARNESS key up to the source's count. A new violation, another test language,
// a key duplicated past its count, and the new-flat-test rejection still block.
// TL3 gap (what this test does NOT catch):
// - a real `git commit` through the installed hook chain (the runner drives one gate)
// Mitigation: the branch's own commits move real tests through the installed hook.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3207-fm-"));
const NEUTRAL = path.join(ROOT, "cwd");
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(NEUTRAL);
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const C = require("./feature-3207-move-source-pool/common");
const { sh, SELF_IMPL, gate, passes, blocks, notNamed, stage, git, once } = C;
const { mkRepo } = C.make({ ROOT, NEUTRAL, gitInit });

const NO_HARNESS = "MISSING_HARNESS_SOURCE";
const SI = "SELF_IMPLEMENTED_HARNESS";
const FM = [NO_HARNESS, SI];
const fm = (repo) => gate(repo, "frontmatter");
const SRC = "tests/bin/old.sh";
const CASES = [["a", "bin/foo.sh"]];
const HARNESSLESS = sh("bin/foo.sh", CASES, { noHarness: true });
const SELF_MADE = sh("bin/foo.sh", CASES, { pre: SELF_IMPL });
// A JS test that never loads the helper.
const JS_HARNESSLESS = ["// Tests: bin/foo.js", "// Tags: scope:common", 'const { test } = require("node:test");',
  'test("a", () => {});', ""].join("\n");

caseBegin("harnessless-rename-passes", "hooks/lib/test-gates/frontmatter/staged.js");
test("a git mv of a test that never loaded the helper passes: the same-language source was harnessless", () => {
  const repo = mkRepo({ [SRC]: HARNESSLESS });
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  passes(fm(repo), FM);
});
caseEnd();

caseBegin("harnessless-from-harnessed-source-blocks", "hooks/lib/test-gates/frontmatter/staged.js");
test("a harnessless destination whose source loaded the helper is a new violation and blocks", () => {
  const repo = mkRepo({ [SRC]: sh("bin/foo.sh", CASES) });
  const dest = "tests/bin/renamed.sh";
  stage(repo, { [dest]: HARNESSLESS }, [SRC]);
  blocks(fm(repo), NO_HARNESS, dest);
});
caseEnd();

caseBegin("other-language-harnessless-blocks", "hooks/lib/test-gates/frontmatter/staged.js");
test("a harnessless bash source does not excuse a harnessless JS destination", () => {
  const repo = mkRepo({ [SRC]: HARNESSLESS });
  const dest = "tests/bin/moved.js";
  stage(repo, { [dest]: JS_HARNESSLESS }, [SRC]);
  blocks(fm(repo), NO_HARNESS, dest);
});
caseEnd();

// A harnessless two-case source split: it stays as an M row, and the new file never loads the helper.
const TWO_BARE = sh("bin/foo.sh", [["a", "bin/foo.sh"], ["b", "bin/foo.sh"]], { noHarness: true });
const BARE_B = sh("bin/foo.sh", [["b", "bin/foo.sh"]], { noHarness: true });
const modified = (srcAfter) => {
  const repo = mkRepo({ [SRC]: TWO_BARE });
  stage(repo, { [SRC]: srcAfter, "tests/bin/new.sh": BARE_B });
  const status = git(repo, "diff", "--cached", "--name-status", "--no-renames", "--", SRC);
  assert.ok(status.startsWith("M\t"), status);
  return fm(repo);
};

caseBegin("shrunk-modified-source-lends-harnessless", "hooks/lib/test-gates/frontmatter/staged.js");
test("a split that leaves the harnessless source as a shrunk M row lends its state to the destination", () => {
  passes(modified(HARNESSLESS), FM);
});
caseEnd();

caseBegin("grown-modified-source-lends-no-harnessless", "hooks/lib/test-gates/frontmatter/staged.js");
test("a harnessless M source whose code grew is no move source: the new harnessless test blocks", () => {
  blocks(modified(`${TWO_BARE}echo more\n`), NO_HARNESS, "tests/bin/new.sh");
});
caseEnd();

caseBegin("self-impl-rename-passes","hooks/lib/test-gates/self-impl-judge.js");
test("a git mv of a test with a self-made counter and pass passes: the source had those keys", () => {
  const repo = mkRepo({ [SRC]: SELF_MADE });
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  passes(fm(repo), FM);
});
caseEnd();

// The source's self-made keys copied into two destinations (path order: a, then b).
const dup = once(() => {
  const repo = mkRepo({ [SRC]: SELF_MADE });
  stage(repo, { "tests/bin/si-a.sh": SELF_MADE, "tests/bin/si-b.sh": SELF_MADE }, [SRC]);
  return fm(repo);
});

caseBegin("self-impl-beyond-count-blocks", "hooks/lib/test-gates/self-impl-judge.js");
test("self-made harness keys duplicated past the source's count block the second destination", () => {
  blocks(dup(), SI, "tests/bin/si-b.sh");
});
caseEnd();

caseBegin("self-impl-within-count-subtracted", "hooks/lib/test-gates/self-impl-judge.js");
test("the first destination in path order takes the source's self-made harness keys", () => {
  notNamed(dup(), SI, "tests/bin/si-a.sh");
});
caseEnd();

caseBegin("new-flat-test-still-rejected", "hooks/pre-commit.d/checks/tests-frontmatter/frontmatter-gate.js");
test("a test moved directly under tests/ is still rejected as a new flat entrypoint", () => {
  const repo = mkRepo({ [SRC]: sh("bin/foo.sh", CASES) });
  git(repo, "mv", SRC, "tests/flat.sh");
  const p = fm(repo);
  assert.strictEqual(p.rc, 1, p.show);
  assert.ok(p.text.includes("tests/flat.sh") && p.text.includes("directly under tests/"), p.show);
});
caseEnd();

caseBegin("frontmatter-block-carries-guidance", "hooks/pre-commit.d/checks/tests-frontmatter/frontmatter-gate.js");
test("the frontmatter block message ends with the move-source guidance line", () => {
  const p = dup();
  C.carriesGuidance(p.text, p.show);
});
caseEnd();
