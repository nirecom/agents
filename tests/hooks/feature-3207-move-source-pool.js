"use strict";
// Tests: hooks/lib/test-gates/language-match/judge.js, hooks/lib/test-gates/language-match/case-addition.js, hooks/lib/test-gates/language-match/check.js, hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js
// Tags: TL2, hooks, pre-commit, test-language-match, scope:issue-specific
// #3207: a test case moved inside one commit (rename, split, legacy move) is matched against the
// move-source pool built from the same commit's D/M rows under tests/, so an existing mismatched
// case or header token is not reported again at its new path. What is new, in another language,
// beyond the source's count, committed apart from the deletion, or staged mid-merge still blocks.
// TL3 gap (what this test does NOT catch):
// - a real `git commit` through the installed hook chain (the runner drives one gate)
// - an index with rename detection forced on by the user's diff.renames config
// Mitigation: the branch's own commits move real tests through the installed hook.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3207-lm-"));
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
const { sh, js, SELF_IMPL, MM_HDR, gate, passes, blocks, notNamed, stage, git, mergeInProgress, once } = C;
const { mkRepo } = C.make({ ROOT, NEUTRAL, gitInit });

const LM = ["TEST_LANGUAGE_MISMATCH", "CASE_ADDED_WITHOUT_MARKERS"];
const MM = "TEST_LANGUAGE_MISMATCH";
const SRC = "tests/bin/old.sh";
const OLD = sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"]]);
const lm = (repo) => gate(repo, "language-match");
// The fix-2108 shape: two-path header with a JS token, no helper load, a self-made counter and
// pass, no case markers.
const LEGACY = sh(MM_HDR, [["one"], ["two"]], { noHarness: true, noMarkers: true, pre: SELF_IMPL });

caseBegin("a-rename-passes", "hooks/lib/test-gates/language-match/judge.js");
test("(a) a git mv of a mismatched test passes, and the verdict is the same on a second run", () => {
  const repo = mkRepo({ [SRC]: OLD });
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  passes(lm(repo), LM);
  passes(lm(repo), LM);
});
caseEnd();

caseBegin("b-split-keeps-source-passes", "hooks/lib/test-gates/language-match/judge.js");
test("(b) a split: the source stays (M) with its matching case, two new files take one mismatched case each", () => {
  const repo = mkRepo({ [SRC]: sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"], ["k", "bin/foo.js"]]) });
  stage(repo, {
    [SRC]: sh("bin/foo.sh, bin/bar.sh", [["a", "bin/foo.sh"]]),
    "tests/bin/split-j.sh": sh(MM_HDR, [["j", "bin/foo.js"]]),
    "tests/bin/split-k.sh": sh(MM_HDR, [["k", "bin/foo.js"]]),
  });
  passes(lm(repo), LM);
});
caseEnd();

caseBegin("c-legacy-move-passes-all-gates", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("(c) a legacy fix-2108 test moved by git mv passes language-match, case-markers, frontmatter and test-runner", () => {
  const repo = mkRepo({ "tests/bin/legacy.sh": LEGACY });
  git(repo, "mv", "tests/bin/legacy.sh", "tests/bin/legacy-moved.sh");
  passes(lm(repo), LM);
  passes(gate(repo, "case-markers"), ["MISSING_CASE_MARKERS", "MALFORMED_CASE_MARKER"]);
  passes(gate(repo, "frontmatter"), ["MISSING_HARNESS_SOURCE", "SELF_IMPLEMENTED_HARNESS"]);
  passes(gate(repo, "test-runner"), []);
});
caseEnd();

caseBegin("d-matching-case-before-moved-case-passes", "hooks/lib/test-gates/language-match/judge.js");
test("(d) a new matching case placed before the moved mismatched case does not shift the match", () => {
  const repo = mkRepo({ [SRC]: OLD });
  stage(repo, { "tests/bin/new.sh": sh(MM_HDR, [["n", "bin/foo.sh"], ["a", "bin/foo.sh"], ["j", "bin/foo.js"]]) }, [SRC]);
  passes(lm(repo), LM);
});
caseEnd();

caseBegin("new-case-target-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("a moved test with a new mismatched case target still blocks on that target", () => {
  const repo = mkRepo({ [SRC]: OLD });
  const dest = "tests/bin/renamed.sh";
  stage(repo, { [dest]: sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"], ["p", "bin/foo.py"]]) }, [SRC]);
  blocks(lm(repo), MM, dest, "bin/foo.py");
});
caseEnd();

caseBegin("different-language-destination-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("a bash source does not cover a JS destination: the pool is per test language", () => {
  const repo = mkRepo({ [SRC]: OLD });
  const dest = "tests/bin/moved.js";
  stage(repo, { [dest]: js("bin/foo.sh, bin/foo.js", [["a", "bin/foo.sh"], ["j", "bin/foo.js"]]) }, [SRC]);
  blocks(lm(repo), MM, dest, "bin/foo.sh");
});
caseEnd();

const separate = once(() => {
  const repo = mkRepo({ [SRC]: OLD });
  git(repo, "rm", "-q", "--", SRC);
  git(repo, "commit", "-q", "-m", "drop");
  stage(repo, { "tests/bin/renamed.sh": OLD });
  return lm(repo);
});

caseBegin("separate-deletion-commit-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("a deletion committed apart from the new file leaves no source: the new file blocks", () => {
  blocks(separate(), MM, "tests/bin/renamed.sh", "bin/foo.js");
});
caseEnd();

caseBegin("commit-time-block-carries-guidance", "hooks/pre-commit.d/checks/tests-frontmatter/language-match-gate.js");
test("the language-match block message ends with the move-source guidance line", () => {
  const p = separate();
  C.carriesGuidance(p.text, p.show);
});
caseEnd();

caseBegin("merge-move-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("a move staged during a merge gets an empty pool and blocks", () => {
  const repo = mkRepo({ [SRC]: OLD });
  mergeInProgress(repo);
  git(repo, "mv", SRC, "tests/bin/renamed.sh");
  blocks(lm(repo), MM, "tests/bin/renamed.sh", "bin/foo.js");
});
caseEnd();

caseBegin("case-count-overrun-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("more mismatched cases per target than the source lost blocks", () => {
  const repo = mkRepo({ [SRC]: OLD });
  const dest = "tests/bin/renamed.sh";
  stage(repo, { [dest]: sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"], ["j2", "bin/foo.js"]]) }, [SRC]);
  blocks(lm(repo), MM, dest, "bin/foo.js");
});
caseEnd();

// One source case copied to two destinations: the gate consumes in staged-path order (sorted).
const dup = once(() => {
  const repo = mkRepo({ [SRC]: OLD });
  const body = sh("bin/foo.sh, bin/bar.sh", [["j", "bin/foo.js"]]);
  stage(repo, { "tests/bin/dup-a.sh": body, "tests/bin/dup-b.sh": body }, [SRC]);
  return lm(repo);
});

caseBegin("duplicate-second-destination-blocks", "hooks/lib/test-gates/language-match/judge.js");
test("one moved case duplicated to two destinations: the second in path order blocks", () => {
  blocks(dup(), MM, "tests/bin/dup-b.sh", "bin/foo.js");
});
caseEnd();

caseBegin("duplicate-first-destination-consumes", "hooks/lib/test-gates/language-match/judge.js");
test("one moved case duplicated to two destinations: the first in path order takes the source", () => {
  notNamed(dup(), MM, "tests/bin/dup-a.sh");
});
caseEnd();

caseBegin("markerless-code-growth-blocks", "hooks/lib/test-gates/language-match/case-addition.js");
test("a moved markerless test with more code lines than its source blocks as an unmarked addition", () => {
  const repo = mkRepo({ "tests/bin/legacy.sh": LEGACY });
  const dest = "tests/bin/legacy-moved.sh";
  stage(repo, { [dest]: LEGACY.replace("echo two\n", "echo two\necho three\necho four\n") }, ["tests/bin/legacy.sh"]);
  blocks(lm(repo), "CASE_ADDED_WITHOUT_MARKERS", dest);
});
caseEnd();

caseBegin("header-to-two-destinations-passes", "hooks/lib/test-gates/language-match/check.js");
test("a source header token carried into two destinations passes: header tokens are not consumed", () => {
  const repo = mkRepo({ [SRC]: OLD });
  stage(repo, {
    "tests/bin/hdr-a.sh": sh(MM_HDR, [["a", "bin/foo.sh"]]),
    "tests/bin/hdr-b.sh": sh(MM_HDR, [["b", "bin/bar.sh"]]),
  }, [SRC]);
  passes(lm(repo), LM);
});
caseEnd();

caseBegin("header-token-absent-from-source-blocks", "hooks/lib/test-gates/language-match/check.js");
test("a header token the source never had blocks at the destination", () => {
  const repo = mkRepo({ [SRC]: OLD });
  const dest = "tests/bin/renamed.sh";
  stage(repo, { [dest]: sh(`${MM_HDR}, bin/foo.py`, [["a", "bin/foo.sh"], ["j", "bin/foo.js"]]) }, [SRC]);
  blocks(lm(repo), MM, dest, "bin/foo.py");
});
caseEnd();

caseBegin("unrelated-modified-source-carries-no-header", "hooks/lib/test-gates/language-match/check.js");
test("an M source whose mismatch count did not drop lends no header token to a new file", () => {
  const repo = mkRepo({ [SRC]: OLD });
  const dest = "tests/bin/new.sh";
  stage(repo, { [SRC]: OLD.replace("echo a\n", "echo a-changed\n"), [dest]: sh(MM_HDR, [["a", "bin/foo.sh"]]) });
  blocks(lm(repo), MM, dest, "bin/foo.js");
});
caseEnd();

// One markerless pytest source (3 case units, 9 code lines) split into one destination that has case
// units and one that has none (top-level statements), so the second is charged on what the first left.
const ADD = "CASE_ADDED_WITHOUT_MARKERS";
const PY_SRC = "tests/bin/test_old.py";
const PY_A = "tests/bin/test_a.py";
const PY_B = "tests/bin/test_b.py";
const py = (lines) => ["# Tests: bin/foo.py, bin/baz.py", "# Tags: scope:common", ...lines, ""].join("\n");
const PY_OLD = py(["one", "two", "three"].flatMap((n) => [`def test_${n}():`, "    x = 1", "    assert x"]));
// counted(n) / uncounted(n): n code lines, with one case unit / with none.
const counted = (n) => py(["def test_moved():", ...Array.from({ length: n - 1 }, (_, i) => `    assert ${i + 1}`)]);
const uncounted = (n) => py(Array.from({ length: n }, (_, i) => `assert ${i + 1}`));
const split = (a, b) => {
  const repo = mkRepo({ "bin/baz.py": "\n", [PY_SRC]: PY_OLD });
  stage(repo, { [PY_A]: a, [PY_B]: b }, [PY_SRC]);
  return lm(repo);
};
// Without a working pytest analyzer both destinations would be measured in lines: fail, never pass.
const assertMeasures = () => {
  const S = require(path.join(C.CHECKOUT, "hooks", "lib", "test-gates", "source"));
  const { unitCount, codeLines } = require(path.join(C.CHECKOUT, "hooks", "lib", "test-gates", "language-match", "case-addition"));
  const R = require(path.join(C.CHECKOUT, "hooks", "lib", "test-gates", "registry"));
  const of = (body) => unitCount(R.match(PY_A).entry, S.mem(PY_A, Buffer.from(body)));
  assert.deepStrictEqual(of(PY_OLD), { count: 3 });
  assert.deepStrictEqual(of(counted(4)), { count: 1 });
  assert.deepStrictEqual(of(uncounted(4)), { why: "no case unit" });
  assert.strictEqual(codeLines(S.mem(PY_A, Buffer.from(PY_OLD)), PY_A), 9);
};
const overrun = (p) => {
  blocks(p, ADD, PY_B);
  assert.ok(p.text.includes("code lines moved 3 -> 4"), p.show);
  notNamed(p, ADD, PY_A);
};

caseBegin("addition-units-then-lines-shares-allowance", "hooks/lib/test-gates/language-match/case-addition.js");
test("a unit-counted first destination also uses up code lines: the uncountable second blocks on the rest", () => {
  assertMeasures();
  overrun(split(counted(6), uncounted(4)));
});
caseEnd();

caseBegin("addition-lines-then-units-shares-allowance", "hooks/lib/test-gates/language-match/case-addition.js");
test("an uncountable first destination drops the unit allowance: the unit-counted second blocks on lines", () => {
  assertMeasures();
  overrun(split(uncounted(6), counted(4)));
});
caseEnd();

caseBegin("addition-split-within-allowance-passes", "hooks/lib/test-gates/language-match/judge.js");
test("a two-way split within the moved lines passes in either measuring order", () => {
  assertMeasures();
  passes(split(counted(6), uncounted(3)), LM);
  passes(split(uncounted(6), counted(3)), LM);
});
caseEnd();
