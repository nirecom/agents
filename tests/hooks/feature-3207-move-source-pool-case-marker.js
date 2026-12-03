"use strict";
// Tests: hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js
// Tags: TL2, hooks, pre-commit, case-markers, scope:issue-specific, dup-group-keep:time-hard-limit
// #3207: the case-marker gate subtracts what a same-commit move source already had at HEAD:
// MISSING_CASE_MARKERS when a same-language source was markerless (a D row, or an M row whose code
// shrank), MALFORMED_CASE_MARKER one line per malformed marker the source lost. A new violation,
// a source in another test language, or an unrelated grown M row still blocks.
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
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3207-cm-"));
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
const { sh, js, MB, gate, passes, blocks, notNamed, stage, git, once } = C;
const { mkRepo } = C.make({ ROOT, NEUTRAL, gitInit });

const HDR = "bin/foo.sh, bin/bar.sh";
const MISSING = "MISSING_CASE_MARKERS";
const MALFORMED = "MALFORMED_CASE_MARKER";
const CM = [MISSING, MALFORMED];
const cm = (repo) => gate(repo, "case-markers");
const SRC = "tests/bin/old.sh";
const MARKERLESS = sh(HDR, [["one"], ["two"]], { noMarkers: true });
// One begin marker left unclosed: one malformed marker.
const UNCLOSED = sh(HDR, [["a", "bin/foo.sh"]], { post: [`${MB} "z" "bin/bar.sh"`, "echo z"] });

caseBegin("markerless-rename-passes", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a git mv of a markerless two-target test passes: the same-language source was markerless", () => {
  const repo = mkRepo({ [SRC]: MARKERLESS });
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  passes(cm(repo), CM);
});
caseEnd();

caseBegin("malformed-rename-passes", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a git mv of a test with one unclosed marker passes: the source had that malformed marker", () => {
  const repo = mkRepo({ [SRC]: UNCLOSED });
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  passes(cm(repo), CM);
});
caseEnd();

// The one malformed marker of the source copied into two destinations (path order: a, then b).
const dup = once(() => {
  const repo = mkRepo({ [SRC]: UNCLOSED });
  stage(repo, { "tests/bin/mal-a.sh": UNCLOSED, "tests/bin/mal-b.sh": UNCLOSED }, [SRC]);
  return cm(repo);
});

caseBegin("malformed-beyond-count-blocks", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a malformed marker duplicated past the source's count blocks the second destination", () => {
  blocks(dup(), MALFORMED, "tests/bin/mal-b.sh");
});
caseEnd();

caseBegin("malformed-within-count-subtracted", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("the first destination in path order takes the source's malformed marker", () => {
  notNamed(dup(), MALFORMED, "tests/bin/mal-a.sh");
});
caseEnd();

caseBegin("markerless-from-marked-source-blocks", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a markerless destination whose source had markers is a new violation and blocks", () => {
  const repo = mkRepo({ [SRC]: sh(HDR, [["one", "bin/foo.sh"], ["two", "bin/bar.sh"]]) });
  const dest = "tests/bin/renamed.sh";
  stage(repo, { [dest]: MARKERLESS }, [SRC]);
  blocks(cm(repo), MISSING, dest);
});
caseEnd();

caseBegin("other-language-source-not-subtracted", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a markerless bash source does not excuse a markerless JS destination", () => {
  const repo = mkRepo({ [SRC]: MARKERLESS });
  const dest = "tests/bin/moved.js";
  stage(repo, { [dest]: js("bin/foo.js, bin/foo.sh") }, [SRC]);
  blocks(cm(repo), MISSING, dest);
});
caseEnd();

caseBegin("grown-modified-source-lends-no-state", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a markerless M source whose code grew is no move source: a new markerless test blocks", () => {
  const repo = mkRepo({ [SRC]: MARKERLESS });
  const dest = "tests/bin/new.sh";
  stage(repo, { [SRC]: MARKERLESS.replace("echo two\n", "echo two\necho three\n"), [dest]: MARKERLESS });
  blocks(cm(repo), MISSING, dest);
});
caseEnd();

caseBegin("shrunk-modified-source-lends-markerless", "hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("a split that leaves the markerless source as a shrunk M row lends its state to the destination", () => {
  const repo = mkRepo({ [SRC]: MARKERLESS });
  stage(repo, { [SRC]: MARKERLESS.replace("echo two\n", ""), "tests/bin/new.sh": sh(HDR, [["two"]], { noMarkers: true }) });
  const status = git(repo, "diff", "--cached", "--name-status", "--no-renames", "--", SRC);
  assert.ok(status.startsWith("M\t"), status);
  passes(cm(repo), CM);
});
caseEnd();

caseBegin("case-marker-block-carries-guidance","hooks/pre-commit.d/checks/tests-frontmatter/case-markers-gate.js");
test("the case-marker block message ends with the move-source guidance line", () => {
  const p = dup();
  C.carriesGuidance(p.text, p.show);
});
caseEnd();
