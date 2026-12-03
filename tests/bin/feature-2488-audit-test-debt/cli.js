"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-cli.js: the bin/audit-test-debt CLI's lock handling
// and --dry-run output, run through ./_cli.js. The fixture's tests/run-all.sh is a stub that reports one FAIL;
// nothing reaches a forge (--dry-run).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
const { audited, cli, DRY, paths } = require("./_cli");
// Assumed interface: `node bin/audit-test-debt --node <n> [--dry-run] [--release-lock]` audits the repo holding cwd,
// keeps its state at state.statePaths({cacheDir: RUN_ALL_CACHE_DIR, node}), and exits 0 when a live run holds the lock.
// A run releases its lock (the lock file is gone) when it ends. A lock whose holder is dead makes the run print
// "stale" and audit nothing; `--release-lock` alone removes that lock and exits 0 without auditing.

caseBegin("cli-live-lock-exits-zero", "bin/audit-test-debt");
test("cli: a lock held by a live pid ends the run with exit 0 and 'previous run in progress'", () => {
  const f = audited();
  const p = S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
  fs.mkdirSync(path.dirname(p.lock), { recursive: true });
  S.lib("lock").acquire(p.lock, { pid: process.pid, now: () => new Date(), isAlive: () => false });
  const r = cli(f, ["--node", "local", "--dry-run"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /previous run in progress/i);
  assert.equal(fs.existsSync(path.join(p.checkout, "tests")), false, "no checkout was made");
});
caseEnd();

caseBegin("cli-dry-run-output-hygiene", "bin/audit-test-debt");
test("cli: --dry-run prints the ledger diff with no host name and no absolute path", () => {
  const f = audited();
  const r = cli(f, ["--node", "local", "--dry-run"]);
  assert.equal(r.status, 0, `${r.out} ${r.error || ""}`);
  assert.match(r.out, /tests\/a\.sh/, "the diff names the pinned file by its repo-relative path");
  const host = os.hostname();
  if (host.length >= 4) assert.ok(!r.out.toLowerCase().includes(host.toLowerCase()), "host name in output");
  for (const abs of [f.repo, f.cache, f.home, os.tmpdir(), os.homedir(), S.ROOT]) {
    for (const form of [abs, abs.replace(/\\/g, "/")]) assert.ok(!r.out.includes(form), `absolute path ${form} in output`);
  }
  assert.doesNotMatch(r.out, /(^|[\s"'=(])([A-Za-z]:[\\/]|\/(tmp|home|Users|private|var)\/)/m, "absolute path in output");
});
caseEnd();

// deadPid() — the pid of a child that has already exited.
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;
function staleLock(f) {
  const p = paths(f);
  fs.mkdirSync(path.dirname(p.lock), { recursive: true });
  S.lib("lock").acquire(p.lock, { pid: deadPid(), now: () => new Date(), isAlive: () => false });
  return p;
}

caseBegin("cli-lock-released-after-run", "bin/audit-test-debt");
test("cli: two --dry-run runs in a row both exit 0 and print the diff (the 1st run released its lock)", () => {
  const f = audited();
  for (const n of [1, 2]) {
    const r = cli(f, DRY);
    assert.equal(r.status, 0, `run ${n}: ${r.out} ${r.error || ""}`);
    assert.match(r.out, /tests\/a\.sh/, `run ${n} printed the ledger diff`);
  }
  assert.equal(fs.existsSync(paths(f).lock), false, "no lock file is left after the runs");
});
caseEnd();

caseBegin("cli-stale-lock-and-release-lock", "bin/audit-test-debt");
test("cli: a lock held by a dead pid is reported as stale and the audit does not run", () => {
  const f = audited();
  const p = staleLock(f);
  const r = cli(f, DRY);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /stale/i, r.out);
  assert.doesNotMatch(r.out, /tests\/a\.sh/, "no ledger diff: the audit did not run");
  assert.equal(fs.existsSync(path.join(p.checkout, "tests")), false, "no checkout was made");
  assert.ok(fs.existsSync(p.lock), "a stale lock is never taken over silently");
});
test("cli: after --release-lock the next run does run the audit", () => {
  const f = audited();
  const p = staleLock(f);
  const rel = cli(f, ["--node", "local", "--release-lock"]);
  assert.equal(rel.status, 0, rel.out);
  assert.equal(fs.existsSync(p.lock), false, "--release-lock removed the dead holder's lock");
  const r = cli(f, DRY);
  assert.equal(r.status, 0, `${r.out} ${r.error || ""}`);
  assert.match(r.out, /tests\/a\.sh/, "the audit ran and printed the ledger diff");
});
caseEnd();
