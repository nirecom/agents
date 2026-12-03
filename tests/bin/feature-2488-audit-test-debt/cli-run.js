"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-cli.js: what one bin/audit-test-debt --dry-run
// records, run through ./_cli.js. The fixture's tests/run-all.sh is a stub that reports one FAIL; nothing
// reaches a forge (--dry-run).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
const { audited, cli, DRY, paths } = require("./_cli");
// Assumed interface: --dry-run still writes local state: last-run holds the audited HEAD SHA; it pushes nothing to origin.
// A run whose run-all output carries a column-0 HIT line leaves last-run and last-ok.tsv untouched.

const RUN_ALL_HIT_STUB = "#!/usr/bin/env bash\necho \"FAIL: tests/a.sh (exit 1)\"\necho \"HIT: tests/a.sh git push\"\n" +
  "echo \"Results: 0 passed, 1 failed\"\nexit 1\n";
const readOrNull = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);

caseBegin("cli-last-run-and-hit-run", "bin/audit-test-debt");
test("cli: one run records the audited HEAD SHA in last-run", () => {
  const f = audited();
  const head = S.sh(f.repo, "rev-parse", "HEAD");
  const r = cli(f, DRY);
  assert.equal(r.status, 0, `${r.out} ${r.error || ""}`);
  const lastRun = readOrNull(paths(f).lastRun);
  assert.ok(lastRun !== null && lastRun.includes(head), `last-run holds ${head}: ${lastRun}`);
});
test("cli: a run whose run-all prints a column-0 HIT changes neither last-run nor the ledger", () => {
  const f = audited();
  const p = paths(f);
  const first = cli(f, DRY);
  assert.equal(first.status, 0, `${first.out} ${first.error || ""}`);
  const ledgerFile = path.join(f.repo, "tests", "test-debt-ledger.tsv");
  const before = [p.lastRun, p.lastOk, ledgerFile].map(readOrNull);
  assert.ok(before[0] !== null, "the first run wrote last-run");
  const hit = S.commit(f.repo, { "tests/run-all.sh": RUN_ALL_HIT_STUB }, "run-all reports a HIT");
  S.sh(f.repo, "push", "-q", "origin", "main");
  cli(f, DRY);
  assert.deepEqual([p.lastRun, p.lastOk, ledgerFile].map(readOrNull), before, "last-run, last-ok.tsv and the ledger are unchanged");
  assert.ok(!readOrNull(p.lastRun).includes(hit), "the HIT run's SHA is not recorded");
});
caseEnd();

caseBegin("cli-dry-run-pushes-no-branch", "bin/audit-test-debt");
test("cli: --dry-run creates no audit-test-debt/* branch on origin", () => {
  const f = audited();
  const r = cli(f, DRY);
  assert.equal(r.status, 0, `${r.out} ${r.error || ""}`);
  assert.equal(S.sh(path.dirname(f.bare), "ls-remote", f.bare, "refs/heads/audit-test-debt/*"), "");
});
caseEnd();
