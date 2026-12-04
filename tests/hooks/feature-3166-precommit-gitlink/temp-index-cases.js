"use strict";
// P1-P9 of tests/hooks/feature-3166-precommit-gitlink.js (#3166): a live worktree's gitlink staged by
// `git add -A`, committed through each index git hands the hook (the real index, the -a/-i lock, the
// only-mode next-index, a caller's GIT_INDEX_FILE). Each case pins what HEAD gets, what the real
// index holds afterwards, and what the hook says. No case markers.
const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");
const { about, rmHint, show, runCounted, texts, WT } = require("./fixture");

const NOTHING = /nothing (added )?to commit/;

// A lock-index commit (-a / -i) that went on: the hook said it unstaged the gitlink, and did not
// block. Whether a `git rm --cached` line follows is not pinned here: at hook time the real index
// still holds the gitlink, though the lock replaces it once the commit lands.
function assertUnstageShown(r) {
  assert.ok(r.markers.includes("worktree-gitlink-unstage"), `the check ran\n${show(r)}`);
  const said = about(r, WT);
  assert.ok(said.length >= 1, `an unstage line names the gitlink\n${show(r)}`);
  assert.ok(said.some((l) => !l.includes("git rm --cached")), `one line is the unstage line itself: ${JSON.stringify(said)}`);
  assert.ok(!r.stderr.includes("--no-verify"), `not a block\n${show(r)}`);
}

function plainCommits(G) {
  test("P1-plain-commit-with-other-files-unstages-the-gitlink", () => {
    const dir = G.withWorktree(G.repo("p1"));
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(G.headHas(dir, "a.txt"), "the other file is committed");
    assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), null, "the real index has no gitlink after the commit");
    const said = about(r, WT);
    assert.strictEqual(said.length, 1, `one unstage line: ${JSON.stringify(said)}`);
    assert.ok(!said[0].includes("git rm --cached") && !said[0].includes("--no-verify"), said[0]);
  });

  test("P2-plain-commit-of-the-gitlink-alone-blocks-and-a-retry-is-silent", async () => {
    const dir = G.withWorktree(G.repo("p2"));
    const before = G.head(dir);
    const r = G.commit(dir);
    assert.notStrictEqual(r.status, 0, `blocked\n${show(r)}`);
    assert.strictEqual(G.head(dir), before, "HEAD unchanged");
    assert.strictEqual(G.indexMode(dir, WT), null, "the plain commit's index is the real index: the gitlink is gone");
    assert.ok(r.stderr.includes("--no-verify"), `the --no-verify way out is shown\n${show(r)}`);
    assert.ok(!r.stderr.includes("git rm --cached"), `no git rm --cached line\n${show(r)}`);
    const again = G.commit(dir);
    assert.notStrictEqual(again.status, 0, show(again));
    assert.match(`${again.stdout}\n${again.stderr}`, NOTHING, show(again));
    assert.deepStrictEqual(about(again, WT), [], `the retry prints nothing about the gitlink\n${show(again)}`);
    assert.ok(!again.stderr.includes("--no-verify"), show(again));
    assert.strictEqual(G.head(dir), before);
    const unit = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(unit.result.verdict, "pass");
    assert.strictEqual(texts(unit.result), "", "no message on the retry");
    assert.deepStrictEqual(unit.calls, [], "the retry starts no git");
  });
}

function lockIndexCommits(G) {
  test("P3-commit-a-with-other-changes-unstages-the-gitlink", () => {
    const dir = G.withWorktree(G.repo("p3"));
    G.write(dir, "seed.txt", "changed\n");
    const r = G.commit(dir, { args: ["-a"] });
    assert.strictEqual(r.status, 0, show(r));
    assert.strictEqual(G.gitEnv(dir, ["show", "HEAD:seed.txt"]).stdout, "changed\n", "the -a change is committed");
    assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), null, "the passed -a lock became the real index without the gitlink");
    assertUnstageShown(r);
  });

  test("P4-commit-a-of-the-gitlink-alone-blocks-and-names-git-rm-cached", () => {
    const dir = G.withWorktree(G.repo("p4"));
    const before = G.head(dir);
    const r = G.commit(dir, { args: ["-a"] });
    assert.notStrictEqual(r.status, 0, `blocked\n${show(r)}`);
    assert.strictEqual(G.head(dir), before);
    assert.strictEqual(G.indexMode(dir, WT), "160000", "the -a lock was discarded: the gitlink is back in the real index");
    assert.ok(r.stderr.includes(rmHint(WT)), `names ${rmHint(WT)}\n${show(r)}`);
    assert.ok(r.stderr.includes("--no-verify"), show(r));
    G.quiet(dir, ["rm", "--cached", "-q", "--", WT]);
    const again = G.commit(dir, { args: ["-a"] });
    assert.ok(!again.stderr.includes("--no-verify") && about(again, WT).length === 0, `the hook no longer stops it\n${show(again)}`);
    assert.match(`${again.stdout}\n${again.stderr}`, NOTHING, "git, not the hook, ends the retry: nothing is left to commit");
    assert.ok(!G.headHas(dir, WT));
  });

  test("P4-commit-a-no-verify-commits-the-gitlink-as-the-way-out", () => {
    const dir = G.withWorktree(G.repo("p4nv"));
    const r = G.commit(dir, { args: ["-a", "--no-verify"] });
    assert.strictEqual(r.status, 0, show(r));
    assert.deepStrictEqual(r.markers, [], "no hook ran");
    assert.ok(G.headHas(dir, WT), "--no-verify commits the gitlink");
  });

  test("P5-commit-i-with-a-path-unstages-the-gitlink", () => {
    const dir = G.withWorktree(G.repo("p5"));
    G.write(dir, "seed.txt", "changed\n");
    const r = G.commit(dir, { args: ["-i", "seed.txt"] });
    assert.strictEqual(r.status, 0, show(r));
    assert.strictEqual(G.gitEnv(dir, ["show", "HEAD:seed.txt"]).stdout, "changed\n");
    assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), null, "the passed -i lock became the real index without the gitlink");
    assertUnstageShown(r);
  });
}

function onlyModeCommits(G) {
  test("P6-only-mode-without-the-gitlink-leaves-it-for-the-next-plain-commit", () => {
    const dir = G.withWorktree(G.repo("p6"));
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const r = G.commit(dir, { args: ["--", "a.txt"] });
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(!G.headHas(dir, WT), "only mode commits a.txt alone");
    assert.deepStrictEqual(about(r, WT), [], `the hook never saw the gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), "160000", "the real index still holds it");
    G.write(dir, "b.txt", "b\n");
    G.quiet(dir, ["add", "b.txt"]);
    const next = G.commit(dir);
    assert.strictEqual(next.status, 0, show(next));
    assert.ok(G.headHas(dir, "b.txt"));
    assert.ok(!G.headHas(dir, WT), `the next plain commit leaves it out\n${show(next)}`);
    assert.strictEqual(G.indexMode(dir, WT), null, "and removes it from the real index");
  });

  test("P7-only-mode-dot-commits-without-the-gitlink-and-names-git-rm-cached", () => {
    const dir = G.withWorktree(G.repo("p7"));
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const r = G.commit(dir, { args: ["--", "."] });
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(G.headHas(dir, "a.txt"));
    assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), "160000", "the real index keeps it (only mode)");
    assert.ok(r.stderr.includes(rmHint(WT)), `names ${rmHint(WT)}\n${show(r)}`);
  });

  test("P8-only-mode-on-the-gitlink-alone-blocks-and-names-both-ways-out", () => {
    const dir = G.withWorktree(G.repo("p8"));
    const before = G.head(dir);
    const r = G.commit(dir, { args: ["--", WT] });
    assert.notStrictEqual(r.status, 0, `blocked\n${show(r)}`);
    assert.strictEqual(G.head(dir), before);
    assert.strictEqual(G.indexMode(dir, WT), "160000");
    assert.ok(r.stderr.includes(rmHint(WT)), show(r));
    assert.ok(r.stderr.includes("--no-verify"), show(r));
  });
}

function callerIndex(G) {
  test("P9-caller-git-index-file-keeps-the-unstage-in-that-index", () => {
    const dir = G.repo("p9");
    G.quiet(dir, ["worktree", "add", "-q", "-b", "wt-p9", WT]);
    const alt = path.join(dir, ".git", "alt-index");
    const altEnv = { GIT_INDEX_FILE: alt };
    for (const args of [["read-tree", "HEAD"], ["add", "-A"]]) {
      const done = G.gitEnv(dir, ["-c", "core.hooksPath=/dev/null", ...args], altEnv);
      assert.strictEqual(done.status, 0, done.stderr);
    }
    G.write(dir, "a.txt", "a\n");
    assert.strictEqual(G.gitEnv(dir, ["add", "a.txt"], altEnv).status, 0);
    assert.strictEqual(G.indexMode(dir, WT, altEnv), "160000", "fixture: the gitlink is staged in the caller's index only");
    assert.strictEqual(G.indexMode(dir, WT), null, "fixture: the real index never held it");
    const r = G.commit(dir, { env: altEnv });
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(G.headHas(dir, "a.txt"));
    assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT, altEnv), null, "the unstage stays in the caller's index");
    assert.ok(!r.stderr.includes("git rm --cached"), `no git rm --cached line\n${show(r)}`);
  });
}

module.exports = { plainCommits, lockIndexCommits, onlyModeCommits, callerIndex };
