"use strict";
// Tests: bin/workflow/lib/release-part/session.js
// Tags: feature-2581, release-part, forge, scope:issue-specific, TL2, pwsh-not-required
// #2581: what the release-part commands share: the PR reads, the declared state and the main commit.
// git and the repos are real; gh and glab are answered by a stubbed spawnSync, so no shim on PATH is needed.
// TL3 gap (what this test does NOT catch): the JSON shape a real gh or glab answers with.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
require("../lib/temp-home");

const assert = require("node:assert");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const P = require("../lib/release-part-fixture");

const { F } = P;
const restore = isolate();
for (const name of ["DEFAULT_BRANCHES", "GITLAB_HOSTNAME", "GITLAB_SSH_HOSTNAME"]) delete process.env[name];
const TMP = F.makeBase("release-part-session-");
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// Replaced before session.js is loaded, because it takes spawnSync out of the module at load time.
const realSpawnSync = childProcess.spawnSync;
const forge = { answer: null, calls: [] };
childProcess.spawnSync = (cmd, args, opts) => {
  const name = path.basename(String(cmd)).replace(/\.exe$/i, "");
  // Local git, which forge-kind.js starts through bash; its one-second limit is lifted so a loaded host cannot change the result.
  if (name === "git" || (name === "bash" && args.includes("get-url"))) return realSpawnSync(cmd, args, { ...opts, timeout: 60000 });
  if (name !== "gh" && name !== "glab") throw new Error(`unexpected spawn: ${cmd}`);
  forge.calls.push([name, ...args]);
  return { status: 0, stdout: "", stderr: "", ...forge.answer };
};
const S = require(F.rel("bin/workflow/lib/release-part/session.js"));

function repo(name, origin) {
  const dir = F.makeRepo(path.join(TMP, name));
  if (origin) F.git(["-C", dir, "remote", "add", "origin", origin]);
  return dir;
}
const GITHUB = repo("github", "https://github.com/example/widget.git");
const GITLAB = repo("gitlab", "https://gitlab.com/example/widget.git");
const OTHER = repo("other", "https://forge.example.com/example/widget.git");
const NONE = repo("none");

// answering(answer, fn) -> what fn returned and the forge commands it ran.
function answering(answer, fn) {
  forge.answer = answer;
  forge.calls = [];
  return { value: fn(), calls: forge.calls };
}
const json = (data) => ({ stdout: JSON.stringify(data) });
function refusal(fn) {
  try {
    fn();
  } catch (e) {
    return e.message;
  }
  return assert.fail("not refused");
}
const refusedPr = (cwd, answer) => answering(answer, () => refusal(() => S.mergedPr(cwd, "102"))).value;

const UNREADABLE = [
  ["exit 1", { status: 1, stderr: "HTTP 502\nmore detail\n" }, "HTTP 502"],
  ["valid JSON from a failing command", { status: 1, stdout: "[]" }, "did not answer"],
  ["not installed", { status: null, stdout: null, stderr: null, error: new Error("ENOENT") }, "did not answer"],
  ["not JSON", { stdout: "<html>" }, "did not answer"],
  ["empty answer", { stdout: "" }, "did not answer"],
];

const GH_PR = {
  number: 102, title: "part 2", url: "https://github.com/example/widget/pull/102", state: "MERGED",
  headRefName: "feature/fixture-2", mergedAt: "2026-01-01T00:00:00Z", mergeCommit: { oid: P.sha("b") },
};
const GL_MR = {
  iid: 102, id: 9001, title: "part 2", web_url: "https://gitlab.com/example/widget/-/merge_requests/102", state: "merged",
  source_branch: "feature/fixture-2", merge_commit_sha: P.sha("b"), squash_commit_sha: P.sha("c"), sha: P.sha("d"),
};
const FIELDS = { PR_NUMBER: "102", PR_TITLE: "part 2", PR_STATE: "MERGED", BRANCH: "feature/fixture-2", WORKTREE_PATH: "", NOTES_BACKUP_PATH: "" };

caseBegin("merged-pr-refuses-a-pr-that-is-not-merged", "bin/workflow/lib/release-part/session.js");
test("merged-pr-refuses-a-pr-that-is-not-merged", () => {
  // The sha is present in every row, so only the state can refuse it.
  for (const [cwd, pr] of [
    [GITHUB, { ...GH_PR, state: "OPEN" }], [GITHUB, { ...GH_PR, state: "CLOSED" }],
    [GITLAB, { ...GL_MR, state: "opened" }], [GITLAB, { ...GL_MR, state: "closed" }],
  ]) assert.strictEqual(refusedPr(cwd, json(pr)), "PR 102 is not merged", pr.state);
});
caseEnd();

caseBegin("merged-pr-refuses-a-merged-pr-without-a-commit", "bin/workflow/lib/release-part/session.js");
test("merged-pr-refuses-a-merged-pr-without-a-commit", () => {
  for (const [cwd, pr] of [
    [GITHUB, { ...GH_PR, mergeCommit: null }], [GITHUB, { ...GH_PR, mergeCommit: {} }],
    [GITLAB, { ...GL_MR, merge_commit_sha: null, squash_commit_sha: null, sha: null }],
  ]) assert.strictEqual(refusedPr(cwd, json(pr)), "PR 102 is not merged");
});
caseEnd();

caseBegin("merged-pr-refuses-an-unreadable-forge", "bin/workflow/lib/release-part/session.js");
test("merged-pr-refuses-an-unreadable-forge", () => {
  for (const [name, answer, why] of UNREADABLE) {
    for (const [cwd, tool] of [[GITHUB, "gh"], [GITLAB, "glab"]]) {
      const message = refusedPr(cwd, answer);
      assert.match(message, /^PR 102 cannot be read /, name);
      assert.ok(message.includes(`${tool} did not answer`) && message.includes(why), `${name}: ${message}`);
      assert.ok(!message.includes("more detail"), "only the first line of stderr is shown");
    }
  }
  for (const cwd of [OTHER, NONE]) {
    const r = answering(json(GH_PR), () => refusal(() => S.mergedPr(cwd, "102")));
    assert.match(r.value, /^PR 102 cannot be read \(origin is neither GitHub nor GitLab\)/);
    assert.deepStrictEqual(r.calls, [], "no forge is asked");
  }
});
caseEnd();

caseBegin("merged-pr-maps-the-github-fields", "bin/workflow/lib/release-part/session.js");
test("merged-pr-maps-the-github-fields", () => {
  const r = answering(json(GH_PR), () => S.mergedPr(GITHUB, "102"));
  assert.deepStrictEqual(r.value, { ...FIELDS, PR_URL: GH_PR.url, MERGE_SHA: P.sha("b") });
  assert.strictEqual(r.calls.length, 1);
  assert.deepStrictEqual(r.calls[0].slice(0, 4), ["gh", "pr", "view", "102"]);
  // gh answers only the fields it is asked for.
  const asked = r.calls[0][r.calls[0].indexOf("--json") + 1].split(",");
  for (const f of ["number", "title", "url", "state", "headRefName", "mergeCommit"]) assert.ok(asked.includes(f), f);
});
caseEnd();

caseBegin("merged-pr-maps-the-gitlab-fields", "bin/workflow/lib/release-part/session.js");
test("merged-pr-maps-the-gitlab-fields", () => {
  for (const [over, sha] of [
    [{}, P.sha("b")],
    [{ merge_commit_sha: null }, P.sha("c")],
    [{ merge_commit_sha: null, squash_commit_sha: null }, P.sha("d")],
  ]) {
    const r = answering(json({ ...GL_MR, ...over }), () => S.mergedPr(GITLAB, "102"));
    assert.deepStrictEqual(r.value, { ...FIELDS, PR_URL: GL_MR.web_url, MERGE_SHA: sha });
    assert.deepStrictEqual(r.calls, [["glab", "mr", "view", "102", "--output", "json"]]);
  }
});
caseEnd();

caseBegin("open-pr-tells-none-from-unreadable", "bin/workflow/lib/release-part/session.js");
test("open-pr-tells-none-from-unreadable", () => {
  const branch = "feature/fixture-2";
  for (const [cwd, tool, flag] of [[GITHUB, "gh", "--head"], [GITLAB, "glab", "--source-branch"]]) {
    for (const [list, open] of [[[], false], [[{ number: 102 }], true]]) {
      const r = answering(json(list), () => S.openPrOf(cwd, branch));
      assert.deepStrictEqual(r.value, { ok: true, open }, tool);
      assert.strictEqual(r.calls.length, 1);
      const [argv] = r.calls;
      assert.deepStrictEqual([argv[0], argv[argv.indexOf(flag) + 1]], [tool, branch]);
    }
    for (const [name, answer, why] of UNREADABLE) {
      const { value } = answering(answer, () => S.openPrOf(cwd, branch));
      assert.strictEqual(value.ok, false, name);
      assert.ok(!("open" in value), name);
      assert.ok(value.why.includes(`${tool} did not answer`) && value.why.includes(why), `${name}: ${value.why}`);
    }
  }
  const other = answering(json([]), () => S.openPrOf(OTHER, branch));
  assert.deepStrictEqual(other, { value: { ok: false, why: "origin is neither GitHub nor GitLab" }, calls: [] });
});
caseEnd();

caseBegin("declared-needs-a-session-with-release-parts", "bin/workflow/lib/release-part/session.js");
test("declared-needs-a-session-with-release-parts", () => {
  assert.strictEqual(refusal(() => S.declared("session-missing")), "session session-missing has no state");
  const plain = P.session("session-plain", { cwd: GITHUB });
  assert.match(refusal(() => S.declared(plain)), /^the session declares no release parts/);
  const split = P.session("session-split", { cwd: GITHUB, parts: P.PARTS });
  const { state, view } = S.declared(split);
  assert.strictEqual(state.session_id, split);
  assert.deepStrictEqual([view.current, view.total], [1, P.PARTS.length]);
  // A split that ended before any release has a total of 0 and is still a declared one.
  P.append(split, P.ended(0));
  const ended = S.declared(split).view;
  assert.deepStrictEqual([ended.total, Boolean(ended.ended)], [0, true]);
});
caseEnd();

caseBegin("main-commit-is-the-default-branch-of-origin", "bin/workflow/lib/release-part/session.js");
test("main-commit-is-the-default-branch-of-origin", () => {
  const dir = repo("main-commit", "https://github.com/example/widget.git");
  const at = (ref) => F.git(["-C", dir, "rev-parse", ref]).trim();
  const commit = (m) => { F.git(["-C", dir, "commit", "-q", "--no-verify", "--allow-empty", "-m", m]); return at("HEAD"); };
  // No remote-tracking ref and no local main or master.
  F.git(["-C", dir, "branch", "-m", "feature/fixture"]);
  assert.match(refusal(() => S.mainCommit(dir)), /^origin's default branch is unreadable/);
  const first = at("HEAD");
  const second = commit("second");
  commit("third");
  F.git(["-C", dir, "update-ref", "refs/remotes/origin/main", first]);
  assert.strictEqual(S.mainCommit(dir), first);
  // origin/HEAD wins over the conventional names.
  F.git(["-C", dir, "update-ref", "refs/remotes/origin/trunk", second]);
  F.git(["-C", dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
  assert.strictEqual(S.mainCommit(dir), second);
});
caseEnd();
