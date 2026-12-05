"use strict";
// Tests: hooks/enforce-worktree/session-scope.js
// Tags: fix-3236, enforce-worktree, additional-repos, real-git, TL2, scope:common
// In-process session-scope cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js: a
// recording resolver stands in for git.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

const { recordingResolver, withScopeEnv, U } = C;

function narrowedSkipsNone() {
  const { getNarrowedSessionRoots } = require(F.rel(C.SCOPE));
  withScopeEnv(() => {
    const stub = recordingResolver();
    const roots = getNarrowedSessionRoots(stub);
    assert.equal(roots.size, 0, "trustFs:false adds nothing the resolver did not return");
    for (const d of ["repo", "wt", "undec"]) assert.ok(stub.calls.includes(d), `${d} goes to the resolver`);
    for (const d of ["none-a", "none-b"]) assert.ok(!stub.calls.includes(d), `${d} never reaches the resolver`);
  });
}

function discoveryEnvDisablesProbe() {
  const { getNarrowedSessionRoots } = require(F.rel(C.SCOPE));
  withScopeEnv(() => C.withEnv({ GIT_CEILING_DIRECTORIES: H.fwd(C.BASE) }, () => {
    const stub = recordingResolver();
    getNarrowedSessionRoots(stub);
    for (const d of C.SCOPE_SUBDIRS) assert.ok(stub.calls.includes(d), `${d} goes to the resolver`);
  }));
}

function sessionRootsTrustFs() {
  const addAdditionalRepoRoots = F.need(C.SCOPE, "addAdditionalRepoRoots");
  withScopeEnv(() => {
    const stub = recordingResolver();
    const roots = new Set();
    addAdditionalRepoRoots(roots, stub, { trustFs: true });
    const has = (d) => [...roots].some((r) => F.samePath(r, fs.realpathSync.native(path.join(U, d))));
    assert.ok(has("repo") && has("wt"), `repo subdirs added from the fs: ${[...roots].join(", ")}`);
    for (const d of ["repo", "wt", "none-a", "none-b"]) assert.ok(!stub.calls.includes(d), `${d} never reaches the resolver`);
    assert.ok(stub.calls.includes("undec"), "undecidable goes to the resolver");
  });
}

// An undecidable subdirectory is decided by the resolver alone: whatever root it returns is added,
// under both trustFs settings.
const UNDEC_ROOT = "resolver-root-for-undec";
function undecidableRootFromResolver() {
  const { getNarrowedSessionRoots, addAdditionalRepoRoots } = require(F.rel(C.SCOPE));
  withScopeEnv(() => {
    const narrowed = getNarrowedSessionRoots(recordingResolver({ undec: UNDEC_ROOT }));
    assert.ok(narrowed.has(UNDEC_ROOT), `trustFs:false: ${[...narrowed].join(", ")}`);
    const trusted = new Set();
    const stub = recordingResolver({ undec: UNDEC_ROOT });
    addAdditionalRepoRoots(trusted, stub, { trustFs: true });
    assert.ok(trusted.has(UNDEC_ROOT), `trustFs:true: ${[...trusted].join(", ")}`);
    assert.ok(stub.calls.includes("undec"), "trustFs:true asked the resolver about undec");
  });
}

// With a discovery variable set, the probe decides nothing: under trustFs:true too, every
// subdirectory goes to the resolver and no repo root is added from the file system.
function discoveryEnvDisablesProbeUnderTrustFs() {
  const addAdditionalRepoRoots = F.need(C.SCOPE, "addAdditionalRepoRoots");
  withScopeEnv(() => C.withEnv({ GIT_CEILING_DIRECTORIES: H.fwd(C.BASE) }, () => {
    const stub = recordingResolver();
    const roots = new Set();
    addAdditionalRepoRoots(roots, stub, { trustFs: true });
    for (const d of C.SCOPE_SUBDIRS) assert.ok(stub.calls.includes(d), `${d} goes to the resolver`);
    assert.equal(roots.size, 0, `nothing added from the fs: ${[...roots].join(", ")}`);
  }));
}

function lazyRootsComputeOnce() {
  const createLazySessionRoots = F.need(C.SCOPE, "createLazySessionRoots");
  const cp = require("node:child_process");
  const orig = cp.spawnSync;
  let spawns = 0;
  cp.spawnSync = function counted(...a) { spawns += 1; return orig.apply(this, a); };
  try {
    withScopeEnv(() => {
      const lazy = createLazySessionRoots();
      const get = typeof lazy === "function" ? lazy : () => lazy.get();
      assert.equal(spawns, 0, "creating the getter starts no process");
      const first = get();
      const afterFirst = spawns;
      assert.ok(afterFirst > 0, "the first call resolves the roots");
      const second = get();
      assert.equal(spawns, afterFirst, "the second call starts no process");
      assert.equal(second, first, "the second call returns the memoized roots");
    });
  } finally {
    cp.spawnSync = orig;
  }
}

module.exports = {
  narrowedSkipsNone, discoveryEnvDisablesProbe, sessionRootsTrustFs, undecidableRootFromResolver,
  discoveryEnvDisablesProbeUnderTrustFs, lazyRootsComputeOnce,
};
