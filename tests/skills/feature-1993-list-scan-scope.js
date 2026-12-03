"use strict";
// Tests: skills/review-tests/scripts/list-scan-scope.js
// Tags: TL2, review-tests, scan-scope, cli, merge-base, scope:issue-specific
// #1993 S4 — the scan-scope CLI prints every changed path (any kind, not only tests) of the
// working tree, one per line with no heading, and exits 3 with no output when no merge base
// resolves. Wrapper integration (staged/unstaged/untracked, merge, exit 10):
// tests/hooks/feature-3123-review-tests-rc3/scan-scope-uncommitted.sh.
// TL3 gap: a worktree whose protected branch exists only as origin/<b> on a real remote.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "skills", "review-tests", "scripts", "list-scan-scope.js");
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1993-lss-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `fixture: git ${args.join(" ")} failed: ${r.stderr}`);
}
function write(repo, rel, body) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), body);
}
// repo(base) — one commit on branch <base>, then a feature branch with no commits of its own.
let seq = 0;
function repo(base) {
  seq += 1;
  const dir = path.join(TMP, `r${seq}`);
  fs.mkdirSync(dir);
  gitInit(dir);
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "checkout", "-q", "-b", base);
  write(dir, "README.md", "readme\n");
  git(dir, "add", "README.md");
  git(dir, "commit", "-q", "-m", "initial");
  git(dir, "checkout", "-q", "-b", "feature/x");
  return dir;
}
// The CLI takes the worktree as its argument and is also run from inside it.
function run(dir) {
  assert.ok(fs.existsSync(CLI), `list-scan-scope.js is not implemented yet (${CLI})`);
  const res = spawnSync(process.execPath, [CLI, dir], {
    cwd: dir, encoding: "utf8", timeout: 30000, env: { ...process.env, DEFAULT_BRANCHES: "main" },
  });
  return { res, lines: String(res.stdout || "").split(/\r?\n/).filter(Boolean) };
}

caseBegin("prints-every-changed-path", "skills/review-tests/scripts/list-scan-scope.js");
test("committed, staged and untracked paths of any kind, one per line, no heading", () => {
  const dir = repo("main");
  write(dir, "src/app.js", "app\n");
  git(dir, "add", "src/app.js");
  git(dir, "commit", "-q", "-m", "app");
  write(dir, "docs/note.md", "note\n");
  git(dir, "add", "docs/note.md");
  write(dir, "hooks/new.js", "new\n");
  const { res, lines } = run(dir);
  assert.strictEqual(res.status, 0, `rc ${res.status}: ${res.stderr}`);
  assert.deepStrictEqual(lines.slice().sort(), ["docs/note.md", "hooks/new.js", "src/app.js"]);
});
test("a clean working tree prints nothing and exits 0", () => {
  const { res, lines } = run(repo("main"));
  assert.strictEqual(res.status, 0, `rc ${res.status}: ${res.stderr}`);
  assert.deepStrictEqual(lines, []);
});
caseEnd();

caseBegin("no-merge-base-exits-3", "skills/review-tests/scripts/list-scan-scope.js");
test("no protected branch to resolve a merge base against -> exit 3, no output", () => {
  const dir = repo("trunk");
  write(dir, "tests/a.sh", "echo a\n");
  const { res, lines } = run(dir);
  assert.strictEqual(res.status, 3, `rc ${res.status}, want 3: ${res.stderr}`);
  assert.deepStrictEqual(lines, []);
});
caseEnd();
