"use strict";
// Tests: hooks/enforce-worktree/subdir-repo-probe.js, hooks/enforce-worktree/session-scope.js
// Tags: fix-3236, enforce-worktree, additional-repos, TL2, scope:common
// Discovery-variable cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js: each variable
// that changes how git discovers a repository, set alone, hands every subdirectory to the resolver.

const assert = require("node:assert/strict");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

const EXPECTED = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM", "GIT_OBJECT_DIRECTORY",
];

caseBegin("discovery-env-lists-the-seven-variables-body", "hooks/enforce-worktree/subdir-repo-probe.js");
function discoveryEnvNames() {
  const list = F.need(C.PROBE, "DISCOVERY_ENV");
  assert.deepEqual([...list].sort(), [...EXPECTED].sort());
}
caseEnd();

caseBegin("each-discovery-variable-sends-every-subdir-to-the-resolver-body", "hooks/enforce-worktree/session-scope.js");
function eachDiscoveryVarDisablesProbe() {
  const addAdditionalRepoRoots = F.need(C.SCOPE, "addAdditionalRepoRoots");
  const probeSubdir = F.need(C.PROBE, "probeSubdir");
  C.scopeParent();
  const wrong = [];
  for (const name of EXPECTED) {
    C.withScopeEnv(() => C.withEnv({ [name]: H.fwd(C.BASE) }, () => {
      for (const d of C.SCOPE_SUBDIRS) {
        const k = C.kindOf(probeSubdir(path.join(C.U, d)));
        if (k !== "undecidable") wrong.push(`${name}: probe(${d}) = ${k}`);
      }
      for (const trustFs of [true, false]) {
        const stub = C.recordingResolver();
        const roots = new Set();
        addAdditionalRepoRoots(roots, stub, { trustFs });
        for (const d of C.SCOPE_SUBDIRS) {
          if (!stub.calls.includes(d)) wrong.push(`${name} trustFs=${trustFs}: ${d} skipped the resolver`);
        }
        if (roots.size !== 0) wrong.push(`${name} trustFs=${trustFs}: fs-derived roots ${[...roots].join(", ")}`);
      }
    }));
  }
  assert.deepEqual(wrong, []);
}
caseEnd();

module.exports = { discoveryEnvNames, eachDiscoveryVarDisablesProbe };
