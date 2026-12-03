"use strict";
// Tests: hooks/pre-commit.d/checks/worktree-gitlink-unstage.js
// Tags: feature-3166, pre-commit, pre-commit-node, gitlink, worktree, merge, cherry-pick, rebase, sequencer, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: the hooks run from a copy of hooks/ in fixture repos; a developer's own merge or rebase
// tooling (IDE merge UI, a configured merge driver, rebase.autoStash) is not exercised.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: hook-registration.

// #3166: an incoming worktree-base gitlink reaches HEAD through merge, cherry-pick and rebase. The
// pre-commit check removes it where git runs pre-commit (M1-M4); the paths git commits without
// pre-commit are pinned as not reached (M5-M8) so a change in git's behavior fails here and prompts
// the docs review.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { isolate, gitInit } = require("../lib/harness");
const { makeGitlinkFixture, pinHome, about, show, WT } = require("./feature-3166-precommit-gitlink/fixture");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "f3166-merge-")));
const unpin = pinHome(path.join(TMP, "pins"));
after(() => {
  unpin();
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const G = makeGitlinkFixture(TMP, gitInit);

// branchWithGitlink(dir, name, { files, seed }) — branch <name> off main with one commit holding the
// base gitlink plus <files>; seed, when given, rewrites seed.txt in that commit. Returns on main.
function branchWithGitlink(dir, name, { files = {}, seed } = {}) {
  G.quiet(dir, ["checkout", "-q", "-b", name]);
  for (const [rel, body] of Object.entries(files)) G.write(dir, rel, body);
  if (seed !== undefined) G.write(dir, "seed.txt", seed);
  G.quiet(dir, ["add", "-A"]);
  G.cacheGitlink(dir, WT);
  G.commitQuiet(dir, `${name} with a base gitlink`);
  G.quiet(dir, ["checkout", "-q", "main"]);
  assert.ok(!G.headHas(dir, WT), "fixture: main has no gitlink");
  return dir;
}

// mainChanges(dir, files) — one commit on main.
function mainChanges(dir, files) {
  for (const [rel, body] of Object.entries(files)) G.write(dir, rel, body);
  G.quiet(dir, ["add", "-A"]);
  G.commitQuiet(dir, "main moves on");
}

const resolveSeed = (dir) => {
  G.write(dir, "seed.txt", "resolved\n");
  G.quiet(dir, ["add", "seed.txt"]);
};

test("M1-merge-no-commit-then-commit-drops-only-the-gitlink", () => {
  const dir = branchWithGitlink(G.repo("m1"), "side", { files: { "side.txt": "side\n" } });
  G.quiet(dir, ["merge", "-q", "--no-commit", "--no-ff", "side"]);
  assert.strictEqual(G.indexMode(dir, WT), "160000", "fixture: the merge staged the gitlink");
  const r = G.commit(dir);
  assert.strictEqual(r.status, 0, show(r));
  assert.strictEqual(G.parents(dir), 2, "a merge commit");
  assert.ok(G.headHas(dir, "side.txt"), "the other incoming file is kept");
  assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
  assert.strictEqual(G.indexMode(dir, WT), null);
});

test("M2-a-resolved-merge-conflict-commit-drops-the-gitlink", () => {
  const dir = branchWithGitlink(G.repo("m2"), "side", { files: { "side.txt": "side\n" }, seed: "side\n" });
  mainChanges(dir, { "seed.txt": "main\n" });
  const m = G.quiet(dir, ["merge", "-q", "side"], { allowFail: true });
  assert.notStrictEqual(m.status, 0, "fixture: the merge conflicts");
  resolveSeed(dir);
  const r = G.commit(dir);
  assert.strictEqual(r.status, 0, show(r));
  assert.strictEqual(G.parents(dir), 2);
  assert.ok(G.headHas(dir, "side.txt"));
  assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
});

test("M3-cherry-pick-continue-after-a-conflict-drops-the-gitlink", () => {
  const dir = branchWithGitlink(G.repo("m3"), "side", { files: { "side.txt": "side\n" }, seed: "side\n" });
  mainChanges(dir, { "seed.txt": "main\n" });
  const c = G.quiet(dir, ["cherry-pick", "side"], { allowFail: true });
  assert.notStrictEqual(c.status, 0, "fixture: the cherry-pick conflicts");
  resolveSeed(dir);
  const r = G.hooked(dir, ["cherry-pick", "--continue"]);
  assert.strictEqual(r.status, 0, show(r));
  assert.ok(G.headHas(dir, "side.txt"));
  assert.ok(!G.headHas(dir, WT), `HEAD has no gitlink\n${show(r)}`);
});

test("M4-a-merge-bringing-only-the-gitlink-blocks-once-then-commits-without-it", () => {
  const dir = branchWithGitlink(G.repo("m4"), "side");
  G.quiet(dir, ["merge", "-q", "--no-commit", "--no-ff", "side"]);
  const before = G.head(dir);
  const r = G.commit(dir);
  assert.notStrictEqual(r.status, 0, `blocked\n${show(r)}`);
  assert.strictEqual(G.head(dir), before);
  assert.strictEqual(G.indexMode(dir, WT), null, "the plain commit's real index lost the gitlink");
  assert.ok(r.stderr.includes("--no-verify"), show(r));
  const again = G.commit(dir);
  assert.strictEqual(again.status, 0, show(again));
  assert.deepStrictEqual(about(again, WT), [], show(again));
  assert.strictEqual(G.parents(dir), 2, "the retry makes the merge commit");
  assert.ok(!G.headHas(dir, WT), "its tree has no gitlink");
});

// M5-M8: git commits these without running pre-commit, so the gitlink lands in HEAD.
function notReached(r, dir) {
  assert.strictEqual(r.status, 0, show(r));
  assert.deepStrictEqual(r.markers, [], `pre-commit did not run\n${show(r)}`);
  assert.ok(G.headHas(dir, WT), "the gitlink is in HEAD");
}

test("M5-merge-no-ff-is-not-reached", () => {
  const dir = branchWithGitlink(G.repo("m5"), "side", { files: { "side.txt": "side\n" } });
  notReached(G.hooked(dir, ["merge", "--no-ff", "--no-edit", "side"]), dir);
  assert.strictEqual(G.parents(dir), 2);
});

test("M6-cherry-pick-is-not-reached", () => {
  const dir = branchWithGitlink(G.repo("m6"), "side", { files: { "side.txt": "side\n" } });
  mainChanges(dir, { "main.txt": "main\n" });
  notReached(G.hooked(dir, ["cherry-pick", "side"]), dir);
});

test("M7-rebase-pick-is-not-reached", () => {
  const dir = branchWithGitlink(G.repo("m7"), "topic", { files: { "topic.txt": "topic\n" } });
  mainChanges(dir, { "main.txt": "main\n" });
  G.quiet(dir, ["checkout", "-q", "topic"]);
  notReached(G.hooked(dir, ["rebase", "main"]), dir);
  assert.ok(G.headHas(dir, "main.txt") && G.headHas(dir, "topic.txt"), "fixture: the pick was replayed onto main");
});

test("M8-rebase-continue-is-not-reached", () => {
  const dir = branchWithGitlink(G.repo("m8"), "topic", { files: { "topic.txt": "topic\n" }, seed: "topic\n" });
  mainChanges(dir, { "seed.txt": "main\n" });
  G.quiet(dir, ["checkout", "-q", "topic"]);
  const rb = G.quiet(dir, ["rebase", "main"], { allowFail: true });
  assert.notStrictEqual(rb.status, 0, "fixture: the rebase stops on a conflict");
  resolveSeed(dir);
  notReached(G.hooked(dir, ["rebase", "--continue"]), dir);
  assert.ok(G.headHas(dir, "topic.txt"), "fixture: the pick was replayed");
});
