"use strict";
// Tests: hooks/lib/test-gates/prose-read.js, hooks/lib/test-gates/prose-read/bash.js, hooks/lib/test-gates/prose-read/js.js, hooks/lib/test-gates/prose-read/targets.js, bin/check-prose-read/cli.js
// Tags: TL2, bin, prose-read, scope:issue-specific
// #1452: bin/check-prose-read.sh finds tests that read a prompt or docs .md as text (PROSE_TEXT_READ)
// or count its lines (PROSE_LINE_COUNT). Positive and negative detector rows, the HEAD diff, the
// worktree move-source pool, the usage contract and the --scan mode, all over temp fixtures.
// TL3 gap (what this test does NOT catch):
// - a scan of the real tests/ tree (the S2/S5 survey runs that by hand)
// Mitigation: every detector rule of the plan's S1 has a positive or negative row here.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f1452-cli-"));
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

const F = require("./feature-1452-prose-read-cli/fixtures");
const { CHECKOUT, posix, writeRel, shBody, jsBody, run, put, expectHighs, expectClean, L1, L1B, L2, L3, LWC } = F;
const { mkRepo } = F.make({ ROOT, NEUTRAL, gitInit });
const REL = "tests/bin/fx.sh";
const RELJ = "tests/bin/fx.js";
let seq = 0;
const fx = (body, ext = "sh") => put(NEUTRAL, `f${++seq}.${ext}`, body);
const cli = (args) => run(args, { cwd: NEUTRAL });

caseBegin("bash-positive-root-x-op-matrix", "hooks/lib/test-gates/prose-read.js");
test("every bash read op (rg/cut/diff/cmp included) over every accepted root (./ and ../ included) is one HIGH at its line", () => {
  for (const name of Object.keys(F.ROOTS)) {
    const m = F.rootMatrix(name);
    const r = cli(["--rel", REL, fx(m.body)]);
    expectHighs(r, REL, m.expected);
  }
});
caseEnd();

caseBegin("bash-positive-full-format", "bin/check-prose-read/cli.js");
test("a grep read prints the full HIGH line: rel, line, tail, op and code", () => {
  const r = cli(["--rel", REL, fx(shBody([L1]))]);
  assert.strictEqual(r.rc, 1, r.show);
  assert.deepStrictEqual(r.highs, [`HIGH: ${REL} line ${F.SH_FIRST}: reads rules/test.md as text (grep) code=PROSE_TEXT_READ`], r.show);
});
caseEnd();

caseBegin("js-positive-reads", "hooks/lib/test-gates/prose-read/js.js");
test("JS reads through path.join/resolve, a template, concatenation, a variable and every read call are HIGH", () => {
  const m = F.jsMatrix();
  const r = cli(["--rel", RELJ, fx(m.body, "js")]);
  expectHighs(r, RELJ, m.expected);
});
caseEnd();

caseBegin("bash-negatives-each-clean", "hooks/lib/test-gates/prose-read.js");
test("each bash negative (temp root, spawn args, cp, existence, comment, heredoc, quoted op, non-target) is clean", () => {
  for (const name of Object.keys(F.SH_NEG)) {
    const r = cli(["--rel", REL, fx(F.shNeg(name))]);
    assert.strictEqual(r.rc, 0, `${name}: ${r.show}`);
    assert.deepStrictEqual(r.highs, [], `${name}: ${r.show}`);
  }
});
caseEnd();

caseBegin("js-negatives-each-clean", "hooks/lib/test-gates/prose-read.js");
test("each JS negative (temp root, spawn args, copy, existence, read into write, comment, string, non-target) is clean", () => {
  for (const name of Object.keys(F.JS_NEG)) {
    const r = cli(["--rel", RELJ, fx(F.jsNeg(name), "js")]);
    assert.strictEqual(r.rc, 0, `${name}: ${r.show}`);
    assert.deepStrictEqual(r.highs, [], `${name}: ${r.show}`);
  }
});
caseEnd();

caseBegin("negatives-do-not-mask-a-positive", "hooks/lib/test-gates/prose-read.js");
test("all negatives together plus one real read give exactly that one HIGH (bash and JS)", () => {
  const sl = [...F.allShNeg(), L3];
  const rs = cli(["--rel", REL, fx(shBody(sl))]);
  expectHighs(rs, REL, [{ line: F.SH_FIRST + sl.length - 1, tail: "agents/test-reviewer.md", code: "PROSE_TEXT_READ" }]);
  const jl = [...F.allJsNeg(), 'const z = fs.readFileSync(path.join(ROOT, "rules", "test.md"), "utf8");'];
  const rj = cli(["--rel", RELJ, fx(jsBody(jl), "js")]);
  expectHighs(rj, RELJ, [{ line: F.JS_FIRST + jl.length - 1, tail: "rules/test.md", code: "PROSE_TEXT_READ" }]);
});
caseEnd();

caseBegin("python-single-file-not-judged", "hooks/lib/test-gates/prose-read/targets.js");
test("a .py test in single-file mode is not judged: rc 0, no HIGH", () => {
  const body = 'import os\nROOT = os.path.dirname(__file__)\nopen(os.path.join(ROOT, "rules", "test.md")).read()\n';
  expectClean(cli(["--rel", "tests/bin/fx.py", put(NEUTRAL, "py/fx.py", body)]));
});
caseEnd();

caseBegin("own-test-files-are-clean", "hooks/lib/test-gates/prose-read.js");
test("the #1452 test files themselves (fixtures as string literals) give no finding", () => {
  const own = [
    path.join(__dirname, "feature-1452-prose-read-cli.js"),
    path.join(__dirname, "feature-1452-prose-read-cli", "fixtures.js"),
    path.join(CHECKOUT, "tests", "hooks", "feature-1452-prose-read-gate.js"),
    path.join(CHECKOUT, "tests", "hooks", "feature-1452-prose-read-gate", "fixtures.js"),
  ].filter((p) => fs.existsSync(p)).map(posix);
  expectClean(cli(own));
});
caseEnd();

caseBegin("multi-file-mode-positive-control", "bin/check-prose-read/cli.js");
test("several files without --rel: only the file that reads a prompt gets a HIGH (control for the self-check)", () => {
  const clean = put(NEUTRAL, "multi/clean.sh", shBody(["echo ok"]));
  const reads = put(NEUTRAL, "multi/reads.sh", shBody([L1]));
  const r = cli([clean, reads]);
  assert.strictEqual(r.rc, 1, r.show);
  assert.strictEqual(r.highs.length, 1, r.show);
  assert.ok(r.highs[0].includes("reads.sh") && r.highs[0].includes("rules/test.md"), r.show);
  assert.ok(!r.highs[0].includes("clean.sh"), r.show);
});
caseEnd();

// HEAD diff: the head copy holds L1 and L2.
const HEAD = () => fx(shBody([L1, L2]));
const diff = (post) => cli(["--rel", REL, "--head", HEAD(), fx(shBody(post))]);

caseBegin("head-same-or-moved-is-clean", "hooks/lib/test-gates/prose-read.js");
test("the same findings, or the same findings on moved lines, are clean against --head", () => {
  expectClean(diff([L1, L2]));
  expectClean(diff(["echo moved", L2, L1]));
});
caseEnd();

caseBegin("head-one-more-same-key", "hooks/lib/test-gates/prose-read.js");
test("one more read of a key already in head is exactly one HIGH, at the later line", () => {
  expectHighs(diff([L1, L2, L1B]), REL, [{ line: F.SH_FIRST + 2, tail: "rules/test.md", code: "PROSE_TEXT_READ" }]);
});
caseEnd();

caseBegin("head-new-tail-or-new-code", "hooks/lib/test-gates/prose-read.js");
test("a new tail, or the same tail under another code (wc -l), is a HIGH for that key", () => {
  expectHighs(diff([L1, L2, L3]), REL, [{ line: F.SH_FIRST + 2, tail: "agents/test-reviewer.md", code: "PROSE_TEXT_READ" }]);
  expectHighs(diff([LWC, L2]), REL, [{ line: F.SH_FIRST, tail: "rules/test.md", code: "PROSE_LINE_COUNT" }]);
});
caseEnd();

caseBegin("head-fewer-is-clean", "hooks/lib/test-gates/prose-read.js");
test("fewer findings than head are clean", () => {
  expectClean(diff([L1]));
});
caseEnd();

caseBegin("no-head-reports-all", "hooks/lib/test-gates/prose-read.js");
test("without --head every finding is HIGH", () => {
  const r = cli(["--rel", REL, fx(shBody([L1, L2]))]);
  assert.strictEqual(r.highs.length, 2, r.show);
});
caseEnd();

caseBegin("missing-head-file-exits-2", "bin/check-prose-read/cli.js");
test("a --head file that does not exist exits 2", () => {
  const r = cli(["--rel", REL, "--head", posix(path.join(NEUTRAL, "absent.sh")), fx(shBody([L1]))]);
  assert.strictEqual(r.rc, 2, r.show);
});
caseEnd();

// Pool: SRC committed in a temp repo; the moved copy is judged from cwd = repo as tests/bin/dest.sh.
const SRC = "tests/bin/src.sh";
const pool = (repo, body) => run(["--rel", "tests/bin/dest.sh", "--source-pool", "worktree", fx(body)], { cwd: repo });
const removeSrc = (repo) => fs.rmSync(path.join(repo, ...SRC.split("/")));

caseBegin("pool-deleted-source-lends", "hooks/lib/test-gates/prose-read.js");
test("a copy of a source deleted from the working tree is clean; one more read is one HIGH", () => {
  const a = mkRepo({ [SRC]: shBody([L1, L2]) });
  removeSrc(a);
  expectClean(pool(a, shBody([L1, L2])));
  const b = mkRepo({ [SRC]: shBody([L1, L2]) });
  removeSrc(b);
  expectHighs(pool(b, shBody([L1, L2, L1B])), "tests/bin/dest.sh", [{ line: F.SH_FIRST + 2, tail: "rules/test.md", code: "PROSE_TEXT_READ" }]);
});
caseEnd();

caseBegin("pool-intact-source-lends-nothing", "hooks/lib/test-gates/prose-read.js");
test("while the source is intact the copy's findings are HIGH", () => {
  const repo = mkRepo({ [SRC]: shBody([L1, L2]) });
  const r = pool(repo, shBody([L1, L2]));
  assert.strictEqual(r.rc, 1, r.show);
  assert.strictEqual(r.highs.length, 2, r.show);
});
caseEnd();

caseBegin("pool-modified-source-lends-the-drop", "hooks/lib/test-gates/prose-read.js");
test("a source trimmed from 2 reads of a key to 1 lends exactly 1", () => {
  const a = mkRepo({ [SRC]: shBody([L1, L1B]) });
  writeRel(a, SRC, shBody([L1]));
  expectClean(pool(a, shBody([L1])));
  const b = mkRepo({ [SRC]: shBody([L1, L1B]) });
  writeRel(b, SRC, shBody([L1]));
  expectHighs(pool(b, shBody([L1, L1B])), "tests/bin/dest.sh", [{ line: F.SH_FIRST + 1, tail: "rules/test.md", code: "PROSE_TEXT_READ" }]);
});
caseEnd();

caseBegin("usage-errors-exit-2", "bin/check-prose-read/cli.js");
test("--rel with 2 files, --head without a value, a missing file and the --source-pool misuses exit 2", () => {
  const a = fx(shBody([L1]));
  const b = fx(shBody([L2]));
  const cases = [
    ["--rel", REL, a, b],
    [a, "--head"],
    ["--rel", REL, posix(path.join(NEUTRAL, "missing.sh"))],
    ["--rel", REL, "--source-pool", "worktree", "--head", b, a],
    ["--source-pool", "worktree", a, b],
  ];
  const repo = mkRepo();
  for (const args of cases) {
    const r = run(args, { cwd: repo });
    assert.strictEqual(r.rc, 2, `${args.join(" ")}: ${r.show}`);
  }
});
caseEnd();

caseBegin("output-lines-and-idempotence", "bin/check-prose-read/cli.js");
test("every stdout line is a HIGH/WARN line with a code, and a rerun prints the same", () => {
  const f = fx(F.rootMatrix("checkout").body);
  const r1 = cli(["--rel", REL, f]);
  const r2 = cli(["--rel", REL, f]);
  assert.ok(r1.highs.length > 0, r1.show);
  for (const l of r1.lines) assert.match(l, /^(HIGH|WARN): .* code=[A-Z_]+$/, r1.show);
  for (const l of r1.highs) assert.match(l, /^HIGH: .* code=/, r1.show);
  assert.strictEqual(r2.rc, r1.rc, r2.show);
  assert.strictEqual(r2.stdout, r1.stdout, r2.show);
});
caseEnd();

// Scan repo: tracked and untracked findings in range, out-of-range and ignored findings, a .py WARN.
function scanRepo() {
  const repo = mkRepo({
    "tests/bin/a.sh": shBody([L1]),
    "tests/_archive/old.sh": shBody([L1]),
    "tests/lib/h.sh": shBody([L2]),
    "bin/tool.sh": shBody([L1]),
    "tests/bin/clean.sh": shBody(["echo ok"]),
    ".gitignore": "tests/bin/ignored.sh\n",
  });
  writeRel(repo, "tests/bin/new.sh", shBody([L3]));
  writeRel(repo, "tests/bin/ignored.sh", shBody([L1]));
  writeRel(repo, "tests/bin/x.py", 'P = "rules/test.md"\n');
  return repo;
}
const named = (lines, rel) => lines.filter((l) => l.includes(rel));

caseBegin("scan-range-and-untracked", "bin/check-prose-read/cli.js");
test("--scan reports tracked and untracked tests in range, skips _archive, lib, ignored and non-tests files", () => {
  const repo = scanRepo();
  for (const r of [run(["--scan", "--root", posix(repo)], { cwd: NEUTRAL }), run(["--scan"], { cwd: repo })]) {
    assert.strictEqual(r.rc, 1, r.show);
    assert.strictEqual(named(r.highs, "tests/bin/a.sh").length, 1, r.show);
    assert.strictEqual(named(r.highs, "tests/bin/new.sh").length, 1, r.show);
    for (const rel of ["tests/_archive/old.sh", "tests/lib/h.sh", "tests/bin/ignored.sh", "bin/tool.sh", "tests/bin/clean.sh"]) {
      assert.deepStrictEqual(named(r.lines, rel), [], `${rel}: ${r.show}`);
    }
    assert.strictEqual(r.highs.length, 2, r.show);
    const w = named(r.warns, "tests/bin/x.py");
    assert.strictEqual(w.length, 1, r.show);
    assert.ok(w[0].endsWith("code=PROSE_READ_LANGUAGE_UNJUDGED"), r.show);
  }
});
caseEnd();

const SKILL = "$SCRIPT_CHECKOUT_ROOT/skills/write-tests/SKILL.md";

caseBegin("option-value-pattern-is-not-a-read", "hooks/lib/test-gates/prose-read/bash.js");
test("a .md word that is the pattern behind an option with a value (grep -m 1 -F) is not a read", () => {
  expectClean(cli(["--rel", REL, fx(shBody(["printf x | grep -m 1 -F 'pw1-session-progress.md'"]))]));
});
caseEnd();

caseBegin("option-value-does-not-shift-operands", "hooks/lib/test-gates/prose-read/bash.js");
test("value-taking and pattern options (-m, -e, -f, --regexp, -g, head -n) leave the file operand a read: one HIGH each", () => {
  const lines = [
    `grep -m 1 -F pat "${SKILL}"`,
    `grep -e foo "${SKILL}"`,
    `head -n 5 "${SKILL}"`,
    `grep -efoo "${SKILL}"`,
    `grep --regexp=foo "${SKILL}"`,
    `grep -f "${SKILL}" in.txt`,
    `sed -f "${SKILL}" in.txt`,
    `awk -f prog.awk "${SKILL}"`,
    `rg -e foo "${SKILL}"`,
    `grep -m 1 -F 'x.md' "${SKILL}"`,
    `rg -g '*.md' foo "${SKILL}"`,
    `grep -e a -e b "${SKILL}"`,
  ];
  for (const [i, l] of lines.entries()) {
    const r = cli(["--rel", REL, fx(shBody([l]))]);
    expectHighs(r, REL, [{ line: F.SH_FIRST, tail: "skills/write-tests/SKILL.md", code: "PROSE_TEXT_READ" }]);
    assert.strictEqual(r.highs.length, 1, `case ${i}: ${r.show}`);
  }
});
caseEnd();

caseBegin("scan-clean-repo-exits-0", "bin/check-prose-read/cli.js");
test("--scan of a repo without findings exits 0", () => {
  const repo = mkRepo({ "tests/bin/clean.sh": shBody(["echo ok"]) });
  expectClean(run(["--scan", "--root", posix(repo)], { cwd: NEUTRAL }));
});
caseEnd();
