"use strict";
// P10-P13 of tests/hooks/feature-3166-precommit-gitlink.js (#3166): which gitlinks a commit keeps.
// Outside the base, already in HEAD, or a submodule path of the index's .gitmodules (read by git's
// own config parser), the gitlink is committed; an unreadable .gitmodules removes nothing and does
// not stop the commit. No case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { about, show, WT, SHA1, SHA2 } = require("./fixture");

const OLD = ".claude/worktrees/old";

function notTargeted(G) {
  test("P10-gitlinks-outside-the-base-or-in-head-are-committed", () => {
    const dir = G.repo("p10");
    G.cacheGitlink(dir, OLD, SHA1);
    G.commitQuiet(dir, "commit a base gitlink");
    G.cacheGitlink(dir, OLD, SHA2);
    G.cacheGitlink(dir, "vendor/sub", SHA1);
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.strictEqual(G.headOid(dir, "vendor/sub"), SHA1, "the gitlink outside the base is committed");
    assert.strictEqual(G.headOid(dir, OLD), SHA2, "the oid update of a HEAD-held base gitlink is committed");
    assert.deepStrictEqual(about(r, ".claude/worktrees/"), [], `nothing is said\n${show(r)}`);
  });
}

const GITMODULES_WT = `[submodule "wt"]\n\tpath = ${WT}\n\turl = https://example.invalid/wt.git\n`;
// Spellings only git's own parser reads as submodule.<name>.path.
const UNUSUAL = [
  '[submodule "a.b"]', "\tpath = .claude/worktrees/dotted",
  '[submodule "Upper"]', "\tPath = .claude/worktrees/upper",
  '[submodule "q"] ; a comment', '\tpath = ".claude/worktrees/quoted" ; another',
  '[submodule "cont"]', "\tpath = .claude/worktrees/con\\", "tinued", "",
].join("\n");

function submodules(G) {
  test("P11a-a-gitmodules-committed-in-head-keeps-its-submodule", () => {
    const dir = G.repo("p11a");
    G.write(dir, ".gitmodules", GITMODULES_WT);
    G.quiet(dir, ["add", ".gitmodules"]);
    G.commitQuiet(dir, "gitmodules");
    G.withWorktree(dir);
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(G.headHas(dir, WT), `the submodule gitlink is committed\n${show(r)}`);
  });

  test("P11b-a-gitmodules-staged-in-the-same-commit-keeps-its-submodule", () => {
    const dir = G.repo("p11b");
    G.write(dir, ".gitmodules", GITMODULES_WT);
    G.withWorktree(dir);
    assert.strictEqual(G.indexMode(dir, ".gitmodules"), "100644", "fixture: .gitmodules is staged by add -A");
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(G.headHas(dir, WT), `the submodule gitlink is committed\n${show(r)}`);
  });

  test("P11c-spellings-only-git-parses-still-keep-the-submodules", () => {
    const dir = G.repo("p11c");
    G.write(dir, ".gitmodules", UNUSUAL);
    G.quiet(dir, ["add", ".gitmodules"]);
    const paths = [".claude/worktrees/dotted", ".claude/worktrees/upper", ".claude/worktrees/quoted", ".claude/worktrees/continued"];
    for (const p of paths) G.cacheGitlink(dir, p);
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    for (const p of paths) assert.ok(G.headHas(dir, p), `${p} is committed\n${show(r)}`);
  });
}

function unreadable(G) {
  test("P12-an-unreadable-gitmodules-removes-nothing-says-one-line-and-commits", () => {
    const dir = G.repo("p12");
    G.write(dir, ".gitmodules", '[submodule "wt"\n\tpath = .claude/worktrees/wt\n');
    G.withWorktree(dir);
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, `the commit goes on\n${show(r)}`);
    assert.ok(G.headHas(dir, WT), "the candidate is kept and committed");
    const said = about(r, WT);
    assert.strictEqual(said.length, 1, `one line: ${JSON.stringify(said)}\n${show(r)}`);
    assert.ok(said[0].includes(".gitmodules"), `the line names .gitmodules: ${said[0]}`);
    assert.ok(!r.stderr.includes("--no-verify"), "not a block");
  });

  test("P13-a-gitmodules-only-in-the-working-tree-does-not-protect-the-gitlink", () => {
    const dir = G.repo("p13");
    G.withWorktree(dir);
    G.write(dir, ".gitmodules", GITMODULES_WT);
    G.write(dir, "a.txt", "a\n");
    G.quiet(dir, ["add", "a.txt"]);
    assert.strictEqual(G.indexMode(dir, ".gitmodules"), null, "fixture: .gitmodules is not staged");
    const r = G.commit(dir);
    assert.strictEqual(r.status, 0, show(r));
    assert.ok(!G.headHas(dir, WT), `the gitlink is removed\n${show(r)}`);
    assert.strictEqual(G.indexMode(dir, WT), null);
  });
}

module.exports = { notTargeted, submodules, unreadable };
