"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness-moved-main.js where a fast-forward or a rebase brings
// in origin/main (#3325): only the paths main changed leave the scope, renames on either side included.
const assert = require("node:assert");

module.exports = function cases(h) {
  const { TMP, test, world, body, INCOMING, mergeMain, commitMerge } = h;
  const { assertAllFresh, assertOnlyDue, assertDueStagedAndCommitted, incoming, recordReviewed, fastForward, rebaseMain } = require("./judgments")(h);
  const MOVED = "tests/main-moved.sh";
  const RENAMED = "tests/renamed.sh";
  const pullFastForward = (fx) => fx.git("pull", "-q", "--ff-only", "origin", "main");

  function fastForwardDropsOnlyIncoming() {
    for (const [label, args, bring] of [
      ["the feature branch", null, fastForward],
      ["the default branch, by git pull", ["main"], pullFastForward],
      ["a detached HEAD", ["--detach"], fastForward],
    ]) {
      test(`a fast-forward on ${label} drops the paths of origin/main and nothing else`, () => {
        const fx = world(TMP);
        if (args) fx.git("checkout", "-q", ...args);
        const rec = recordReviewed(fx);
        bring(fx);
        assert.strictEqual(fx.head(), fx.git("rev-parse", "origin/main").stdout.trim(), "fixture: HEAD is origin/main");
        assert.deepStrictEqual(incoming(fx, rec), INCOMING);
        assertAllFresh(fx, rec, "after the fast-forward");
        fx.change("tests/b.sh", body("one test changed"));
        if (args) assertOnlyDue(fx, rec, { review: ["tests/b.sh"] }, "one test changed");
        else assertDueStagedAndCommitted(fx, rec, "tests/b.sh");
      });
    }
  }

  function rebaseWithAncestorHead() {
    test("a rebase that keeps the recorded head an ancestor stays fresh; one changed test is a delta", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      rebaseMain(fx);
      assert.ok(fx.isAncestor(rec.head, fx.head()), "fixture: the recorded head is still an ancestor");
      assert.deepStrictEqual(incoming(fx, rec), INCOMING);
      assertAllFresh(fx, rec, "after the rebase");
      fx.change("tests/b.sh", body("one test changed"));
      assertDueStagedAndCommitted(fx, rec, "tests/b.sh");
    });
  }

  function olderMainVersion() {
    test("a branch that kept main's first version of a test main changed twice keeps it in scope", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      mergeMain(fx);
      commitMerge(fx);
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: the first version is incoming while it is main's");
      const first = fx.git("show", `HEAD:${MOVED}`).stdout;
      fx.advanceMain(({ write }) => write(MOVED, body("main moved twice")));
      mergeMain(fx);
      fx.change(MOVED, first);
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"], "during the second merge");
      commitMerge(fx);
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"], "after its commit");
      assertOnlyDue(fx, rec, { review: [MOVED] }, "after its commit");
    });
  }

  // The merge keeps its first parent's content, so git log -c lists no path for it: only HEAD against main tells.
  function stagedMainVersionOnOlderHead() {
    test("main's new version staged over a merge that kept the old one stays in scope, though no branch commit touched the test", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      mergeMain(fx);
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: both paths are incoming while the merge takes them");
      fx.git("checkout", "-q", "HEAD", "--", MOVED);
      commitMerge(fx);
      const touched = fx.git("log", "-c", "--format=", "--name-only", `${rec.head}..HEAD`, "--not", "origin/main").stdout;
      assert.ok(touched.includes("tests/a.sh") && !touched.includes(MOVED), `fixture: no branch commit lists the test\n${touched}`);
      fx.change(MOVED, fx.git("show", `origin/main:${MOVED}`).stdout);
      assert.strictEqual(fx.git("diff", "--cached", "--name-only", "origin/main", "--", MOVED).stdout, "", "fixture: the index holds main's version");
      assert.notStrictEqual(fx.git("diff", "--name-only", "HEAD", "origin/main", "--", MOVED).stdout, "", "fixture: HEAD does not");
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"]);
      assertOnlyDue(fx, rec, { review: [MOVED] }, "staged");
    });
  }

  function putBackToMain() {
    test("a test put back to main's version after the merge is not incoming, staged or committed", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      mergeMain(fx);
      commitMerge(fx);
      assert.deepStrictEqual(incoming(fx, rec), INCOMING, "control: both paths are incoming before the branch edits one");
      const main = fx.git("show", `HEAD:${MOVED}`).stdout;
      fx.change(MOVED, body("branch edit"));
      fx.git("commit", "-q", "-m", "branch edit");
      fx.change(MOVED, main);
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"], "staged");
      fx.git("commit", "-q", "-m", "put back");
      assert.strictEqual(fx.git("diff", "--name-only", "HEAD", "origin/main", "--", MOVED).stdout, "", "fixture: the version is main's");
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"], "committed");
      assertOnlyDue(fx, rec, { review: [MOVED] }, "committed");
    });
  }

  function mainRenamed() {
    for (const [label, bring] of [["fast-forward", fastForward], ["rebase", rebaseMain]]) {
      test(`a test main renamed is incoming at both paths after a ${label} (diff.renames=copies)`, () => {
        const fx = world(TMP);
        fx.git("config", "diff.renames", "copies");
        const rec = recordReviewed(fx);
        fx.advanceMain(({ git }) => git("mv", "tests/b.sh", RENAMED));
        bring(fx);
        assert.deepStrictEqual(incoming(fx, rec, [RENAMED]), ["tests/b.sh", ...INCOMING, RENAMED]);
        assertAllFresh(fx, rec, `after the ${label}`);
      });
    }
  }

  function branchRenamed() {
    for (const [label, bring, finish] of [
      ["committed after a rebase", rebaseMain, (fx) => fx.git("commit", "-q", "-m", "rename")],
      ["staged after a fast-forward", fastForward, () => {}],
    ]) {
      test(`a rename of a test main changed keeps both paths in scope: ${label}`, () => {
        const fx = world(TMP);
        const rec = recordReviewed(fx);
        bring(fx);
        assert.deepStrictEqual(incoming(fx, rec, [RENAMED]), INCOMING, "control: the test is incoming before the rename");
        fx.git("mv", MOVED, RENAMED);
        finish(fx);
        assert.deepStrictEqual(incoming(fx, rec, [RENAMED]), ["tests/incoming.sh"]);
        assertOnlyDue(fx, rec, { review: [RENAMED], deleted: [MOVED] }, label);
      });
    }
  }

  return { fastForwardDropsOnlyIncoming, rebaseWithAncestorHead, olderMainVersion, stagedMainVersionOnOlderHead, putBackToMain, mainRenamed, branchRenamed };
};
