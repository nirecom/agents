"use strict";
// Tests: hooks/lib/early-precommit/run.js, hooks/lib/early-precommit/temp-index.js
// Tags: feature-3085, pre-commit, pre-commit-node, early-run, worktree, index, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - the gate checkers are stubs, so a checker that reads GIT_* in its own way is not compared here.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
//
// A pair is one worktree with one content: the early run first, then a real commit of the same
// files. Compared are check names, paths and line numbers; no language rule is written here.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, positions, cjk, PREFIX } = require("./feature-3085-full-report/world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-parity-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const MARK = "pre-commit-section: ";
const bad = (n) => `const a = 1;\n${cjk(n)}\n`;
const testFile = (ext, source) => (ext === "sh"
  ? `#!/bin/bash\n# Tests: ${source}\n# Tags: TL2, scope:issue-specific\n. "$(dirname "$0")/../lib/harness.sh"\necho 1\n`
  : `"use strict";\n// Tests: ${source}\n// Tags: TL2, scope:issue-specific\nconst { test } = require("node:test");\nconst { caseBegin, caseEnd } = require("../lib/harness");\ncaseBegin("a", "${source}");\ntest("a", () => {});\ncaseEnd();\n`);

const baseName = (n) => n.split("/")[0];
const filesOf = (dir) => W.git(dir, ["ls-files", "--cached", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
// places(text, files) — the fixture files a text names, plus every path:line it names.
const places = (text, files) => [...new Set([...files.filter((f) => text.includes(f)), ...positions(text)])].sort();

// commitSide(dir, opts) — stages everything and commits: the check that blocked and what it named.
function commitSide(dir, opts) {
  W.git(dir, ["add", "-A"]);
  const files = filesOf(dir);
  const r = W.commit(dir, opts);
  const from = r.lines.findLastIndex((l) => l.startsWith(MARK));
  return { ...r, blockedBy: r.status === 0 ? null : baseName(r.markers.at(-1)), places: places(r.lines.slice(from + 1).join("\n"), files), files };
}

// pair(dir, opts, { several }) — one violation: same verdict, name and places. Several: the commit's is among the early ones.
function pair(dir, opts = {}, { several = false } = {}) {
  const early = W.early(dir, opts);
  const real = commitSide(dir, opts);
  assert.strictEqual(early.status, real.status === 0 ? "pass" : "violations", `commit rc=${real.status}: ${real.text.slice(-400)}`);
  assert.deepStrictEqual(early.unconfirmed, []);
  if (real.blockedBy === null) {
    assert.deepStrictEqual(early.violations, []);
    return { early, real };
  }
  const same = early.violations.filter((v) => baseName(v.name) === real.blockedBy);
  assert.ok(same.length > 0, `${real.blockedBy} is missing from ${early.violations.map((v) => v.name)}`);
  const named = places(same.flatMap((v) => v.messages).join("\n"), real.files);
  for (const p of real.places) assert.ok(named.includes(p), `${real.blockedBy} at ${p} is missing`);
  if (!several) {
    assert.deepStrictEqual([...new Set(early.violations.map((v) => baseName(v.name)))], [real.blockedBy]);
    assert.deepStrictEqual(named, real.places);
  }
  return { early, real };
}

const snapshotOf = (dir) => {
  const index = W.git(dir, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  return { stage: W.git(dir, ["ls-files", "--stage"]), bytes: fs.readFileSync(index).toString("hex"), status: W.git(dir, ["--no-optional-locks", "status", "--porcelain=v1", "-uall"]) };
};

caseBegin("unstaged-and-untracked-files-match-the-commit", "hooks/lib/early-precommit/run.js");
test("unstaged and untracked files give the same result as the commit", () => {
  const dir = W.tree("untracked");
  W.write(dir, "a.txt", "changed\n");
  W.write(dir, "src/new.js", "const a = 1;\n");
  pair(dir);
  W.write(dir, "src/new.js", bad(1));
  const { real } = pair(dir);
  assert.strictEqual(real.status, 1, "the pair must compare a violation");
});
caseEnd();

caseBegin("a-test-without-its-source-matches-the-commit", "hooks/lib/early-precommit/run.js");
test("a test without its source, and the same test with it, each match their own commit", () => {
  for (const ext of ["sh", "js"]) {
    const dir = W.tree(`test-first-${ext}`);
    const rel = `tests/hooks/feature-1-x.${ext}`;
    W.write(dir, rel, testFile(ext, "src/nope.js"));
    if (ext === "sh") W.git(dir, ["update-index", "--add", "--chmod=+x", rel]);
    pair(dir);
    W.write(dir, "src/nope.js", "module.exports = 1;\n");
    pair(dir);
  }
});
caseEnd();

caseBegin("several-violations-include-the-one-the-commit-stops-at", "hooks/lib/early-precommit/run.js");
test("with several violations the early list includes the one the commit stops at", () => {
  const dir = W.tree("several");
  W.write(dir, "src/new.js", bad(1));
  W.write(dir, "scripts/nobit.sh", "#!/bin/bash\n");
  const gates = { "check-root-names": { rc: 1, lines: ["src/new.js:1: name"] } };
  const { early } = pair(dir, { gates }, { several: true });
  const names = early.violations.map((v) => baseName(v.name));
  for (const n of ["code-lang", "sh-exec-bit", "agents-repo-gate-check-root-names"]) assert.ok(names.includes(n), `${n} not in ${names}`);
});
caseEnd();

caseBegin("git-variables-match-the-commit-in-both-kinds-of-checkout", "hooks/lib/early-precommit/temp-index.js");
test("the child gets GIT_DIR and GIT_INDEX_FILE exactly where a real commit gives them", () => {
  const gates = { "prompt-extraction": { rc: 1, lines: ["a.txt:1: stop"] } };
  for (const dir of [W.H, W.tree("linked")]) {
    W.write(dir, "extra.txt", "x\n");
    try {
      const { early, real } = pair(dir, { gates });
      const has = (r) => r.calls.filter((c) => c.name === "prompt-extraction").map((c) => [c.dir !== null, c.index !== null]);
      assert.deepStrictEqual(has(early), has(real));
      const [got] = early.calls;
      assert.strictEqual(got.dir !== null, dir !== W.H, "GIT_DIR is set in a linked worktree only");
      assert.ok(path.isAbsolute(got.index), got.index);
      const own = W.git(dir, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
      assert.notStrictEqual(path.resolve(got.index).toLowerCase(), path.resolve(own).toLowerCase(), "the real index was handed out");
      if (got.dir) assert.strictEqual(path.resolve(got.dir).toLowerCase(), path.dirname(path.resolve(own)).toLowerCase());
    } finally {
      W.git(dir, ["rm", "-q", "--cached", "--ignore-unmatch", "extra.txt"]);
      fs.rmSync(path.join(dir, "extra.txt"), { force: true });
    }
  }
});
caseEnd();

caseBegin("a-branch-with-commits-of-its-own-matches", "hooks/lib/early-precommit/temp-index.js");
test("in a linked worktree whose branch has commits, only the uncommitted difference is judged", () => {
  const dir = W.tree("ahead");
  W.write(dir, "src/old.js", bad(1));
  W.git(dir, ["add", "-A"]);
  W.git(dir, ["commit", "-q", "-m", "own commit"]);
  W.write(dir, "src/new.js", bad(2));
  const { early } = pair(dir);
  assert.ok(!JSON.stringify(early.violations).includes("src/old.js"));
});
caseEnd();

caseBegin("inherited-git-variables-of-another-repo-are-ignored", "hooks/lib/early-precommit/temp-index.js");
test("a subdirectory cwd and another repo's GIT_DIR and GIT_INDEX_FILE change nothing", () => {
  const other = W.tree("other");
  const otherDir = W.git(other, ["rev-parse", "--absolute-git-dir"]);
  const before = snapshotOf(other);
  const dir = W.tree("hostile");
  W.write(dir, "scripts/bit.sh", "#!/bin/bash\n");
  W.git(dir, ["update-index", "--add", "--chmod=+x", "scripts/bit.sh"]);
  W.write(dir, "src/new.js", bad(1));
  const env = { GIT_DIR: otherDir, GIT_INDEX_FILE: path.join(otherDir, "index") };
  const early = W.early(dir, { cwd: path.join(dir, "src"), env });
  const real = commitSide(dir);
  assert.strictEqual(early.status, "violations");
  assert.deepStrictEqual(early.violations.map((v) => baseName(v.name)), [real.blockedBy], "the bit staged in the worktree's own index was lost");
  assert.deepStrictEqual(places(early.violations[0].messages.join("\n"), real.files), real.places);
  assert.deepStrictEqual(snapshotOf(other), before);
});
caseEnd();

caseBegin("the-staged-execute-bit-is-seen", "hooks/lib/early-precommit/temp-index.js");
test("a script staged with its execute bit passes and one without it is listed", () => {
  const dir = W.tree("bits");
  for (const f of ["scripts/bit.sh", "scripts/nobit.sh"]) W.write(dir, f, "#!/bin/bash\n");
  W.git(dir, ["update-index", "--add", "--chmod=+x", "scripts/bit.sh"]);
  const { early, real } = pair(dir);
  assert.strictEqual(real.status, 1, "the pair must compare a violation");
  assert.ok(!JSON.stringify(early.violations).includes("scripts/bit.sh"));
});
caseEnd();

caseBegin("the-real-index-and-status-stay-as-they-were", "hooks/lib/early-precommit/temp-index.js");
test("the real index, git status and the temp area are as before, after a normal end and a timeout", () => {
  const dir = W.tree("intact");
  W.write(dir, "staged.txt", "s\n");
  W.git(dir, ["add", "staged.txt"]);
  W.write(dir, "src/new.js", bad(1));
  const before = snapshotOf(dir);
  const normal = W.early(dir);
  assert.strictEqual(normal.status, "violations");
  assert.deepStrictEqual(W.leftovers(normal.env), []);
  const cut = W.early(dir, { gates: { "check-plans-artifacts": { hang: true } }, timeoutMs: 8000 });
  assert.ok(cut.calls.some((c) => c.name === "check-plans-artifacts"), "the run was cut before the hang");
  assert.deepStrictEqual(W.leftovers(cut.env), []);
  assert.deepStrictEqual(snapshotOf(dir), before);
});
caseEnd();

caseBegin("a-timeout-is-unconfirmed-and-keeps-what-was-found", "hooks/lib/early-precommit/run.js");
test("a timeout is never a pass: unconfirmed alone, or next to the violations found so far", () => {
  const opts = { gates: { "check-plans-artifacts": { hang: true } }, timeoutMs: 8000 };
  const dir = W.tree("cut");
  W.write(dir, "src/new.js", "const a = 1;\n");
  const alone = W.early(dir, opts);
  assert.strictEqual(alone.status, "unconfirmed");
  assert.deepStrictEqual(alone.violations, []);
  assert.ok(alone.unconfirmed.length > 0);
  W.write(dir, "src/new.js", bad(1));
  const both = W.early(dir, opts);
  assert.strictEqual(both.status, "violations");
  assert.ok(both.violations.some((v) => v.name === "code-lang"));
  assert.ok(both.unconfirmed.length > 0);
});
caseEnd();

// noAnswer(name, body) — the early run over a violation, with H's main.js replaced by a stub running body.
function noAnswer(name, body) {
  const main = path.join(W.H, "hooks", "pre-commit.d", "main.js");
  const own = fs.readFileSync(main);
  const dir = W.tree(name);
  W.write(dir, "src/new.js", bad(1));
  fs.writeFileSync(main, `const fs = require("fs");\nfs.appendFileSync(process.env.F3085_CALLS, '{"name":"stub-main"}\\n');\n${body}\n`);
  try {
    const r = W.early(dir);
    assert.deepStrictEqual([r.calls, r.status, r.violations, W.leftovers(r.env)], [[{ name: "stub-main" }], "unconfirmed", [], []]);
    assert.ok(r.unconfirmed.length > 0);
  } finally { fs.writeFileSync(main, own); }
}
caseBegin("a-run-without-a-result-file-is-unconfirmed", "hooks/lib/early-precommit/run.js");
test("a run that exits 0 without a result file is unconfirmed", () => noAnswer("no-result", "process.exit(0);"));
caseEnd();

caseBegin("a-broken-result-file-is-unconfirmed", "hooks/lib/early-precommit/run.js");
test("a run that leaves broken JSON is unconfirmed", () => noAnswer("broken-result", "fs.writeFileSync(process.argv[process.argv.indexOf(\"--full-report\") + 1], '{\"schema_version\": 1, \"checks\": [');"));
caseEnd();

caseBegin("a-place-that-is-no-repo-is-unconfirmed", "hooks/lib/early-precommit/run.js");
test("a directory that is no git repo is unconfirmed", () => {
  const r = W.early(W.tmp("plain"), { env: { GIT_CEILING_DIRECTORIES: TMP } });
  assert.strictEqual(r.status, "unconfirmed");
  assert.ok(r.unconfirmed.length > 0);
  assert.deepStrictEqual(W.leftovers(r.env), []);
});
caseEnd();

caseBegin("a-repo-without-an-index-starts-from-an-empty-one", "hooks/lib/early-precommit/temp-index.js");
test("a repo that has no index yet is judged from an empty one", () => {
  const dir = W.tmp("fresh");
  gitInit(dir);
  W.write(dir, "src/new.js", bad(1));
  const r = W.early(dir);
  assert.strictEqual(r.status, "violations");
  assert.ok(r.violations.some((v) => v.name === "code-lang"));
  assert.ok(!fs.existsSync(path.join(dir, ".git", "index")), "the real index was created");
});
caseEnd();

caseBegin("a-nested-worktree-adds-no-violation", "hooks/lib/early-precommit/run.js");
test("a worktree nested in the checkout adds no violation", () => {
  const nested = path.join(W.H, ".claude", "worktrees", "n", "agents");
  W.git(W.H, ["worktree", "add", "-q", "-b", "feature/nested", nested]);
  W.write(W.H, "extra.txt", "x\n"); // a commit of gitlinks alone is blocked today
  try {
    const before = snapshotOf(W.H);
    const r = W.early(W.H);
    assert.strictEqual(r.status, "pass", JSON.stringify(r.violations));
    assert.deepStrictEqual(snapshotOf(W.H), before);
  } finally {
    fs.rmSync(path.join(W.H, "extra.txt"), { force: true });
    W.git(W.H, ["worktree", "remove", "--force", nested]);
  }
});
caseEnd();

// A deliberate exception to parity: the commit blocks here, but there is nothing to fix in the
// files, so the plan keeps this check out of the early violations (its Out of scope).
caseBegin("a-nested-worktree-alone-is-no-violation", "hooks/lib/early-precommit/run.js");
test("a nested worktree as the only change is no violation, though the commit blocks", () => {
  const nested = path.join(W.H, ".claude", "worktrees", "alone", "agents");
  W.git(W.H, ["worktree", "add", "-q", "-b", "feature/nested-alone", nested]);
  try {
    const r = W.early(W.H);
    assert.ok(!r.violations.some((v) => v.name === "worktree-gitlink-unstage"), JSON.stringify(r.violations));
    assert.notStrictEqual(r.status, "violations");
    assert.strictEqual(commitSide(W.H).blockedBy, "worktree-gitlink-unstage", "the fixture must reach the block");
  } finally {
    W.git(W.H, ["reset", "-q"]);
    W.git(W.H, ["worktree", "remove", "--force", nested]);
  }
});
caseEnd();

caseBegin("only-old-leftovers-are-removed", "hooks/lib/early-precommit/temp-index.js");
test("the next run removes its own leftovers older than a day, and nothing else", () => {
  const dir = W.tree("leftovers");
  W.write(dir, "src/new.js", "const a = 1;\n");
  const t = W.tmp("old-temp");
  const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
  for (const n of [`${PREFIX}old`, `${PREFIX}young`, "someone-else"]) fs.mkdirSync(path.join(t, n));
  for (const n of [`${PREFIX}old`, "someone-else"]) fs.utimesSync(path.join(t, n), old, old);
  W.early(dir, { env: { TMPDIR: t, TEMP: t, TMP: t } });
  const left = fs.readdirSync(t);
  assert.ok(!left.includes(`${PREFIX}old`), String(left));
  assert.ok(left.includes(`${PREFIX}young`) && left.includes("someone-else"), String(left));
});
caseEnd();
