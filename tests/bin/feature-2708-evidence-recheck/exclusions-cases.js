"use strict";
// exclusions.js cases of tests/bin/feature-2708-evidence-recheck.js (#2708).

const assert = require("node:assert");
const { test } = require("node:test");
const { REPO, NOW, api, answer, issue } = require("./fixtures");

const MODULE = "bin/sweep-issues/exclusions.js";
const HOUR = 3600 * 1000;
const at = (ms) => new Date(ms).toISOString();

const closingRef = (number, repo = REPO) => {
  const [login, name] = repo.split("/");
  return { number, repository: { name, owner: { login } }, url: `https://github.com/${repo}/issues/${number}` };
};
const openPr = (number, over = {}) => ({ number, title: "t", body: "", headRefName: "topic", closingIssuesReferences: [], ...over });

function loaded(F, over = {}) {
  const w = F.world(over);
  const out = api(MODULE, "loadExclusions")({ repo: REPO, repoRoot: F.dir }, w.io);
  return { w, out };
}

function exclusionOfChecks(F) {
  const tree = (branch) => `worktree ${F.dir}\nHEAD ${F.sha.head}\nbranch refs/heads/main\n\n`
    + `worktree ${F.dir}-x\nHEAD ${F.sha.head}\ndetached\n\nworktree ${F.dir}-y\nHEAD ${F.sha.head}\nbranch refs/heads/${branch}\n`;
  const cases = [
    { name: "a worktree on the issue's branch", number: 7, world: { worktrees: tree("fix/7-some-slug") }, kind: "worktree", cause: "fix/7-some-slug" },
    { name: "a worktree of a longer number", number: 7, world: { worktrees: tree("fix/71-some-slug") }, kind: null },
    { name: "a release branch is not an issue number", number: 2026, world: { worktrees: tree("release/2026") }, kind: null },
    { name: "a number later in the branch name", number: 2411, world: { worktrees: tree("feature/pin-2411-argv") }, kind: null },
    { name: "an open PR that closes the issue", number: 7, prs: [openPr(301, { closingIssuesReferences: [closingRef(7)] })], kind: "open-pr", cause: "#301" },
    { name: "the closing reference differs in letter case", number: 7, prs: [openPr(301, { closingIssuesReferences: [closingRef(7, "Octo/Demo")] })], kind: "open-pr", cause: "#301" },
    { name: "the closing reference is of another repo", number: 7, prs: [openPr(301, { closingIssuesReferences: [closingRef(7, "octo/other")] })], kind: null },
    { name: "an open PR names it in the title", number: 7, prs: [openPr(302, { title: "fix(#7): x" })], kind: "open-pr", cause: "#302" },
    { name: "an open PR names it in the body", number: 7, prs: [openPr(303, { body: `part of ${REPO}#7.` })], kind: "open-pr", cause: "#303" },
    { name: "an open PR is on the issue's branch", number: 7, prs: [openPr(304, { headRefName: "docs/7-x" })], kind: "open-pr", cause: "#304" },
    { name: "an open PR names the number of another repo", number: 7, prs: [openPr(305, { body: "see octo/other#7" })], kind: null },
    { name: "an open PR names a longer number", number: 7, prs: [openPr(306, { title: "fix(#71): x" })], kind: null },
    { name: "opened less than 72 hours ago", number: 7, createdAt: at(NOW - 72 * HOUR + 60000), kind: "recent", cause: at(NOW - 72 * HOUR + 60000) },
    { name: "opened exactly 72 hours ago", number: 7, createdAt: at(NOW - 72 * HOUR), kind: "recent", cause: at(NOW - 72 * HOUR) },
    { name: "opened more than 72 hours ago", number: 7, createdAt: at(NOW - 72 * HOUR - 60000), kind: null },
  ];
  for (const { name, number, world: over, prs, createdAt, kind, cause } of cases) {
    test(`exclusionOf: ${name}`, () => {
      const { w, out } = loaded(F, { ...over, openPrs: prs || [] });
      assert.strictEqual(out.ok, true, `${name}: the lists load (reason: ${out.reason})`);
      const got = api(MODULE, "exclusionOf")(issue(number, createdAt ? { createdAt } : {}), out, w.io);
      if (kind === null) return assert.strictEqual(got, null, `${name}: not excluded`);
      assert.ok(got, `${name}: excluded`);
      assert.strictEqual(got.kind, kind, `${name}: kind`);
      if (kind === "recent") return assert.strictEqual(Date.parse(got.cause), Date.parse(cause), `${name}: cause`);
      return assert.strictEqual(got.cause, cause, `${name}: cause`);
    });
  }
}

function loadExclusionsChecks(F) {
  const many = (n) => Array.from({ length: n }, (_, i) => openPr(1000 + i));
  const cases = [
    { name: "both lists and the board answer", world: {}, ok: true, board: true },
    { name: "999 open PRs are below the limit", world: { openPrs: many(999) }, ok: true, board: true },
    { name: "no board", world: { board: false }, ok: true, board: false },
    { name: "the worktree list fails", world: { fail: { worktree: true } }, ok: false, reason: "worktree-list-failed" },
    { name: "the PR list fails", world: { fail: { "pr-list": true } }, ok: false, reason: "pr-list-failed" },
    { name: "the PR list times out", world: { fail: { "pr-list": "timeout" } }, ok: false, reason: "pr-list-failed" },
    { name: "the PR list is not JSON", world: { prListText: "<html>" }, ok: false, reason: "pr-list-failed" },
    { name: "1000 open PRs reach the limit", world: { openPrs: many(1000) }, ok: false, reason: "pr-list-limit" },
  ];
  for (const { name, world: over, ok, reason, board } of cases) {
    test(`loadExclusions: ${name}`, () => {
      const { w, out } = loaded(F, over);
      assert.strictEqual(out.ok, ok, `${name}: ok (reason: ${out.reason})`);
      if (!ok) assert.strictEqual(out.reason, reason, `${name}: reason`);
      else assert.strictEqual(out.boardAvailable, board, `${name}: boardAvailable`);
      assert.deepStrictEqual(w.writes, [], `${name}: nothing is written`);
    });
  }
  test("loadExclusions: the open PRs are listed once, with a limit of 1000", () => {
    const { w } = loaded(F);
    const lists = w.calls.filter((c) => c.cmd === "gh" && c.args[0] === "pr" && c.args[1] === "list");
    assert.strictEqual(lists.length, 1, "one gh pr list");
    assert.match(lists[0].text, /--limit[ =]1000/, "limit");
    assert.match(lists[0].text, /--state[ =]open/, "state");
  });
}

function checkWipChecks(F) {
  const run = (over, boardAvailable) => {
    const w = F.world(over);
    const got = api(MODULE, "checkWip")([7, 42], { repo: REPO, repoRoot: F.dir, boardAvailable }, w.io);
    return { w, got };
  };
  const cases = [
    { name: "worked on by this session", wip: answer(0, "same\n"), kind: "wip" },
    { name: "worked on by another session", wip: answer(0, "other\n"), kind: "wip" },
    { name: "not worked on", wip: answer(0, "none\n"), kind: null },
    { name: "the check fails", wip: answer(1, "", "gh failed"), kind: "check-failed" },
    { name: "the check fails after printing none", wip: answer(1, "none\n"), kind: "check-failed" },
    { name: "the check exits 0 and says nothing", wip: answer(0, ""), kind: "check-failed" },
  ];
  for (const { name, wip, kind } of cases) {
    test(`checkWip: ${name}`, () => {
      const { w, got } = run({ wip }, true);
      assert.deepStrictEqual([...got.keys()].sort((a, b) => a - b), [7, 42], `${name}: a row for every number`);
      assert.strictEqual(got.get(7) && got.get(7).kind, kind, `${name}: kind`);
      assert.strictEqual(w.ran(/wip-state\.sh.*\bcheck\b/), 2, `${name}: one check per number`);
    });
  }
  test("checkWip: without a board the check is not called and nothing is excluded", () => {
    const { w, got } = run({ wip: answer(0, "other\n") }, false);
    assert.deepStrictEqual([got.get(7), got.get(42)], [null, null]);
    assert.strictEqual(w.ran(/wip-state\.sh/), 0);
  });
}

module.exports = { exclusionOfChecks, loadExclusionsChecks, checkWipChecks };
