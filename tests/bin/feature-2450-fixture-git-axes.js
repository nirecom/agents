#!/usr/bin/env node
"use strict";
// Tests: bin/check-plans-dir-isolation/main.js, bin/check-plans-dir-isolation/fixture-git.js, bin/check-plans-dir-isolation/fixture-git-verbs.js, bin/check-plans-dir-isolation/fixture-fragment.js, bin/check-plans-dir-isolation/classify.js
// Tags: TL2, bin, plans-dir-isolation, fixture-git-guard, classifier-guard, table-driven, scope:issue-specific
// #2450: the fixture git axes of check-plans-dir-isolation, judged through the real CLI in --root
// and file-argument mode (no baseline there). Each row is one fixture line; `$R` is unchecked.
// The N- exit code case runs tree mode from a module copy, the only way to get a baseline line.
// TL3 gap (what this test does NOT catch):
// - the pre-commit hook running these axes on a real commit of this repo.
// Closest-to-action mitigation: the pre-commit hook runs the same main.js on every commit.
const { caseBegin, caseEnd, gitInit, isolate } = require("../lib/harness");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const MAIN = path.join(ROOT, "bin", "check-plans-dir-isolation", "main.js");
const restoreEnv = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2450-axes-"));
after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  restoreEnv();
});

const UNG = "G-unguarded-git-C";
const NOV = "G-no-verify-without-C";
const C = (args) => `git -C "$R" ${args}`;
const viol = (name, code) => ({ name, code, want: [UNG] });
const ok = (name, code) => ({ name, code, want: [] });

const READS = ["status", "log", "show", "diff", "rev-parse HEAD", "rev-list HEAD", "ls-files", "ls-tree HEAD", "ls-remote o", "cat-file -t HEAD", "describe", "grep x", "blame f", "shortlog", "for-each-ref", "show-ref", "merge-base a b", "name-rev HEAD", "check-ignore f", "check-attr a f", "check-ref-format refs/heads/m", "var GIT_EDITOR", "version", "help", "count-objects", "fsck", "cherry", "whatchanged", "verify-commit HEAD", "verify-tag v1", "diff-tree HEAD", "diff-files", "diff-index HEAD", "range-diff a b c", "archive HEAD"];

const ROWS = [
  viol("always add -A", C("add -A")), viol("always commit -m", C("commit -m x")), viol("always init", C("init")),
  ok("guarded quoted", 'git -C "${R:?}" add .'), ok("guarded unquoted", "git -C ${R:?} add ."),
  ok("guarded prefix path", 'git -C "${TMPDIR_BASE:?}/x" add .'), ok("literal path", "git -C /tmp/x add ."),
  ...["--unset user.name", "--unset-all k", "--add k v", "--replace-all k v", "--rename-section a b", "--remove-section a", "set k v", "unset k", "user.name t", "-e", "--edit"].map((a) => viol(`config ${a}`, C(`config ${a}`))),
  ...["--get k", "--get-all k", "--get-regexp k", "--get-urlmatch k u", "-l", "--list", "get k", "list", "user.name"].map((a) => ok(`config ${a}`, C(`config ${a}`))),
  ...["-D x", "-m a b", "x", "--set-upstream-to=o/m", "-qD x", "-d x", "--unset-upstream"].map((a) => viol(`branch ${a}`, C(`branch ${a}`))),
  ok("branch bare", C("branch")), ...["-a", "--list 'f*'", "--show-current"].map((a) => ok(`branch ${a}`, C(`branch ${a}`))),
  ...["-d v1", "v1", "-a v1 -m m", "-f v1"].map((a) => viol(`tag ${a}`, C(`tag ${a}`))),
  ok("tag bare", C("tag")), ...["-l", "--list 'v*'", "-v v1"].map((a) => ok(`tag ${a}`, C(`tag ${a}`))),
  ...["add o u", "set-url o u", "remove o", "prune o"].map((a) => viol(`remote ${a}`, C(`remote ${a}`))),
  ok("remote bare", C("remote")), ...["-v", "get-url o", "show o"].map((a) => ok(`remote ${a}`, C(`remote ${a}`))),
  viol("stash bare", C("stash")), ...["push", "pop", "drop"].map((a) => viol(`stash ${a}`, C(`stash ${a}`))),
  ...["list", "show"].map((a) => ok(`stash ${a}`, C(`stash ${a}`))),
  ...["add p", "remove p", "move a b", "prune", "lock p", "repair"].map((a) => viol(`worktree ${a}`, C(`worktree ${a}`))),
  ok("worktree list", C("worktree list")),
  viol("symbolic-ref set", C("symbolic-ref HEAD refs/heads/m")), viol("symbolic-ref -d", C("symbolic-ref -d HEAD")),
  ok("symbolic-ref read", C("symbolic-ref HEAD")),
  ...["notes add", "reflog expire", "submodule update", "apply x.patch", "hash-object -w f", "sparse-checkout set a", "apply --check --index x.patch"].map((a) => viol(`other ${a}`, C(a))),
  ...["notes list", "reflog", "reflog show", "submodule status", "apply --check x.patch", "apply --stat x.patch", "hash-object f", "sparse-checkout list"].map((a) => ok(`other ${a}`, C(a))),
  viol("variable subcommand", C('"$sub" x')), viol("unknown subcommand", C("frobnicate")),
  viol("unknown global option after -C", C("--frobnicate status")),
  ...READS.map((a) => ok(`read ${a}`, C(a))),
  viol("global -c then -C", 'git -c a=b -C "$R" add .'), viol("global --no-pager then -C", 'git --no-pager -C "$R" commit'),
  viol("second -C unguarded", 'git -C "${A:?}" -C "$R" add .'), viol("global --git-dir then -C", 'git --git-dir="$G" -C "$R" add .'),
  ok("global -c then guarded -C", 'git -c a=b -C "${R:?}" add .'),
  { name: "commit --no-verify without -C", code: "git commit --no-verify -m x", want: [NOV] },
  { name: "commit -qnm bundle", code: "git commit -qnm x", want: [NOV] },
  { name: "merge --no-verify", code: "git merge --no-verify x", want: [NOV] },
  { name: "am --no-verify", code: "git am --no-verify p", want: [NOV] },
  { name: "rebase --no-verify", code: "git rebase --no-verify m", want: [NOV] },
  ok("merge -n is --no-stat", "git merge -n x"), ok("-n after -- is a pathspec", "git commit -m x -- -n"),
  ok("-mn is a message value", "git commit -mn"), ok("guarded -C with --no-verify", 'git -C "${R:?}" commit --no-verify -m x'),
  viol("unguarded -C with --no-verify counts once", C("commit --no-verify")),
];

// run(args, main) → { rc, out, byLine: Map<"file:line", axis[]>, lines }.
function run(args, main = MAIN) {
  const r = spawnSync(process.execPath, [main, ...args], { encoding: "utf8", timeout: 120000, env: process.env });
  if (r.error) throw r.error;
  const lines = (r.stdout || "").split("\n").filter(Boolean);
  const byLine = new Map();
  for (const l of lines) {
    const m = /^(G-[A-Za-z-]+): (.+?):(\d+): /.exec(l);
    if (!m) continue;
    const key = `${path.basename(m[2])}:${m[3]}`;
    byLine.set(key, [...(byLine.get(key) || []), m[1]]);
  }
  return { rc: r.status, out: `${r.stdout}\n${r.stderr}`, byLine, lines };
}

function writeFile(dir, rel, lines) {
  const abs = path.join(dir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, lines.join("\n") + "\n");
  return abs;
}

const ROWS_DIR = path.join(TMP, "rows");
writeFile(ROWS_DIR, "rows.sh", ["#!/usr/bin/env bash", ...ROWS.map((r) => r.code)]);
writeFile(ROWS_DIR, "strings.sh", ["#!/usr/bin/env bash", 'echo "git -C $A commit"', "cat <<'EOF'", 'git -C "$R" add -A', "EOF", '# git -C "$R" commit -m x', "x='git -C \"$R\" add .'"]);
let rowsRun = null;
const rowsResult = () => (rowsRun ??= run(["--root", ROWS_DIR]));

caseBegin("call-line-axes-per-row", "bin/check-plans-dir-isolation/fixture-git-verbs.js");
test("every row of the read/write table gets its axis verdict", () => {
  const res = rowsResult();
  ROWS.forEach(({ name, want }, i) => {
    const got = (res.byLine.get(`rows.sh:${i + 2}`) || []).slice().sort();
    assert.deepEqual(got, [...want].sort(), `${name} (rows.sh:${i + 2}: ${ROWS[i].code})\n${res.out}`);
  });
});
caseEnd();

caseBegin("literal-heredoc-comment-not-judged", "bin/check-plans-dir-isolation/fixture-git.js");
test("git inside a quote, a heredoc or a comment is never a call", () => {
  const res = rowsResult();
  const hits = res.lines.filter((l) => l.startsWith("G-") && l.includes("strings.sh"));
  assert.deepEqual(hits, [], res.out);
});
caseEnd();

caseBegin("root-mode-rc-follows-new-axes", "bin/check-plans-dir-isolation/main.js");
test("--root exits 1 on an unguarded write and 0 when the same call is guarded", () => {
  const bad = path.join(TMP, "rc-bad");
  writeFile(bad, "a.sh", ["#!/usr/bin/env bash", C("add -A")]);
  const good = path.join(TMP, "rc-good");
  writeFile(good, "a.sh", ["#!/usr/bin/env bash", 'git -C "${R:?}" add -A']);
  const b = run(["--root", bad]);
  assert.equal(b.rc, 1, b.out);
  assert.deepEqual(b.byLine.get("a.sh:2"), [UNG], b.out);
  const g = run(["--root", good]);
  assert.equal(g.rc, 0, g.out);
});
caseEnd();

caseBegin("file-argument-mode-judges-new-axes", "bin/check-plans-dir-isolation/main.js");
test("a file argument gets the same plain verdict without a baseline", () => {
  const f = writeFile(path.join(TMP, "file-mode"), "one.sh", ["#!/usr/bin/env bash", C("commit -m x"), "git commit --no-verify -m y"]);
  const res = run([f]);
  assert.equal(res.rc, 1, res.out);
  assert.deepEqual(res.byLine.get("one.sh:2"), [UNG], res.out);
  assert.deepEqual(res.byLine.get("one.sh:3"), [NOV], res.out);
});
caseEnd();

caseBegin("informational-lines-keep-rc-0", "bin/check-plans-dir-isolation/classify.js");
test("N-candidate and N-baseline-stale lines leave rc 0; a violation beside them makes rc 1", () => {
  const repo = path.join(TMP, "info");
  fs.mkdirSync(repo);
  gitInit(repo);
  for (const rel of ["bin/check-plans-dir-isolation", "hooks/lib/append-only-record-path.js"]) {
    fs.cpSync(path.join(ROOT, rel), path.join(repo, rel), { recursive: true });
  }
  const main = path.join(repo, "bin", "check-plans-dir-isolation", "main.js");
  const hook = 'node "$SCRIPT_CHECKOUT_ROOT/hooks/block-history-direct.js" </dev/null';
  writeFile(repo, "tests/bin/half.sh", ['export WORKFLOW_STATE_DIR="$T"', hook]);
  writeFile(repo, "tests/fixture-git-baseline.tsv", [`tests/bin/half.sh\t${UNG}\t1`]);
  const info = run([], main);
  for (const prefix of ["N-candidate: ", "N-baseline-stale: "]) {
    assert.ok(info.lines.some((l) => l.startsWith(prefix)), `${prefix}\n${info.out}`);
  }
  assert.equal(info.rc, 0, info.out);
  writeFile(repo, "tests/bin/unpinned.sh", [hook]);
  const bad = run([], main);
  assert.equal(bad.rc, 1, bad.out);
  assert.ok(bad.lines.some((l) => l.startsWith("STATE-UNPINNED: ")), bad.out);
});
caseEnd();

const FRAG_LINE = (g) => `[ "\${TEST_FIXTURE_GROUP:-}" = "${g}" ] || { echo "run through the ${g} entry" >&2; exit 1; }`;
const HELPER_LINE = (f) => `if [ "\${BASH_SOURCE[0]}" = "$0" ]; then echo "${f}: source only" >&2; exit 1; fi`;
const FRAG_DIR = path.join(TMP, "frag");
const SH = "#!/usr/bin/env bash";
writeFile(FRAG_DIR, "tests/bin/grp-a/_lib.sh", [SH, "# helper", HELPER_LINE("_lib.sh"), 'git -C "${R:?}" add -A']);
writeFile(FRAG_DIR, "tests/bin/grp-a/good.sh", [SH, "# a fragment", FRAG_LINE("grp-a"), "echo ok"]);
writeFile(FRAG_DIR, "tests/bin/grp-a/bad.sh", [SH, "echo no mark"]);
writeFile(FRAG_DIR, "tests/bin/grp-a/wrong.sh", [SH, FRAG_LINE("grp-b"), "echo other group"]);
writeFile(FRAG_DIR, "tests/bin/grp-a/late.sh", [SH, "echo first", FRAG_LINE("grp-a")]);
writeFile(FRAG_DIR, "tests/bin/grp-a/fixtures/skipped.sh", [SH, "echo fixture"]);
writeFile(FRAG_DIR, "tests/bin/grp-b/reads.sh", [SH, C("status"), "echo read only"]);
writeFile(FRAG_DIR, "tests/bin/grp-b/plain.sh", [SH, "echo no mark"]);
writeFile(FRAG_DIR, "tests/bin/top.sh", [SH, 'git -C "${R:?}" add -A']);
let fragRun = null;
const fragResult = () => (fragRun ??= run(["--root", FRAG_DIR]));
const FRAGMENT_CASES = [
  { name: "unmarked fragment in a writing group", file: "tests/bin/grp-a/bad.sh", want: true },
  { name: "mark naming another group", file: "tests/bin/grp-a/wrong.sh", want: true },
  { name: "mark below the first code line", file: "tests/bin/grp-a/late.sh", want: true },
  { name: "canonical fragment", file: "tests/bin/grp-a/good.sh", want: false },
  { name: "canonical helper", file: "tests/bin/grp-a/_lib.sh", want: false },
  { name: "fixtures dir is skipped", file: "tests/bin/grp-a/fixtures/skipped.sh", want: false },
  { name: "group without a git write", file: "tests/bin/grp-b/plain.sh", want: false },
  { name: "read-only group file", file: "tests/bin/grp-b/reads.sh", want: false },
  { name: "file directly under the category", file: "tests/bin/top.sh", want: false },
];

caseBegin("fragment-entry-check-verdicts", "bin/check-plans-dir-isolation/fixture-fragment.js");
test("G-fragment-no-entry-check flags exactly the unmarked files of writing groups", () => {
  const res = fragResult();
  const flagged = res.lines.filter((l) => l.startsWith("G-fragment-no-entry-check: "));
  for (const { name, file, want } of FRAGMENT_CASES) {
    const got = flagged.some((l) => l.replace(/\\/g, "/").endsWith(file));
    assert.equal(got, want, `${name} (${file})\n${res.out}`);
  }
  assert.equal(res.rc, 1, res.out);
});
caseEnd();
