"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness-moved-main.js and -nothing-excluded.js where a commit
// made in this worktree is already reachable from origin/main (#3325): the HEAD reflog tells it from an incoming one, so its test stays in scope.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function cases(h) {
  const { TMP, test, world, body, INCOMING, mergeMain, commitMerge } = h;
  const { assertAllFresh, assertOnlyDue, incoming, recordReviewed, fastForward } = require("./judgments")(h);
  const OWN = "tests/own.sh";
  const MOVED = "tests/main-moved.sh";
  const commitOwn = (fx, rel = OWN, subject = "own") => { fx.change(rel, body(rel)); fx.git("commit", "-q", "-m", subject, "--", rel); };
  const push = (fx) => {
    fx.git("push", "-q", "origin", "HEAD:main");
    assert.strictEqual(fx.head(), fx.git("rev-parse", "origin/main").stdout.trim(), "fixture: origin/main holds the commit");
  };
  // reflog(fx): the entries of the HEAD reflog, oldest first, as { old, new, message }.
  const reflog = (fx) => fs.readFileSync(path.join(fx.repo, ".git", "logs", "HEAD"), "utf8").trimEnd().split("\n").map((line) => {
    const [ids, message = ""] = line.split("\t");
    return { old: ids.split(" ")[0], new: ids.split(" ")[1], message };
  });
  const assertLogged = (fx, re) => {
    const messages = reflog(fx).map((e) => e.message);
    assert.ok(messages.some((m) => re.test(m)), `fixture: the reflog has ${re}\n${messages.join("\n")}`);
  };

  function defaultBranch() {
    for (const [label, subject] of [["git commit", "own"], ["a subject that ends with Fast-forward", "x: Fast-forward"]]) {
      test(`a commit on the default branch is never incoming, before and after its push: ${label}`, () => {
        const fx = world(TMP);
        fx.git("checkout", "-q", "main");
        const rec = recordReviewed(fx);
        fastForward(fx);
        fx.change(OWN, body("own"));
        fx.git("commit", "-q", "-m", subject);
        assert.deepStrictEqual(incoming(fx, rec, [OWN]), INCOMING, "before the push");
        push(fx);
        assert.deepStrictEqual(incoming(fx, rec, [OWN]), INCOMING, "after the push");
        assertOnlyDue(fx, rec, { review: [OWN] }, "after the push");
      });
    }
  }

  function unclassifiedOperation() {
    test("every commit one unclassified reflog entry brought in stays in scope after the push, not only the last", () => {
      const own = ["tests/own-1.sh", "tests/own-2.sh"];
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      const rec = recordReviewed(fx);
      fastForward(fx);
      const before = fx.head();
      let tip = before;
      for (const rel of own) {
        fx.change(rel, body(rel));
        const tree = fx.git("write-tree").stdout.trim();
        tip = fx.git("commit-tree", "-p", tip, "-m", rel, tree).stdout.trim();
      }
      fx.git("update-ref", "HEAD", tip);
      assert.deepStrictEqual(reflog(fx).pop(), { old: before, new: tip, message: "" }, "fixture: one entry with no message spans both commits");
      assert.deepStrictEqual(incoming(fx, rec, own), INCOMING, "before the push");
      push(fx);
      assert.deepStrictEqual(incoming(fx, rec, own), INCOMING, "after the push");
      assertOnlyDue(fx, rec, { review: own }, "after the push");
    });
  }

  function rebasedOwnCommit() {
    for (const [label, args] of [["git pull --rebase", ["pull", "--rebase", "-q", "origin", "main"]], ["git rebase", ["rebase", "-q", "origin/main"]]]) {
      test(`a commit whose subject ends with Fast-forward, replayed by ${label} and pushed, stays in scope`, () => {
        const fx = world(TMP);
        fx.git("checkout", "-q", "main");
        const rec = recordReviewed(fx);
        fx.git("commit", "-q", "-m", "reviewed");
        commitOwn(fx, OWN, "x: Fast-forward");
        fx.git(...args);
        assertLogged(fx, /^(pull|rebase)[^:]*\(pick\): x: Fast-forward$/);
        assert.deepStrictEqual(incoming(fx, rec, [OWN]), INCOMING, "before the push");
        push(fx);
        assert.deepStrictEqual(incoming(fx, rec, [OWN]), INCOMING, "after the push");
        assertOnlyDue(fx, rec, { review: [OWN] }, "after the push");
      });
    }
    test("a conflict resolved by hand during the rebase stays in scope after the push", () => {
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      commitOwn(fx, MOVED);
      assert.notStrictEqual(fx.tryGit("rebase", "-q", "origin/main").status, 0, "fixture: the rebase conflicts");
      fx.change(MOVED, body("resolved by hand"));
      fx.git("-c", "core.editor=true", "rebase", "--continue");
      assertLogged(fx, /^rebase[^:]*\(continue\): own$/);
      push(fx);
      assert.deepStrictEqual(incoming(fx, rec), ["tests/incoming.sh"]);
      assertOnlyDue(fx, rec, { review: [MOVED] }, "after the push");
    });
  }

  function commitMakingOperations() {
    test("amend, cherry-pick, am and revert make own commits; a later commit of main is still incoming", () => {
      const [amended, picked, applied, later] = ["tests/amended.sh", "tests/picked.sh", "tests/applied.sh", "tests/later.sh"];
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      fastForward(fx);
      const rec = recordReviewed(fx);
      const base = fx.head();
      commitOwn(fx, "tests/a.sh");
      fx.change("tests/a.sh", "# reviewed a\n");
      fx.change(amended, body(amended));
      fx.git("commit", "-q", "--amend", "--no-edit");
      fx.git("checkout", "-q", "-b", "side", base);
      commitOwn(fx, picked);
      commitOwn(fx, applied);
      const patch = fx.git("format-patch", "-1", "-o", `${fx.repo}/.git/patches`).stdout.trim();
      fx.git("checkout", "-q", "main");
      fx.git("cherry-pick", "side~1");
      fx.git("am", "-q", patch);
      fx.git("revert", "--no-edit", base);
      for (const re of [/^commit \(amend\):/, /^cherry-pick:/, /^am:/, /^revert:/]) assertLogged(fx, re);
      push(fx);
      const all = [amended, picked, applied, later];
      assert.deepStrictEqual(incoming(fx, rec, all), [], "after the push");
      fx.advanceMain(({ write }) => write(later, body(later)));
      fastForward(fx);
      assert.deepStrictEqual(incoming(fx, rec, all), [later], "after main moved on");
      assertOnlyDue(fx, rec, { review: [amended, picked, applied, MOVED], deleted: ["tests/incoming.sh"] }, "after main moved on");
    });
  }

  function returnToRecordedHead() {
    test("a commit pushed after the record stays in scope when HEAD returned to the recorded head first", () => {
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      fastForward(fx);
      const rec = recordReviewed(fx);
      commitOwn(fx);
      push(fx);
      fx.git("reset", "-q", "--hard", rec.head);
      recordReviewed(fx);
      fx.advanceMain(({ write }) => write("tests/incoming.sh", body("incoming again")));
      fastForward(fx);
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), ["tests/incoming.sh"]);
      assertOnlyDue(fx, rec, { review: [OWN] }, "after the fast-forward");
    });
  }

  function pushedBeforeTheRecord() {
    test("a commit pushed before the recorded head was made is incoming on another branch", () => {
      const fx = world(TMP);
      fx.git("checkout", "-q", "main");
      fastForward(fx);
      commitOwn(fx);
      push(fx);
      fx.git("checkout", "-q", "feature");
      fx.change("tests/b.sh", body("branch commit"));
      fx.git("commit", "-q", "-m", "branch commit");
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.git("rebase", "-q", "origin/main");
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), [...INCOMING, OWN]);
      assertAllFresh(fx, rec, "after the rebase");
    });
  }

  function mergedInTheSameWorktree() {
    test("a default-branch commit made here is incoming during its merge and back in scope after the merge commit", () => {
      const fx = world(TMP);
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.git("checkout", "-q", "main");
      fastForward(fx);
      commitOwn(fx);
      push(fx);
      fx.git("checkout", "-q", "feature");
      mergeMain(fx);
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), [...INCOMING, OWN], "during the merge");
      commitMerge(fx);
      assert.deepStrictEqual(incoming(fx, rec, [OWN]), INCOMING, "after the merge commit");
      assertOnlyDue(fx, rec, { review: [OWN] }, "after the merge commit");
    });
  }

  return { defaultBranch, unclassifiedOperation, rebasedOwnCommit, commitMakingOperations, returnToRecordedHead, pushedBeforeTheRecord, mergedInTheSameWorktree };
};
