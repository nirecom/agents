"use strict";
// Unit part of tests/hooks/feature-3166-precommit-gitlink.js (#3166): checks/worktree-gitlink-unstage.js
// run alone over a real snapshot, with every support.git call it makes counted. Pins the verdicts,
// indexChanged, idempotency and that an ordinary commit starts no git (P14). No case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { about, runCounted, show, texts, WT, SHA1, SHA2 } = require("./fixture");

function ordinaryCommit(G) {
  test("P14-an-ordinary-commit-says-nothing-and-the-check-starts-no-git", async () => {
    const dir = G.repo("p14");
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const unit = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(unit.result.verdict, "pass");
    assert.strictEqual(texts(unit.result), "");
    assert.ok(!unit.result.indexChanged, "no indexChanged");
    assert.deepStrictEqual(unit.calls, [], "support.git is never called");
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(r.markers.includes("worktree-gitlink-unstage"), `the check runs in a real commit\n${show(r)}`);
    assert.deepStrictEqual(about(r, "gitlink"), [], show(r));
    assert.deepStrictEqual(about(r, ".claude/worktrees"), [], show(r));
  });

  test("non-targeted-gitlinks-pass-without-messages-or-git", async () => {
    const dir = G.repo("nt");
    G.cacheGitlink(dir, ".claude/worktrees/old", SHA1);
    G.commitQuiet(dir, "base gitlink in HEAD");
    G.cacheGitlink(dir, ".claude/worktrees/old", SHA2);
    G.cacheGitlink(dir, "vendor/sub", SHA1);
    const unit = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(unit.result.verdict, "pass");
    assert.strictEqual(texts(unit.result), "");
    assert.ok(!unit.result.indexChanged);
    assert.deepStrictEqual(unit.calls, [], "no candidate, no git");
  });
}

function verdicts(G) {
  test("with-other-rows-the-verdict-is-pass-with-indexChanged-and-a-second-run-is-a-no-op", async () => {
    const dir = G.withWorktree(G.repo("v-pass"));
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const first = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(first.result.verdict, "pass");
    assert.strictEqual(first.result.indexChanged, true);
    assert.ok(texts(first.result).includes(WT), texts(first.result));
    assert.ok(!texts(first.result).includes("git rm --cached"), "the real index was the one changed");
    assert.strictEqual(G.indexMode(dir, WT), null, "removed from the index");
    assert.strictEqual(G.indexMode(dir, "a.txt"), "100644", "the other row stays staged");
    const second = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(second.result.verdict, "pass");
    assert.strictEqual(texts(second.result), "");
    assert.ok(!second.result.indexChanged);
    assert.deepStrictEqual(second.calls, [], "idempotent: nothing left, no git");
  });

  test("with-no-other-row-the-verdict-is-block-with-indexChanged", async () => {
    const dir = G.withWorktree(G.repo("v-block"));
    const unit = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(unit.result.verdict, "block");
    assert.strictEqual(unit.result.indexChanged, true);
    assert.ok(texts(unit.result).includes("--no-verify"), texts(unit.result));
    assert.strictEqual(G.indexMode(dir, WT), null);
  });

  test("an-unreadable-gitmodules-is-pass-with-one-line-and-no-indexChanged", async () => {
    const dir = G.repo("v-gm");
    G.write(dir, ".gitmodules", "[submodule \"wt\"\n");
    G.withWorktree(dir);
    const unit = await runCounted(dir, { cfgDir: G.T });
    assert.strictEqual(unit.result.verdict, "pass");
    assert.ok(!unit.result.indexChanged, "nothing was removed");
    assert.strictEqual(unit.result.messages.length, 1, texts(unit.result));
    assert.ok(texts(unit.result).includes(".gitmodules") && texts(unit.result).includes(WT), texts(unit.result));
    assert.strictEqual(G.indexMode(dir, WT), "160000");
  });

  test("a-failed-update-index-throws-so-the-open-entry-lets-the-commit-go-on", async () => {
    const dir = G.withWorktree(G.repo("v-fail"));
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    await assert.rejects(runCounted(dir, { cfgDir: G.T, failOn: "update-index" }),
      (e) => e && e.code !== "MODULE_NOT_FOUND", "the check itself throws, not a missing module");
    assert.strictEqual(G.indexMode(dir, WT), "160000", "nothing removed");
  });
}

module.exports = { ordinaryCommit, verdicts };
