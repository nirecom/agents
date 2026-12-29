"use strict";
// Setup shared by tests/hooks/feature-3193-merge-incoming-freshness*.js: pins the state and plans dirs and
// DEFAULT_BRANCHES, then returns the readers of the verify side and the fixture as one object. Each entry calls it
// once, before any case; the entries are split so that each stays inside the per-file time budget.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { isolate } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");

// entry: the runner functions of the calling entry (test, and the case markers where a group file writes them).
module.exports = function setup(entry) {
  delete process.env.CLAUDE_CODE_SESSION_ID;
  const restore = isolate();
  const savedBranches = process.env.DEFAULT_BRANCHES;
  process.env.DEFAULT_BRANCHES = "main";
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3193-merge-"));
  after(() => {
    restore();
    if (savedBranches === undefined) delete process.env.DEFAULT_BRANCHES;
    else process.env.DEFAULT_BRANCHES = savedBranches;
    fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const { world, body, incomingList, INCOMING } = require("./fixture");
  const mergeIncoming = require(path.join(ROOT, "hooks", "lib", "merge-incoming.js"));
  const { checkReviewTests } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-checker.js"));
  const { reopenReviewTestsAfterWriteCode } = require(path.join(ROOT, "hooks", "workflow-state", "review-tests-reopen.js"));

  const gate = (fx, rec) => checkReviewTests("review_tests", { status: "complete", review_scope_manifest: rec },
    { docsOnly: false, writeTestsEvidenceBypassed: false, repoDir: fx.repo, sessionId: fx.sid });
  const reopen = (fx) => reopenReviewTestsAfterWriteCode(fx.sid, fx.repo, "sentinel");
  const mergeMain = (fx) => fx.git("merge", "--no-commit", "--no-ff", "-q", "origin/main");
  const commitMerge = (fx) => fx.git("commit", "-q", "--no-edit");
  const assertStale = (fx, rec, stage) => {
    const g = gate(fx, rec);
    assert.strictEqual(g.action, "block", `${stage}: ${JSON.stringify(g)}`);
    assert.strictEqual(g.reason, "stale-fingerprint", `${stage}: ${JSON.stringify(g)}`);
    return g;
  };
  return { ...entry, ROOT, TMP, world, body, gate, reopen, assertStale, mergeIncoming, incomingList, INCOMING, mergeMain, commitMerge };
};
