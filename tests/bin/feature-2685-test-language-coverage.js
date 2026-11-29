"use strict";
// Tests: bin/test-language-coverage, hooks/lib/test-gates/language-match/coverage.js
// Tags: TL2, bin, test-language-match, scope:issue-specific
// #2685 S9: `bin/test-language-coverage --branch` lists every changed code path of the working
// tree (committed, staged, unstaged, untracked; deleted, non-code and tests/ paths left out) as
// path<TAB>language<TAB>covered-languages<TAB>status, status ok / uncovered-language / no-tests /
// unsupported. Tests are read from the working tree (untracked ones count); with everything staged
// its uncovered-language rows are exactly the gate's TEST_LANGUAGE_UNCOVERED paths.
// TL3 gap (what this test does NOT catch):
// - /write-tests WT-5 and /review-tests reading these rows in a live session
// Mitigation: tests/skills/feature-2685-write-tests-stop-contract.sh pins that wiring.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2685-cov-"));
const DECOY = path.join(ROOT, "decoy");
fs.mkdirSync(DECOY);
process.env.AGENTS_MAIN_ROOT = DECOY;
process.env.DEFAULT_BRANCHES = "main";
for (const k of ["CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const CHECKOUT = path.resolve(__dirname, "..", "..");
const CLI = path.join(CHECKOUT, "bin", "test-language-coverage");
const RUNNER = path.join(CHECKOUT, "tests", "lib", "precommit-check-runner.js");

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout;
}
function put(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
}
const MB = "case" + "_begin";
const ME = "case" + "_end";
const sh = (tests) => `#!/usr/bin/env bash\n# Tests: ${tests}\n# Tags: scope:common\n${MB} "a" "${tests.split(",")[0].trim()}"\necho a\n${ME}\n`;
const js = (tests) => `"use strict";\n// Tests: ${tests}\n// Tags: scope:common\nrequire("../lib/harness");\n`;

let seq = 0;
// mkRepo() — main holds the base; the checked-out branch feat changes it in every state.
function mkRepo({ changes = true } = {}) {
  const dir = path.join(ROOT, `repo-${++seq}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["core.autocrlf", "false"]]) git(dir, "config", k, v);
  put(dir, {
    "tests/lib/harness.sh": "\n", "tests/lib/harness.js": "\n",
    "lib/foo/run.sh": "echo run\n", "lib/foo/a.js": "module.exports = 1;\n", "lib/foo/x.rb": "puts 1\n",
    "lib/bar/b.js": "module.exports = 1;\n", "lib/gone.js": "module.exports = 1;\n", "docs/u.md": "# u\n",
    "tests/bin/foo-run.sh": sh("lib/foo"), "tests/bin/gone.sh": sh("lib/gone.js"),
  });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "branch", "-M", "main");
  git(dir, "checkout", "-q", "-b", "feat");
  if (!changes) return dir;
  put(dir, { "lib/foo/run.sh": "echo run2\n" });
  git(dir, "commit", "-q", "-am", "committed change");
  put(dir, {
    "lib/foo/a.js": "module.exports = 2;\n", "lib/foo/x.rb": "puts 2\n", "lib/bar/b.js": "module.exports = 2;\n",
    "docs/u.md": "# u2\n", "tests/bin/foo-run.sh": sh("lib/foo").replace("echo a", "echo a2"),
    "lib/new/n.js": "module.exports = 1;\n",
    "lib/pair/p.js": "module.exports = 1;\n", "tests/bin/pair.js": js("lib/pair/p.js"),
    "lib/solo/s.js": "module.exports = 1;\n", "tests/bin/solo.sh": sh("lib/solo"),
  });
  git(dir, "add", "--", "lib/bar/b.js");
  git(dir, "rm", "-q", "--", "lib/gone.js");
  return dir;
}

function runCli(repo, args = ["--branch"], env = process.env) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: "utf8", env, timeout: 120000 });
  const rows = String(r.stdout || "").split(/\r?\n/).filter(Boolean);
  return { rc: r.status, rows, stdout: r.stdout || "", stderr: r.stderr || "", show: `rc=${r.status} stdout=[${r.stdout}] stderr=[${r.stderr}]` };
}
const byPath = (c) => new Map(c.rows.map((l) => [l.split("\t")[0], l.split("\t")]));

const REPO = mkRepo();
const RUN = runCli(REPO);

caseBegin("one-row-per-changed-code-path", "bin/test-language-coverage");
test("rows are 4 TAB fields; deleted, non-code and tests/ paths are not listed", () => {
  assert.strictEqual(RUN.rc, 0, RUN.show);
  assert.ok(RUN.rows.length > 0 && RUN.rows.every((l) => l.split("\t").length === 4), RUN.show);
  const paths = [...byPath(RUN).keys()].sort();
  assert.deepStrictEqual(paths, ["lib/bar/b.js", "lib/foo/a.js", "lib/foo/run.sh", "lib/foo/x.rb", "lib/new/n.js", "lib/pair/p.js", "lib/solo/s.js"], RUN.show);
});
caseEnd();

caseBegin("each-status", "bin/test-language-coverage");
test("ok / uncovered-language / no-tests / unsupported over every change state", () => {
  const m = byPath(RUN);
  const want = {
    "lib/foo/run.sh": ["bash", "bash", "ok"], // committed on the branch
    "lib/foo/a.js": ["js", "bash", "uncovered-language"], // unstaged; covered by the lib/foo dir token
    "lib/bar/b.js": ["js", null, "no-tests"], // staged
    "lib/new/n.js": ["js", null, "no-tests"], // untracked, no test
    "lib/pair/p.js": ["js", "js", "ok"], // untracked code and untracked JS test
    "lib/solo/s.js": ["js", "bash", "uncovered-language"], // untracked code, only an untracked bash test
  };
  for (const [p, [lang, covered, status]] of Object.entries(want)) {
    const f = m.get(p) || [];
    assert.strictEqual(`${p} ${f[1]} ${f[3]}`, `${p} ${lang} ${status}`, RUN.show);
    if (covered) assert.strictEqual(`${p} covered=${f[2]}`, `${p} covered=${covered}`, RUN.show);
  }
  assert.strictEqual(`lib/foo/x.rb ${(m.get("lib/foo/x.rb") || [])[3]}`, "lib/foo/x.rb unsupported", RUN.show);
});
caseEnd();

caseBegin("staged-input-matches-the-gate", "hooks/lib/test-gates/language-match/coverage.js");
test("with everything staged, the gate's TEST_LANGUAGE_UNCOVERED paths equal the uncovered-language rows", () => {
  const repo = mkRepo();
  git(repo, "add", "-A");
  const c = runCli(repo);
  assert.strictEqual(c.rc, 0, c.show);
  const g = spawnSync(process.execPath, [RUNNER, "--cfg", CHECKOUT, "tests-frontmatter", "language-match"], { cwd: repo, encoding: "utf8", env: process.env, timeout: 180000 });
  const high = `${g.stdout}\n${g.stderr}`.split(/\r?\n/).filter((l) => l.includes("code=TEST_LANGUAGE_UNCOVERED"));
  const rows = [...byPath(c).values()];
  assert.ok(rows.some((f) => f[3] === "uncovered-language"), c.show);
  for (const f of rows) {
    const inGate = high.some((l) => l.includes(f[0]));
    assert.strictEqual(`${f[0]} gate=${inGate}`, `${f[0]} gate=${f[3] === "uncovered-language"}`, `gate=[${high.join(" | ")}] ${c.show}`);
  }
});
caseEnd();

caseBegin("empty-diff-and-read-only", "bin/test-language-coverage");
test("an unchanged branch prints nothing and exits 0; a run never changes the repo", () => {
  const clean = mkRepo({ changes: false });
  const c = runCli(clean);
  assert.deepStrictEqual([c.rc, c.stdout], [0, ""], c.show);
  const snap = (r) => [git(r, "status", "--porcelain", "--untracked-files=all"), git(r, "rev-parse", "HEAD"), git(r, "ls-files", "-s"), git(r, "stash", "list")];
  const before = snap(REPO);
  const again = runCli(REPO);
  assert.deepStrictEqual(snap(REPO), before, "the CLI left the repo as it was");
  assert.deepStrictEqual([again.rc, again.rows], [RUN.rc, RUN.rows], `idempotent: ${again.show}`);
});
caseEnd();

// The needles (each path and its ancestor dirs) once went to git on the command line and failed
// with spawnSync ENAMETOOLONG past Windows' 32,767-character limit (ok:false, fail-open).
caseBegin("large-input-index-and-worktree", "hooks/lib/test-gates/language-match/coverage.js");
test("well over 32,767 characters of needles: both sources answer ok, several blobs read in one batch", () => {
  const { coverage } = require(path.join(CHECKOUT, "hooks", "lib", "test-gates", "language-match", "coverage"));
  const dir = path.join(ROOT, `repo-${++seq}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["core.autocrlf", "false"]]) git(dir, "config", k, v);
  const pad = (i) => String(i).padStart(4, "0");
  const big = Array.from({ length: 1200 }, (_, i) => `lib/big-module-tree/sub-directory-${pad(i)}/file-${pad(i)}.js`);
  const other = Array.from({ length: 300 }, (_, i) => `lib/other-${pad(i)}/g.js`);
  const paths = [...big, ...other];
  const needles = [...new Set(paths.flatMap((p) => p.split("/").map((_, i, a) => a.slice(0, a.length - i).join("/"))))];
  const chars = needles.join(" ").length;
  assert.ok(chars > 3 * 32767, `the needles alone are ${chars} characters`);
  put(dir, {
    "tests/lib/harness.sh": "\n", "tests/lib/harness.js": "\n",
    "tests/bin/big.sh": sh("lib/big-module-tree"), "tests/bin/one.js": js(big[1]), "tests/bin/other.sh": sh(other[7]),
  });
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  put(dir, { "tests/bin/two.js": js(big[2]) });
  const status = (r) => new Map(r.rows.map((x) => [x.path, `${x.status} ${x.tests.join(",")}`]));
  const common = {
    [big[0]]: "uncovered-language tests/bin/big.sh",
    [big[1]]: "ok tests/bin/big.sh,tests/bin/one.js",
    [other[7]]: "uncovered-language tests/bin/other.sh",
    [other[8]]: "no-tests ",
  };
  for (const [source, two] of [["index", "uncovered-language tests/bin/big.sh"], ["worktree", "ok tests/bin/big.sh,tests/bin/two.js"]]) {
    const r = coverage(paths, { root: dir, source });
    assert.strictEqual(`${source} ok=${r.ok} error=${r.error || "-"}`, `${source} ok=true error=-`);
    assert.strictEqual(r.rows.length, paths.length, `${source}: one row per code path`);
    const m = status(r);
    for (const [p, w] of Object.entries({ ...common, [big[2]]: two })) assert.strictEqual(`${source} ${p} ${m.get(p)}`, `${source} ${p} ${w}`);
    assert.strictEqual(r.rows.filter((x) => x.status === "no-tests").length, other.length - 1, `${source}: only other[7] is covered among lib/other-*`);
  }
});
caseEnd();

caseBegin("bad-arguments-exit-nonzero", "bin/test-language-coverage");
test("no mode and an unknown flag are usage errors with no rows", () => {
  for (const args of [[], ["--bogus"], ["--branch", "extra"]]) {
    const c = runCli(REPO, args);
    assert.ok(fs.existsSync(CLI), `bin/test-language-coverage exists (args ${args.join(" ")})`);
    assert.ok(c.rc !== 0 && c.rc !== null, `args [${args.join(" ")}] exit nonzero: ${c.show}`);
    assert.strictEqual(c.stdout, "", c.show);
  }
});
caseEnd();

// Exit 3 has two stderr messages; both cases must reach the repository / merge-base one, not
// the coverage() error one.
const NO_BASE = "test-language-coverage: no repository or merge base with a default branch";

caseBegin("not-a-repository-exits-3", "bin/test-language-coverage");
test("--branch outside any git repository exits 3 with no rows", () => {
  const dir = path.join(ROOT, `plain-${++seq}`, "cwd");
  fs.mkdirSync(dir, { recursive: true });
  // The ceiling keeps git from finding a repository above the fixture dir.
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) };
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8", env });
  assert.notStrictEqual(top.status, 0, `fixture precondition: ${dir} is in no repository (${top.stdout})`);
  const c = runCli(dir, ["--branch"], env);
  assert.deepStrictEqual([c.rc, c.stdout], [3, ""], c.show);
  assert.ok(c.stderr.includes(NO_BASE), c.show);
});
caseEnd();

caseBegin("no-merge-base-exits-3", "bin/test-language-coverage");
test("--branch on an orphan branch (no merge base with main) exits 3 with no rows", () => {
  const repo = mkRepo();
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feat changes");
  // Control: the same repo with a merge base lists rows, so the exit 3 below is the merge base.
  const ok = runCli(repo);
  assert.ok(ok.rc === 0 && ok.rows.length > 0, `control: ${ok.show}`);
  git(repo, "checkout", "-q", "--orphan", "lone");
  git(repo, "commit", "-q", "-m", "orphan root");
  const mb = spawnSync("git", ["-C", repo, "merge-base", "main", "HEAD"], { encoding: "utf8" });
  assert.notStrictEqual(mb.status, 0, `fixture precondition: no merge base (${mb.stdout})`);
  const c = runCli(repo);
  assert.deepStrictEqual([c.rc, c.stdout], [3, ""], c.show);
  assert.ok(c.stderr.includes(NO_BASE), c.show);
});
caseEnd();
