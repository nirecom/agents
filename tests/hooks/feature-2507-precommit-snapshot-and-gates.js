"use strict";
// Tests: hooks/pre-commit.d/snapshot.js, hooks/pre-commit.d/checks/agents-repo-gates.js
// Tags: TL1, pre-commit, pre-commit-node, snapshot, real-git, scope:issue-specific, fail-closed
// #2507: the staged and HEAD side reads of the pre-commit body, every way they fail closed, and the
// agents-repo gates, which judge the content the snapshot hands them.
// Split from feature-2507-precommit-node.js by run time; the cases live in that file's directory.
// TL3 gap: no case here runs a real `git commit`; feature-2507-precommit-commit-flow.js does.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeFixtures } = require("./feature-2507-precommit-node/fixtures");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2507-precommit-snapshot-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const F = makeFixtures(TMP, gitInit);
const snap = require("./feature-2507-precommit-node/snapshot-context-cases");
const snapErr = require("./feature-2507-precommit-node/snapshot-spawn-error-cases");
const gates = require("./feature-2507-precommit-node/gate-cases");
const gateStaged = require("./feature-2507-precommit-node/gate-staged-cases");

caseBegin("snapshot-head-batch-read", "hooks/pre-commit.d/snapshot.js");
snap.headBatchRead(F);
caseEnd();

caseBegin("snapshot-blob-read-fails-closed", "hooks/pre-commit.d/snapshot.js");
snap.blobReadFailsClosed(F);
caseEnd();

caseBegin("snapshot-cat-file-spawn-error-fails-closed", "hooks/pre-commit.d/snapshot.js");
snapErr.catFileSpawnError(F);
caseEnd();

caseBegin("snapshot-missing-blob-blocks-outbound-scan", "hooks/pre-commit.d/snapshot.js");
snap.missingBlobBlocksOutboundScan(F);
caseEnd();

caseBegin("check-agents-repo-gates", "hooks/pre-commit.d/checks/agents-repo-gates.js");
gates.agentsRepoGates(F);
caseEnd();

caseBegin("check-agents-repo-gates-staged-reads", "hooks/pre-commit.d/checks/agents-repo-gates.js");
gateStaged.gateStagedReads(F);
caseEnd();
