"use strict";
// Tests: hooks/enforce-worktree.js, hooks/enforce-worktree/session-scope.js
// Tags: fix-3236, enforce-worktree, spawn-count, additional-repos, real-git, TL2, scope:common
// Spawn-count cases of tests/hooks/fix-3236-enforce-worktree-spawn-bound.js: the hook runs as a
// child Node process whose git starts tests/lib/node-spawn-log.js records.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const F = require("../../lib/worktree-leftover-fixture");
const H = require("../helpers/ew-hook");
const C = require("./context");

// Ceilings pinned to the measured counts after the fix (the narrowed git -C payload is checked
// for N-equality only):
//   Write outside every repo: `rev-parse --show-toplevel` x2.
//   Edit in the linked worktree: `rev-parse --show-toplevel` x4, `--git-common-dir`, `--git-dir`,
//   `rev-parse --verify HEAD`, `symbolic-ref --short HEAD`.
const WRITE_BOUND = 2;
const EDIT_BOUND = 8;

// parent(n): an ADDITIONAL_REPOS entry with n plain subdirectories, a main checkout and its
// linked worktree.
const fixtures = new Map();
function parent(n) {
  if (fixtures.has(n)) return fixtures.get(n);
  const dir = path.join(C.BASE, `parent-${n}`);
  for (let i = 0; i < n; i++) fs.mkdirSync(path.join(dir, `plain-${i}`), { recursive: true });
  const main = F.makeRepo(path.join(dir, "zmain"));
  F.git(["-C", main, "branch", "-M", "main"]);
  const wt = F.addWorktree(main, path.join(dir, "zwt"), `feature/f3236-${n}`);
  const fx = { dir, main, wt, env: H.hookEnv(C.BASE, { ENFORCE_WORKTREE_ADDITIONAL_REPOS: dir }) };
  fixtures.set(n, fx);
  return fx;
}

const PAYLOADS = {
  "Write to a non-repo scratch path": () => ["Write", { file_path: H.fwd(path.join(C.SCRATCH, "f.txt")), content: "x\n" }],
  "Edit inside the linked worktree": (fx) => ["Edit", { file_path: H.fwd(path.join(fx.wt, "README.md")), old_string: "fixture", new_string: "x" }],
  "narrowed git -C write": (fx) => ["Bash", { command: `git -C "${H.fwd(fx.wt)}" commit -m x` }],
};

let seq = 0;
const runs = new Map();
function measured(label, n) {
  const key = `${label}|${n}`;
  if (!runs.has(key)) {
    const fx = parent(n);
    const [tool, input] = PAYLOADS[label](fx);
    seq += 1;
    const r = H.runHook(tool, input, { cwd: fx.wt, env: fx.env, spawnLog: path.join(C.BASE, `spawn-${seq}.log`) });
    runs.set(key, { verdict: r.verdict, gits: H.gitSpawnCount(r.records) });
  }
  return runs.get(key);
}

caseBegin("spawn-count-does-not-grow-with-non-repo-subdirs-body", "hooks/enforce-worktree/session-scope.js");
function countDoesNotGrow() {
  const grown = [];
  for (const label of Object.keys(PAYLOADS)) {
    const [a, b] = [4, 24].map((n) => measured(label, n));
    assert.equal(a.verdict, "allow", `${label}: N=4 verdict`);
    assert.equal(b.verdict, "allow", `${label}: N=24 verdict`);
    if (b.gits !== a.gits) grown.push(`${label}: N=4 starts ${a.gits} git processes, N=24 starts ${b.gits}`);
  }
  assert.deepEqual(grown, [], "the git count must not depend on the number of non-repo subdirectories");
}
caseEnd();

caseBegin("spawn-count-stays-under-the-explicit-bound-body", "hooks/enforce-worktree.js");
function countUnderBound() {
  const over = [];
  for (const n of [4, 24]) {
    const w = measured("Write to a non-repo scratch path", n).gits;
    const e = measured("Edit inside the linked worktree", n).gits;
    if (w > WRITE_BOUND) over.push(`N=${n}: Write starts ${w} git processes (bound ${WRITE_BOUND})`);
    if (e > EDIT_BOUND) over.push(`N=${n}: Edit starts ${e} git processes (bound ${EDIT_BOUND})`);
  }
  assert.deepEqual(over, []);
}
caseEnd();

module.exports = { countDoesNotGrow, countUnderBound };
