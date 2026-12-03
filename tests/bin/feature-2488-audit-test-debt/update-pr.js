"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-checkout-pr.js: update.js (next ledger) and pr.js
// (branch audit-test-debt/<node>, ledger-only commit, lease push, forge PR with dedup). The origin is
// a local bare repo in a temp dir; the forge is an injected recorder, never a real forge.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface:
// - update.nextLedger(ledger, {node, xfail?, heavy?, long?}) -> {ledger sorted by (kind,node,path,case), changed};
//   a kind given replaces this node's entries of that kind, a kind left out is kept.
// - pr.publish({checkoutDir, node, base, ledgerRel, ledgerText, changed, forge, git})
//   -> {action:"none"|"no-pr-means"|"reused"|"created", message, pr}.

const HEADER = "# test-debt-ledger v1\n";
const LEDGER_REL = "tests/test-debt-ledger.tsv";
const BRANCH = "audit-test-debt/local";

caseBegin("update-next-ledger", "bin/lib/audit-test-debt/update.js");
test("update: identical verdicts -> changed=false and the same ledger", () => {
  const U = S.lib("update");
  const ledger = [S.entry({ path: "tests/a.sh" }), S.entry({ kind: "heavy", path: "tests/h.sh", value: "200" })];
  const r = U.nextLedger(ledger, { node: "local", xfail: [ledger[0]], heavy: [ledger[1]] });
  assert.equal(r.changed, false);
  assert.deepEqual(r.ledger.map(S.keyOf), ledger.map(S.keyOf));
});
test("update: a change replaces this node's entries of that kind, keeps other nodes, and sorts by (kind,node,path,case)", () => {
  const U = S.lib("update");
  const other = S.entry({ node: "ci", path: "tests/z.sh" });
  const r = U.nextLedger([S.entry({ path: "tests/old.sh" }), other],
    { node: "local", xfail: [S.entry({ path: "tests/b.sh" }), S.entry({ path: "tests/a.sh", case: "c1" })] });
  assert.equal(r.changed, true);
  assert.deepEqual(r.ledger.map(S.keyOf), [S.keyOf(other), "xfail\tlocal\ttests/a.sh\tc1", "xfail\tlocal\ttests/b.sh\t(file)"]);
});
caseEnd();

function origin() {
  const bare = path.join(S.tmpDir("origin"), "o.git");
  S.sh(path.dirname(bare), "init", "-q", "--bare", bare);
  S.sh(bare, "config", "core.hooksPath", "/dev/null");
  const seed = S.newRepo("seed");
  S.commit(seed, { [LEDGER_REL]: HEADER }, "init ledger");
  S.sh(seed, "push", "-q", bare, "main");
  S.sh(seed, "checkout", "-q", "-b", BRANCH);
  const old = S.commit(seed, { "stale.txt": "x\n" }, "an older audit commit");
  S.sh(seed, "push", "-q", bare, BRANCH);
  const checkout = path.join(S.tmpDir("co"), "checkout");
  S.sh(path.dirname(checkout), "clone", "-q", bare, checkout);
  S.sh(checkout, "config", "core.hooksPath", "/dev/null");
  fs.writeFileSync(path.join(checkout, "untracked-other.txt"), "not part of the ledger commit\n");
  return { bare, checkout, old };
}
function forgeRecorder(open, created) {
  const calls = [];
  return {
    calls,
    openPullRequestForBranch: (repoDir, branch) => { calls.push(["open", repoDir, branch]); return open; },
    createPullRequest: (repoDir, req) => { calls.push(["create", repoDir, req]); return created; },
  };
}
const LEDGER_TEXT = `${HEADER}xfail\tlocal\ttests/a.sh\t(file)\tpinned\tbaseline\t-\t-\t0\t-\n`;
const pushes = (git) => git.calls.filter((c) => c.args.includes("push"));
function noMainPush(git) {
  for (const c of pushes(git)) {
    assert.ok(!c.args.some((a) => a === "main" || /(^|:)(refs\/heads\/)?main$/.test(a)), `pushes to main: ${c.args.join(" ")}`);
  }
}
const publish = (o, forge, git, over = {}) => S.lib("pr").publish(Object.assign({ checkoutDir: o.checkout, node: "local",
  base: "main", ledgerRel: LEDGER_REL, ledgerText: LEDGER_TEXT, changed: true, forge, git }, over));

caseBegin("pr-no-diff-and-no-forge", "bin/lib/audit-test-debt/pr.js");
test("pr: no ledger diff -> no commit, no push, no forge call", () => {
  const o = origin();
  const git = S.gitRecorder();
  const forge = forgeRecorder(null, { number: 1, url: "u" });
  const r = publish(o, forge, git, { changed: false });
  assert.equal(r.action, "none");
  assert.equal(git.calls.filter((c) => c.args.includes("commit") || c.args.includes("push")).length, 0);
  assert.equal(forge.calls.length, 0);
});
test("pr: a forge without PR creation (stub) is reported as no PR creation means", () => {
  const o = origin();
  const git = S.gitRecorder();
  const r = publish(o, forgeRecorder(null, null), git);
  assert.equal(r.action, "no-pr-means");
  assert.match(String(r.message), /PR/);
  noMainPush(git);
});
caseEnd();

caseBegin("pr-lease-push-and-dedup", "bin/lib/audit-test-debt/pr.js");
test("pr: ledger-only commit on audit-test-debt/<node>, pushed with --force-with-lease=<branch>:<sha>, PR created", () => {
  const o = origin();
  const git = S.gitRecorder();
  const forge = forgeRecorder(null, { number: 9, url: "https://forge.invalid/pr/9" });
  const r = publish(o, forge, git);
  assert.equal(r.action, "created");
  const lease = pushes(git).flatMap((c) => c.args).find((a) => a.startsWith("--force-with-lease"));
  assert.equal(lease, `--force-with-lease=${BRANCH}:${o.old}`);
  noMainPush(git);
  const tip = S.sh(o.bare, "rev-parse", BRANCH);
  assert.deepEqual(S.sh(o.bare, "diff", "--name-only", `${tip}~1`, tip).split("\n"), [LEDGER_REL], "the commit holds the ledger only");
  assert.equal(S.sh(o.bare, "show", `${tip}:${LEDGER_REL}`) + "\n", LEDGER_TEXT);
  const create = forge.calls.find((c) => c[0] === "create");
  assert.deepEqual([create[2].branch, create[2].base], [BRANCH, "main"]);
  assert.equal(typeof create[2].title, "string");
});
test("pr: an open PR for the branch is reused, not created again", () => {
  const o = origin();
  const git = S.gitRecorder();
  const forge = forgeRecorder({ number: 5, url: "https://forge.invalid/pr/5" }, { number: 6, url: "x" });
  const r = publish(o, forge, git);
  assert.equal(r.action, "reused");
  assert.equal(forge.calls.filter((c) => c[0] === "create").length, 0);
  assert.deepEqual(forge.calls.filter((c) => c[0] === "open").map((c) => c[2]), [BRANCH]);
  noMainPush(git);
});
caseEnd();

// originWithoutBranch() — an origin holding main only: the first audit of a node.
function originWithoutBranch() {
  const bare = path.join(S.tmpDir("origin-new"), "o.git");
  S.sh(path.dirname(bare), "init", "-q", "--bare", bare);
  S.sh(bare, "config", "core.hooksPath", "/dev/null");
  const seed = S.newRepo("seed-new");
  const main = S.commit(seed, { [LEDGER_REL]: HEADER }, "init ledger");
  S.sh(seed, "push", "-q", bare, "main");
  S.sh(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const checkout = path.join(S.tmpDir("co-new"), "checkout");
  S.sh(path.dirname(checkout), "clone", "-q", bare, checkout);
  S.sh(checkout, "config", "core.hooksPath", "/dev/null");
  fs.writeFileSync(path.join(checkout, "untracked-other.txt"), "not part of the ledger commit\n");
  return { bare, checkout, main };
}

caseBegin("pr-creates-missing-branch", "bin/lib/audit-test-debt/pr.js");
test("pr: an origin without audit-test-debt/<node> gets the branch with one ledger-only commit on main, PR created", () => {
  const o = originWithoutBranch();
  assert.equal(S.sh(o.bare, "ls-remote", o.bare, `refs/heads/${BRANCH}`), "", "precondition: no branch yet");
  const git = S.gitRecorder();
  const forge = forgeRecorder(null, { number: 3, url: "https://forge.invalid/pr/3" });
  const r = publish(o, forge, git);
  assert.equal(r.action, "created");
  noMainPush(git);
  const tip = S.sh(o.bare, "rev-parse", `refs/heads/${BRANCH}`);
  assert.equal(S.sh(o.bare, "rev-parse", `${tip}~1`), o.main, "the branch starts from main");
  assert.deepEqual(S.sh(o.bare, "diff", "--name-only", `${tip}~1`, tip).split("\n"), [LEDGER_REL], "the commit holds the ledger only");
  assert.equal(S.sh(o.bare, "show", `${tip}:${LEDGER_REL}`) + "\n", LEDGER_TEXT);
  assert.equal(S.sh(o.bare, "rev-parse", "refs/heads/main"), o.main, "main is untouched");
  const create = forge.calls.find((c) => c[0] === "create");
  assert.deepEqual(create && [create[2].branch, create[2].base], [BRANCH, "main"]);
});
caseEnd();
