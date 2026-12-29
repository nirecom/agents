"use strict";
// Tests: bin/lib/test-review-input/index-record.js
// Tags: TL2, scope:issue-specific, issue-2929, review-baseline, test-review, index-blob, merge-incoming, real-git, pwsh-not-required, issue-3325
// #2929: the test-review side of the review baseline on real fixture repos — what one round sends is
// recorded at its index version, and later index changes are split into own and merge-incoming ones.
// lang-check: ignore -- the non-ASCII path is the fixture under test.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const REPO_ROOT = path.join(__dirname, "..", "..");
const LIB = path.join(REPO_ROOT, "bin", "lib");
const { indexChanges, changesSinceReviewed, clearSentRecord, writeSentRecord } = require(path.join(LIB, "test-review-input", "index-record.js"));
const store = require(path.join(LIB, "review-baseline", "store.js"));
const { sentPath } = require(path.join(LIB, "review-baseline", "records.js"));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2929-index-record-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const FORMAT = "test-review";
const NONE = { changed: [], incoming: [] };

let seq = 0;
// A fixture repo on `main` with `files` staged and, unless commit is false, committed.
function fixture(files, { commit = true } = {}) {
  seq += 1;
  const repo = path.join(TMP, `repo-${seq}`);
  gitInit(repo);
  const tryGit = (...args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000 });
  const git = (...args) => {
    const r = tryGit(...args);
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  };
  git("symbolic-ref", "HEAD", "refs/heads/main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), body);
  };
  const stage = (rel, body) => {
    write(rel, body);
    git("add", "--", rel);
  };
  for (const [rel, body] of Object.entries(files)) stage(rel, body);
  if (commit) git("commit", "-q", "-m", "base");
  return { repo, sid: `f2929-index-record-${seq}`, git, tryGit, write, stage };
}

// One reviewed round: the sent record is written, then becomes the baseline.
function review(fx, paths) {
  writeSentRecord(fx.sid, fx.repo, paths);
  store.recordBaseline({ sid: fx.sid, format: FORMAT, cwd: fx.repo, sent: store.readSent(fx.sid, FORMAT) });
}

caseBegin("write-sent-index-version", "bin/lib/test-review-input/index-record.js");
test("the sent record holds the index blob and mode, not the worktree body, and '-' for a deleted test", () => {
  const fx = fixture({ "tests/a.sh": "old\n", "tests/gone.sh": "gone\n" });
  fx.stage("tests/a.sh", "staged\n");
  fx.git("update-index", "--chmod=+x", "tests/a.sh");
  fx.git("rm", "-q", "--cached", "tests/gone.sh");
  const stagedOid = fx.git("rev-parse", ":tests/a.sh");
  fx.write("tests/a.sh", "worktree only\n");
  writeSentRecord(fx.sid, fx.repo, ["tests/a.sh", "tests/gone.sh"]);
  assert.deepStrictEqual(store.readSent(fx.sid, FORMAT), {
    entries: { "tests/a.sh": stagedOid, "tests/gone.sh": "-" },
    modes: { "tests/a.sh": "100755" },
    dropped: [],
    withheld: [],
    base_tree: fx.git("write-tree"),
    head: fx.git("rev-parse", "HEAD"),
  });
});
caseEnd();

caseBegin("write-sent-unborn-head", "bin/lib/test-review-input/index-record.js");
test("a repository without a commit yet records a null head and still tracks changes", () => {
  const fx = fixture({ "tests/a.sh": "one\n" }, { commit: false });
  review(fx, ["tests/a.sh"]);
  assert.strictEqual(store.readSent(fx.sid, FORMAT).head, null);
  assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo), NONE);
  fx.stage("tests/a.sh", "two\n");
  assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo), { changed: ["tests/a.sh"], incoming: [] });
});
caseEnd();

caseBegin("changes-since-review", "bin/lib/test-review-input/index-record.js");
test("only staged test paths that differ from the reviewed version are listed, unusual names intact", () => {
  const odd = "tests/日本 語$(x).sh";
  const fx = fixture({ "tests/edit.sh": "1\n", "tests/gone.sh": "1\n", "tests/same.sh": "1\n", "tests/moved.sh": "moved body\n", "bin/x.js": "1\n" });
  assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo), NONE, "no record yet");
  // Only edit.sh is sent: the paths left out count as unchanged through base_tree.
  review(fx, ["tests/edit.sh"]);
  assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo), NONE, "nothing changed since the review");

  fx.stage("tests/edit.sh", "2\n");
  fx.stage(odd, "new\n");
  fx.git("rm", "-q", "tests/gone.sh");
  fx.git("mv", "tests/moved.sh", "tests/renamed.sh");
  fx.stage("bin/x.js", "2\n");
  fx.stage("docs/tests/n.md", "doc\n");
  fx.write("tests/same.sh", "unstaged edit\n");
  const since = changesSinceReviewed(fx.sid, fx.repo);
  assert.deepStrictEqual(since.incoming, []);
  assert.deepStrictEqual(since.changed.sort(),
    ["tests/edit.sh", "tests/gone.sh", "tests/moved.sh", "tests/renamed.sh", odd].sort());

  review(fx, since.changed);
  assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo), NONE, "the next review absorbs the changes");
});
caseEnd();

// origin's default branch gains tests/shared.sh (changed) and tests/new-on-main.sh. The commit is made in a
// linked worktree: one made in fx.repo would count as the session's own (#3325).
function mainMoves(fx) {
  const side = `${fx.repo}-side`;
  const git = (...args) => fx.git("-C", side, ...args);
  fx.git("worktree", "add", "-q", "-b", "side", side, "main");
  for (const rel of ["tests/shared.sh", "tests/new-on-main.sh"]) fs.writeFileSync(path.join(side, rel), "from main\n");
  git("add", "--", "tests");
  git("commit", "-q", "-m", "main moves");
  fx.git("update-ref", "refs/remotes/origin/main", "side");
  fx.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
}

caseBegin("merge-incoming-split", "bin/lib/test-review-input/index-record.js");
test("a test the default branch brought in is incoming until the session edits it", () => {
  const fx = fixture({ "tests/own.sh": "1\n", "tests/shared.sh": "1\n" });
  fx.git("checkout", "-q", "-b", "feature");
  review(fx, ["tests/own.sh"]);
  mainMoves(fx);
  fx.git("merge", "-q", "--no-ff", "--no-commit", "origin/main");
  fx.stage("tests/own.sh", "2\n");
  const split = () => {
    const r = changesSinceReviewed(fx.sid, fx.repo);
    return { changed: r.changed.sort(), incoming: r.incoming.sort() };
  };
  const expected = { changed: ["tests/own.sh"], incoming: ["tests/new-on-main.sh", "tests/shared.sh"] };
  assert.deepStrictEqual(split(), expected, "merge in progress");
  fx.git("commit", "-q", "-m", "merge main");
  assert.deepStrictEqual(split(), expected, "merge committed");

  fx.stage("tests/shared.sh", "edited by the session\n");
  assert.deepStrictEqual(split(), { changed: ["tests/own.sh", "tests/shared.sh"], incoming: ["tests/new-on-main.sh"] });
});
caseEnd();

caseBegin("incoming-after-rebase-or-fast-forward", "bin/lib/test-review-input/index-record.js");
test("#3325: after a rebase or a fast-forward onto main its tests are incoming, the session's edit is changed", () => {
  const incoming = ["tests/new-on-main.sh", "tests/shared.sh"];
  for (const [label, move] of [["rebase", ["rebase", "-q", "origin/main"]], ["fast-forward", ["merge", "-q", "--ff-only", "origin/main"]]]) {
    const fx = fixture({ "tests/own.sh": "1\n", "tests/shared.sh": "1\n" });
    fx.git("checkout", "-q", "-b", "feature");
    if (label === "rebase") {
      fx.stage("tests/own.sh", "2\n");
      fx.git("commit", "-q", "-m", "own");
    }
    review(fx, ["tests/own.sh"]);
    mainMoves(fx);
    fx.git(...move);
    const since = changesSinceReviewed(fx.sid, fx.repo);
    assert.deepStrictEqual({ changed: since.changed, incoming: since.incoming.sort() },{ changed: [], incoming }, label);
    fx.stage("tests/own.sh", "3\n");
    assert.deepStrictEqual(changesSinceReviewed(fx.sid, fx.repo).changed, ["tests/own.sh"], `${label}: own edit`);
  }
});
caseEnd();

caseBegin("unmerged-index-write-error","bin/lib/test-review-input/index-record.js");
test("an index with a conflict raises a write error and leaves no sent record", () => {
  const fx = fixture({ "tests/a.sh": "base\n" });
  fx.git("checkout", "-q", "-b", "feature");
  fx.stage("tests/a.sh", "feature\n");
  fx.git("commit", "-q", "-m", "feature");
  fx.git("checkout", "-q", "main");
  fx.stage("tests/a.sh", "main\n");
  fx.git("commit", "-q", "-m", "main");
  assert.notStrictEqual(fx.tryGit("merge", "-q", "feature").status, 0, "the fixture merge must conflict");
  assert.throws(() => writeSentRecord(fx.sid, fx.repo, ["tests/a.sh"]),
    (e) => e instanceof store.BaselineError && e.kind === "write" && e.message.includes(store.WRITE_HINT));
  assert.strictEqual(store.readSent(fx.sid, FORMAT), null);
});
caseEnd();

caseBegin("unreadable-version-errors", "bin/lib/test-review-input/index-record.js");
test("a missing tree is a read error and a directory outside git a repo error, never an empty result", () => {
  const fx = fixture({ "tests/a.sh": "1\n" });
  assert.throws(() => indexChanges(fx.repo, { tree: "1".repeat(40), head: null }),
    (e) => e instanceof store.BaselineError && e.kind === "read" && e.message.includes(store.READ_HINT));
  const outside = path.join(TMP, "not-a-repo");
  fs.mkdirSync(outside);
  const isRepoError = (e) => e instanceof store.BaselineError && e.kind === "repo";
  assert.throws(() => changesSinceReviewed(fx.sid, outside), isRepoError);
  assert.throws(() => writeSentRecord(fx.sid, outside, ["tests/a.sh"]), isRepoError);
  assert.strictEqual(store.readSent(fx.sid, FORMAT), null);
});
caseEnd();

caseBegin("clear-sent-record", "bin/lib/test-review-input/index-record.js");
test("clearing removes this session's test-review record only and is repeatable", () => {
  const fx = fixture({ "tests/a.sh": "1\n" });
  const other = `${fx.sid}-other`;
  writeSentRecord(fx.sid, fx.repo, ["tests/a.sh"]);
  writeSentRecord(other, fx.repo, ["tests/a.sh"]);
  store.writeSent(fx.sid, "code", { entries: {} });
  clearSentRecord(fx.sid);
  clearSentRecord(fx.sid);
  assert.strictEqual(fs.existsSync(sentPath(fx.sid, FORMAT)), false);
  assert.notStrictEqual(store.readSent(other, FORMAT), null);
  assert.notStrictEqual(store.readSent(fx.sid, "code"), null);
});
caseEnd();

caseBegin("sid-traversal-refused", "bin/lib/test-review-input/index-record.js");
test("a session id that climbs out of the state directory neither deletes nor overwrites a file", () => {
  const fx = fixture({ "tests/a.sh": "1\n" });
  const dir = path.join(process.env.WORKFLOW_STATE_DIR, "..", "victim.control");
  const victim = path.join(dir, `${FORMAT}-review-sent.json`);
  fs.mkdirSync(dir);
  fs.writeFileSync(victim, "keep");
  assert.throws(() => clearSentRecord("../victim"));
  assert.throws(() => writeSentRecord("../victim", fx.repo, ["tests/a.sh"]));
  assert.strictEqual(fs.readFileSync(victim, "utf8"), "keep");
});
caseEnd();

caseBegin("dropped-deletion-is-sent-again", "bin/lib/test-review-input/index-record.js");
test("#3373: a Dropped deletion of a test that main holds is sent although no version records it", () => {
  const { droppedToSend } = require(path.join(LIB, "test-review-input", "index-record.js"));
  const fx = fixture({ "tests/old.sh": "old\n" });
  fx.git("checkout", "-q", "-b", "feature");
  fx.git("rm", "-q", "tests/old.sh");
  assert.deepStrictEqual(droppedToSend(fx.repo, { entries: {} }, ["tests/old.sh"]), ["tests/old.sh"]);
  // A test created and deleted within the session leaves nothing to review.
  assert.deepStrictEqual(droppedToSend(fx.repo, { entries: {} }, ["tests/never-on-main.sh"]), []);
});
caseEnd();
