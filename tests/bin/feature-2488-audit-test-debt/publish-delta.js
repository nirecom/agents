"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-batch-publish.js: pr.js publishes the audit
// with trailers, a marker-only commit, the open PR's branch delta and the lease retry. The origin is a
// local bare repo with real git; the forge is an injected recorder, never a real forge.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
const ledgerLib = require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
// Assumed interface:
// - pr.publishAudit({checkoutDir, node, base, ledgerRel, head, complete, notRun, nextOf, forge, git})
//   -> {action, message, pr, pushed, diff}; nextOf(latest entries) gives the entries to write.
// - pr.readAuditMarker({git, cwd, node}) -> {head, complete, notRun} of origin/audit-test-debt/<node>'s tip, or null.

const LEDGER_REL = "tests/test-debt-ledger.tsv";
const NODE = "local";
const BRANCH = `audit-test-debt/${NODE}`;
const R0 = S.entry({ path: "tests/base.sh" });
const text = (entries) => ledgerLib.serialize(entries);
const rowsAt = (bare, ref) => ledgerLib.parse(S.sh(bare, "show", `${ref}:${LEDGER_REL}`) + "\n").map((e) => e.path).sort();
const trailer = (bare, key) => S.sh(bare, "log", "-1", `--format=%(trailers:key=${key},valueonly)`, BRANCH);

// origin({branchRows}) — a bare origin whose main holds R0; branchRows, when given, become a PR commit on
// audit-test-debt/<node> with a marker-only commit stacked on top.
function origin({ branchRows = null } = {}) {
  const bare = path.join(S.tmpDir("pub-origin"), "o.git");
  S.sh(path.dirname(bare), "init", "-q", "--bare", bare);
  S.sh(bare, "config", "core.hooksPath", "/dev/null");
  const seed = S.newRepo("pub-seed");
  const main = S.commit(seed, { [LEDGER_REL]: text([R0]) }, "init ledger");
  S.sh(seed, "push", "-q", bare, "main");
  S.sh(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  if (branchRows) {
    S.sh(seed, "checkout", "-q", "-b", BRANCH);
    S.commit(seed, { [LEDGER_REL]: text([R0].concat(branchRows)) }, "an earlier audit");
    S.sh(seed, "commit", "-q", "--allow-empty", "-m", `marker\n\nAudit-Head: ${main}\nAudit-Complete: no\nAudit-Not-Run: 1`);
    S.sh(seed, "push", "-q", bare, BRANCH);
  }
  const checkout = path.join(S.tmpDir("pub-co"), "checkout");
  S.sh(path.dirname(checkout), "clone", "-q", bare, checkout);
  S.sh(checkout, "config", "core.hooksPath", "/dev/null");
  return { bare, checkout, main };
}
function forgeRecorder(open) {
  const calls = [];
  return { calls, openPullRequestForBranch: (d, b) => { calls.push(["open", b]); return open; },
    createPullRequest: (d, req) => { calls.push(["create", req]); return { number: 99, url: "https://forge.invalid/pr/99" }; } };
}
const addRow = (p) => (latest) => latest.concat([S.entry({ path: p })]);
const publishAudit = (o, over) => S.lib("pr").publishAudit(Object.assign({ checkoutDir: o.checkout, node: NODE, base: "main",
  ledgerRel: LEDGER_REL, head: o.main, complete: true, notRun: 0, nextOf: (l) => l, forge: forgeRecorder(null),
  git: S.gitRecorder() }, over));

caseBegin("publish-marker-only", "bin/lib/audit-test-debt/pr.js");
test("publish: a ledger equal to the base gets a marker-only commit with trailers and no new PR", () => {
  const o = origin();
  const forge = forgeRecorder(null);
  const r = publishAudit(o, { forge, complete: true, notRun: 0 });
  assert.equal(r.pushed, true, JSON.stringify(r));
  assert.equal(S.sh(o.bare, "rev-parse", `${BRANCH}~1`), o.main, "the marker sits on main");
  assert.equal(S.sh(o.bare, "diff", "--name-only", o.main, BRANCH), "", "the marker changes no file");
  assert.deepEqual([trailer(o.bare, "Audit-Head"), trailer(o.bare, "Audit-Complete"), trailer(o.bare, "Audit-Not-Run")],
    [o.main, "yes", "0"]);
  assert.equal(forge.calls.filter((c) => c[0] === "create").length, 0, "no PR is created for a marker");
  S.sh(o.checkout, "fetch", "-q", "origin");
  assert.deepEqual(S.lib("pr").readAuditMarker({ git: S.realGit, cwd: o.checkout, node: NODE }),
    { head: o.main, complete: true, notRun: 0, full: null }); // #3291 D2: no generation trailers -> full null
});
test("publish: Audit-Complete no and the not-run count are written as given", () => {
  const o = origin();
  publishAudit(o, { complete: false, notRun: 7 });
  assert.deepEqual([trailer(o.bare, "Audit-Complete"), trailer(o.bare, "Audit-Not-Run")], ["no", "7"]);
});
caseEnd();

caseBegin("publish-branch-delta", "bin/lib/audit-test-debt/pr.js");
test("publish: the open PR's change under a stacked marker is kept, with this audit's own row", () => {
  const o = origin({ branchRows: [S.entry({ path: "tests/pr-row.sh" })] });
  const forge = forgeRecorder({ number: 7, url: "https://forge.invalid/pr/7" });
  const r = publishAudit(o, { forge, nextOf: addRow("tests/mine.sh") });
  assert.equal(r.pushed, true, JSON.stringify(r));
  assert.deepEqual(rowsAt(o.bare, BRANCH), ["tests/base.sh", "tests/mine.sh", "tests/pr-row.sh"]);
  assert.equal(S.sh(o.bare, "rev-parse", `${BRANCH}~1`), o.main, "the commit is rebuilt on main");
  assert.equal(forge.calls.filter((c) => c[0] === "create").length, 0, "the open PR is reused");
});
test("publish: a remaining delta makes a ledger commit, never a marker-only one", () => {
  const o = origin({ branchRows: [S.entry({ path: "tests/pr-row.sh" })] });
  publishAudit(o, { forge: forgeRecorder({ number: 7, url: "u" }) });
  assert.equal(S.sh(o.bare, "diff", "--name-only", o.main, BRANCH), LEDGER_REL);
});
caseEnd();

// racingGit(o, times) — real git; before each of the first `times` pushes another writer moves the branch.
function racingGit(o, times) {
  const rival = path.join(S.tmpDir("pub-rival"), "r");
  S.sh(path.dirname(rival), "clone", "-q", o.bare, rival);
  S.sh(rival, "config", "core.hooksPath", "/dev/null");
  let n = 0;
  const git = S.gitRecorder();
  const wrapped = (args, opts) => {
    if (args.includes("push") && n < times) {
      n += 1;
      S.sh(rival, "fetch", "-q", "origin");
      S.sh(rival, "checkout", "-q", "-B", BRANCH, `origin/${BRANCH}`);
      const cur = ledgerLib.parse(fs.readFileSync(path.join(rival, LEDGER_REL), "utf8"));
      S.commit(rival, { [LEDGER_REL]: text(cur.concat([S.entry({ path: `tests/rival${n}.sh` })])) }, `rival ${n}`);
      S.sh(rival, "push", "-q", "origin", BRANCH);
    }
    return git(args, opts);
  };
  wrapped.calls = git.calls;
  return wrapped;
}
const pushCount = (git) => git.calls.filter((c) => c.args.includes("push")).length;

caseBegin("publish-lease-retry", "bin/lib/audit-test-debt/pr.js");
test("publish: a lease rejection is retried on the rebuilt ledger, which holds the rival's row and this audit's", () => {
  const o = origin({ branchRows: [S.entry({ path: "tests/pr-row.sh" })] });
  const git = racingGit(o, 1);
  const r = publishAudit(o, { git, forge: forgeRecorder({ number: 7, url: "u" }), nextOf: addRow("tests/mine.sh") });
  assert.equal(r.pushed, true, JSON.stringify(r));
  assert.equal(pushCount(git), 2);
  assert.deepEqual(rowsAt(o.bare, BRANCH), ["tests/base.sh", "tests/mine.sh", "tests/pr-row.sh", "tests/rival1.sh"]);
});
test("publish: after PUBLISH_RETRIES rejections it stops with the diff and leaves the rival's branch", () => {
  const P = S.lib("pr");
  assert.ok(Number.isInteger(P.PUBLISH_RETRIES) && P.PUBLISH_RETRIES > 0);
  const o = origin({ branchRows: [S.entry({ path: "tests/pr-row.sh" })] });
  const git = racingGit(o, P.PUBLISH_RETRIES + 5);
  const r = publishAudit(o, { git, forge: forgeRecorder({ number: 7, url: "u" }), nextOf: addRow("tests/mine.sh") });
  assert.equal(r.pushed, false);
  assert.equal(r.action, "conflict");
  assert.ok(pushCount(git) >= P.PUBLISH_RETRIES && pushCount(git) <= P.PUBLISH_RETRIES + 1, `pushes: ${pushCount(git)}`);
  assert.ok(Array.isArray(r.diff) && r.diff.some((l) => l.includes("tests/mine.sh")), `diff: ${JSON.stringify(r.diff)}`);
  assert.ok(!rowsAt(o.bare, BRANCH).includes("tests/mine.sh"), "nothing of this audit landed");
});
caseEnd();
