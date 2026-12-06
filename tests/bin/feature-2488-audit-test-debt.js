#!/usr/bin/env node
"use strict";
// Tests: bin/audit-test-debt, bin/lib/audit-test-debt/state.js, bin/lib/audit-test-debt/lock.js, bin/lib/audit-test-debt/checkout.js, bin/lib/audit-test-debt/run.js, bin/lib/audit-test-debt/lines.js, bin/lib/audit-test-debt/judge-xfail.js, bin/lib/audit-test-debt/judge-heavy.js, bin/lib/audit-test-debt/judge-long.js, bin/lib/audit-test-debt/attribution.js, bin/lib/audit-test-debt/group.js, bin/lib/audit-test-debt/update.js, bin/lib/audit-test-debt/pr.js, bin/lib/audit-test-debt/audit.js, bin/lib/audit-test-debt/cli.js
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, run-path-normalisation, skip
// #2488 commit 3 — the test debt audit. The state-path case is here; the other cases live in the files of
// ./feature-2488-audit-test-debt/, with their markers and each module's assumed interface. For the time budget,
// the checkout/update/pr, audit and CLI cases run from the sibling entrypoints feature-2488-audit-test-debt-*.js.
// TL3 gap: a real forge PR, a real full-suite run on a real checkout, a real OS scheduler start, and concurrent
// audits on two hosts are not observed here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
// Assumed interface shared by every fragment (the plan leaves it open; I/O is injected):
// - entry = {kind, node, path, case, state, range, prs, group, flaky, value}: one ledger row; case "(file)" = file unit.
// - git = (args, {cwd}) -> {status, stdout, stderr}.
// - forge = codehost {createPullRequest(repoDir, {branch, base, title, body}), openPullRequestForBranch(repoDir, branch)}
//   -> {number, url} | null.
// - state.statePaths({cacheDir, node}) -> {root, lastOk, lastRun, durations, lock, checkout}; a node name with / \ .. or empty throws.
// - CLI: run from inside the audited repo; state under ${RUN_ALL_CACHE_DIR}/test-debt-audit/<node>/.
const S = require("./feature-2488-audit-test-debt/_shared");
const fs = require("node:fs");
const { cli, DRY, paths } = require("./feature-2488-audit-test-debt/_cli");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

caseBegin("state-paths-per-node", "bin/lib/audit-test-debt/state.js");
test("state: <cacheDir>/test-debt-audit/<node>/ holds last-ok.tsv, last-run, durations, lock, checkout; a bad node name throws", () => {
  const St = S.lib("state");
  const cache = S.tmpDir("state");
  const p = St.statePaths({ cacheDir: cache, node: "local" });
  const root = path.join(cache, "test-debt-audit", "local");
  assert.equal(path.resolve(p.root), root);
  assert.deepEqual([p.lastOk, p.lastRun, p.durations, p.lock, p.checkout].map((x) => path.relative(root, x)),
    ["last-ok.tsv", "last-run", "durations", "lock", "checkout"]);
  for (const bad of ["..", "a/b", "a\\b", ""]) assert.throws(() => St.statePaths({ cacheDir: cache, node: bad }), Error, bad);
});
caseEnd();

caseBegin("skip-stale-audit-head", "bin/lib/audit-test-debt/audit.js");
test("skip: a complete marker whose Audit-Head is not origin's current HEAD does not skip", () => {
  // run-all fails at once: the run stops right after its checkout, which keeps the case fast.
  const f = S.auditedRepo({ "tests/run-all.sh": "#!/usr/bin/env bash\nexit 3\n" });
  const old = S.sh(f.repo, "rev-parse", "origin/main");
  S.sh(f.repo, "checkout", "-q", "-b", "audit-test-debt/local");
  S.sh(f.repo, "commit", "-q", "--allow-empty", "-m", `marker\n\nAudit-Head: ${old}\nAudit-Complete: yes\nAudit-Not-Run: 0`);
  S.sh(f.repo, "push", "-q", "origin", "audit-test-debt/local");
  S.sh(f.repo, "checkout", "-q", "main");
  const now = S.commit(f.repo, {}, "move origin's HEAD past the marker");
  S.sh(f.repo, "push", "-q", "origin", "main");
  const r = cli(f, DRY);
  for (const sha of [old, now]) assert.ok(!r.out.includes(`already audited ${S.short(sha)}; nothing to do`), r.out);
  assert.ok(fs.existsSync(paths(f).checkout), `the run made its checkout: ${r.out}`);
});
caseEnd();

require("./feature-2488-audit-test-debt/attribution");
require("./feature-2488-audit-test-debt/judge-xfail");
require("./feature-2488-audit-test-debt/heavy-long");
require("./feature-2488-audit-test-debt/group-lock-run");
