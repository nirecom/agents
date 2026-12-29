"use strict";
// Cases of tests/hooks/feature-3193-merge-incoming-freshness.js where main brings in a submodule under tests/
// (#3325) and the user's settings tell git to ignore submodules: a changed gitlink must still be seen. The fixture
// asserts that a plain diff hides it. Judged at detectIncomingSince, the owner of the incoming decision.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const LINK = "tests/vendored";
const LATER = "tests/later.sh";
const [THEIRS, OURS] = ["a".repeat(40), "b".repeat(40)];
const link = (oid) => ["update-index", "--add", "--cacheinfo", `160000,${oid},${LINK}`];

module.exports = function cases(h) {
  const { TMP, test, world, INCOMING, mergeMain, commitMerge } = h;
  const { incoming, recordReviewed, fastForward, rebaseMain } = require("./judgments")(h);
  const seen = (fx, ...a) => fx.git("diff", "--name-only", "--ignore-submodules=none", ...a, "--", LINK).stdout.trim();
  const commitIndex = (fx) => {
    const tree = fx.git("write-tree").stdout.trim();
    fx.git("update-ref", "-m", "commit: gitlink", "HEAD", fx.git("commit-tree", "-p", "HEAD", "-m", "gitlink", tree).stdout.trim());
  };

  function ignoredSubmoduleChange() {
    for (const [label, bring] of [["fast-forward", fastForward], ["rebase", rebaseMain]]) {
      test(`a gitlink main added is incoming after a ${label}, another oid of it is not, whatever git is told to ignore`, () => {
        const fx = world(TMP);
        const rec = recordReviewed(fx);
        fx.advanceMain(({ dir, git, write }) => {
          write(".gitmodules", `[submodule "vendored"]\n\tpath = ${LINK}\n\turl = ../vendored.git\n\tignore = all\n`);
          fs.mkdirSync(path.join(dir, LINK), { recursive: true });
          git(...link(THEIRS));
        });
        bring(fx);
        fx.git("config", "diff.ignoreSubmodules", "all");
        fx.git("config", "submodule.vendored.ignore", "all");
        assert.strictEqual(seen(fx, "HEAD", "origin/main"), "", "fixture: HEAD holds main's gitlink");
        assert.deepStrictEqual(incoming(fx, rec, [LINK]), [...INCOMING, LINK].sort(), "main's gitlink is incoming");

        fx.git(...link(OURS));
        assert.strictEqual(fx.git("diff", "--cached", "--name-only", "origin/main", "--", LINK).stdout, "", "fixture: a plain diff hides the change");
        assert.strictEqual(seen(fx, "--cached", "origin/main"), LINK, "fixture: the index holds another oid");
        assert.deepStrictEqual(incoming(fx, rec, [LINK]), INCOMING, "another oid is staged");

        commitIndex(fx);
        fx.git(...link(THEIRS));
        commitIndex(fx);
        assert.strictEqual(seen(fx, "HEAD", "origin/main"), "", "fixture: main's oid is back");
        assert.deepStrictEqual(incoming(fx, rec, [LINK]), INCOMING, "branch commits touched the gitlink");
      });
    }
  }

  // The merge keeps its first parent's gitlink, so git log -c does not list it: only HEAD against main tells.
  function stagedMainGitlinkOnOlderHead() {
    test("main's gitlink staged over a merge that kept the older one stays in scope, whatever git is told to ignore", () => {
      const fx = world(TMP);
      fx.advanceMain(({ dir, git, write }) => {
        write(".gitmodules", `[submodule "vendored"]\n\tpath = ${LINK}\n\turl = ../vendored.git\n`);
        fs.mkdirSync(path.join(dir, LINK), { recursive: true });
        git(...link(OURS));
      });
      fastForward(fx);
      const rec = recordReviewed(fx);
      fx.git("commit", "-q", "-m", "reviewed");
      fx.advanceMain(({ git, write }) => { write(LATER, "# later\n"); git(...link(THEIRS)); });
      mergeMain(fx);
      assert.deepStrictEqual(incoming(fx, rec, [LATER, LINK]), [LATER, LINK], "control: both are incoming while the merge takes them");
      fx.git(...link(OURS));
      commitMerge(fx);
      const touched = fx.git("log", "-c", "--format=", "--name-only", "--ignore-submodules=none", `${rec.head}..HEAD`, "--not", "origin/main").stdout;
      assert.ok(touched.includes("tests/a.sh") && !touched.includes(LINK), `fixture: no branch commit lists the gitlink\n${touched}`);

      fx.git("config", "diff.ignoreSubmodules", "all");
      fx.git("config", "submodule.vendored.ignore", "all");
      fx.git(...link(THEIRS));
      assert.strictEqual(seen(fx, "--cached", "origin/main"), "", "fixture: the index holds main's oid");
      assert.strictEqual(seen(fx, "HEAD", "origin/main"), LINK, "fixture: HEAD holds the older one");
      assert.strictEqual(fx.git("diff", "--name-only", "HEAD", "origin/main", "--", LINK).stdout, "", "fixture: a plain diff hides that");
      assert.deepStrictEqual(incoming(fx, rec, [LATER, LINK]), [LATER]);
    });
  }

  return { ignoredSubmoduleChange, stagedMainGitlinkOnOlderHead };
};
