"use strict";
// Tests: hooks/pre-commit.d/registry.js, hooks/pre-commit.d/orchestrator.js, hooks/pre-commit.d/output.js, hooks/pre-commit.d/context.js, hooks/pre-commit.d/main.js, hooks/pre-commit.d/checks/repo-visibility.js
// Tags: TL1, pre-commit, pre-commit-node, registry, orchestrator, snapshot, repo-identity, real-git, section-markers, scope:issue-specific, fail-closed
// #2507: the pre-commit body moves from bash into one Node process (hooks/pre-commit.d). These
// cases pin the registry declarations (D2), the orchestrator contract, the repo identity (D3), the
// visibility probe and the entry. The cases live in tests/hooks/feature-2507-precommit-node/*.js.
// Siblings with the same fixture, split by run time: feature-2507-precommit-snapshot-and-gates.js and
// -checks.js. A real `git commit` is made in -commit-flow.js.
// TL3 gap: the warn-only "[y/N]" prompt reads from /dev/tty and needs a real terminal, so a human
// `git commit` run is the one end-to-end check.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeFixtures } = require("./feature-2507-precommit-node/fixtures");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2507-precommit-node-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const F = makeFixtures(TMP, gitInit);
const reg = require("./feature-2507-precommit-node/registry-cases");
const orch = require("./feature-2507-precommit-node/orchestrator-cases");
const snap = require("./feature-2507-precommit-node/snapshot-context-cases");
const vm = require("./feature-2507-precommit-node/visibility-main-cases");

caseBegin("registry-required-declarations", "hooks/pre-commit.d/registry.js");
reg.requiredDeclarations(F);
caseEnd();

caseBegin("registry-marker-order-and-gate-names", "hooks/pre-commit.d/registry.js");
reg.markerOrder(F);
caseEnd();

caseBegin("registry-visibility-order-and-read-source", "hooks/pre-commit.d/registry.js");
reg.visibilityAndReadSource(F);
caseEnd();

caseBegin("orchestrator-fail-mode-mapping", "hooks/pre-commit.d/orchestrator.js");
orch.failModeMapping(F);
caseEnd();

caseBegin("orchestrator-snapshot-rebuild-after-index-change", "hooks/pre-commit.d/orchestrator.js");
orch.snapshotRebuild(F);
caseEnd();

caseBegin("orchestrator-merge-narrowing", "hooks/pre-commit.d/orchestrator.js");
orch.mergeNarrowing(F);
caseEnd();

caseBegin("orchestrator-agents-repo-only-marker-only", "hooks/pre-commit.d/orchestrator.js");
orch.agentsRepoOnly(F);
caseEnd();

caseBegin("context-repo-identity", "hooks/pre-commit.d/context.js");
snap.repoIdentity(F);
caseEnd();

caseBegin("output-marker-before-check", "hooks/pre-commit.d/output.js");
orch.markerBeforeCheck(F);
caseEnd();

caseBegin("check-repo-visibility", "hooks/pre-commit.d/checks/repo-visibility.js");
vm.repoVisibility(F);
caseEnd();

caseBegin("main-rc-and-entry-contract", "hooks/pre-commit.d/main.js");
vm.mainEntry(F);
caseEnd();
