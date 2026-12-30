#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/audit.js, bin/lib/audit-test-debt/cli.js
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, run-path-normalisation
// #2488 commit 3 — the test debt audit: audit.js's repo-relative ledger paths and the CLI usage errors are here;
// audit.js's end-to-end cases live in ./feature-2488-audit-test-debt/audit-run.js. Split from
// ./feature-2488-audit-test-debt.js for its time budget. The fixture's tests/run-all.sh is a stub that reports
// one FAIL; nothing reaches a real forge (an injected forge, or exit 2 before any audit).
// TL3 gap: a real forge PR and a real full-suite run on a real checkout are not observed here.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const S = require("./feature-2488-audit-test-debt/_shared");
const { audited, cli, DRY, paths } = require("./feature-2488-audit-test-debt/_cli");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

// absTan(form) — a test abstract node whose runSuite prints run-all --all's absolute paths under the checkout
// (form "msys": /c/... as run-all prints on Windows; "native": the checkout path as given); runFile fails again.
function absTan(form) {
  const seen = { file: [] };
  const abs = (dir) => (form === "msys" ? dir.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`) : dir);
  return { seen,
    runSuite: (req) => (req.args.includes("--print-plan")
      ? { status: 0, stderr: "", stdout: ["a", "b"].map((n, i) => `plan\t${i + 1}\t1\t${abs(req.cwd)}/tests/${n}.sh\tTL2`).join("\n") + "\n" }
      : { status: 1, stderr: "", stdout: [`PASS: ${abs(req.cwd)}/tests/b.sh`, `FAIL: ${abs(req.cwd)}/tests/a.sh (exit 1)`,
        "Results: 1 passed, 1 failed"].join("\n") + "\n" }),
    runFile: (req) => { seen.file.push(req.rel); return { status: 1 }; } };
}

caseBegin("audit-absolute-run-paths-ledger-relative", "bin/lib/audit-test-debt/audit.js");
test("audit: run-all's absolute paths under the checkout become repo-relative ledger rows and last-ok.tsv rows", () => {
  for (const form of ["msys", "native"]) {
    const f = audited();
    const p = paths(f);
    const tan = absTan(form);
    const lines = [];
    const forge = { openPullRequestForBranch: () => null, createPullRequest: () => ({ number: 1, url: "https://example.com/pr/1" }) };
    const code = S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: p, dryRun: false, fileTimeout: 30, tan,
      forgeOf: () => forge, out: (l) => lines.push(l), launchEnv: Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: f.cache }) });
    assert.equal(code, 0, `${form}: ${lines.join("\n")}`);
    assert.deepEqual(tan.seen.file, ["tests/a.sh"], `${form}: the re-run gets the repo-relative path`);
    const branches = S.sh(f.bare, "for-each-ref", "--format=%(refname)", "refs/heads/audit-test-debt/");
    assert.notEqual(branches, "", `${form}: the audit pushed its ledger branch`);
    const ledger = S.sh(f.bare, "show", `${branches.split("\n")[0]}:tests/test-debt-ledger.tsv`);
    const rows = ledger.split("\n").filter((l) => l && !l.startsWith("#"));
    assert.ok(rows.some((l) => l.split("\t").includes("tests/a.sh")), `${form}: a row names tests/a.sh: ${ledger}`);
    for (const l of rows) assert.ok(!/(^|\t)(\/|[A-Za-z]:)/.test(l) && !l.includes(f.repo) && !l.includes(p.checkout), `${form}: absolute path in ${l}`);
    const lastOk = fs.readFileSync(p.lastOk, "utf8");
    assert.match(lastOk, /^xfail\ttests\/b\.sh\t[0-9a-f]+$/m, `${form}: last-ok.tsv names tests/b.sh relatively: ${lastOk}`);
    assert.doesNotMatch(lastOk, /\t(\/|[A-Za-z]:)/, `${form}: absolute path in last-ok.tsv`);
  }
});
caseEnd();

caseBegin("cli-usage-errors-exit-two", "bin/lib/audit-test-debt/cli.js");
test("cli: an unknown flag, a missing value or a bad --file-timeout exits 2 with the usage line, before any audit", () => {
  const f = audited();
  for (const args of [["--bogus"], ["--node"], ["--file-timeout"], ["--file-timeout", "0"], ["--file-timeout", "abc"],
    ["--file-timeout", "-5"], ["--dry-run", "extra"]]) {
    const r = cli(f, args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.out}`);
    assert.match(r.out, /^usage: audit-test-debt /m, args.join(" "));
  }
  assert.equal(fs.existsSync(paths(f).root), false, "no state dir was made");
});
test("cli: --node naming another node, or a cwd outside any git repository, exits 2 without auditing", () => {
  const f = audited();
  const other = cli(f, ["--node", "other-node", "--dry-run"]);
  assert.equal(other.status, 2, other.out);
  assert.match(other.out, /--node other-node is not this host's test compute node \(local\)/);
  const outside = cli(f, DRY, S.tmpDir("no-repo"));
  assert.equal(outside.status, 2, outside.out);
  assert.match(outside.out, /run it from inside the audited repository/);
  assert.equal(fs.existsSync(paths(f).root), false, "no state dir was made");
});
caseEnd();

require("./feature-2488-audit-test-debt/audit-run");
