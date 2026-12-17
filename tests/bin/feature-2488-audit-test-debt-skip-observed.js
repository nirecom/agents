#!/usr/bin/env node
"use strict";
// Tests: bin/audit-test-debt
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, publish, skip, full-generation
// #2488 reopen — bin/audit-test-debt run as a child through ./feature-2488-audit-test-debt/_cli.js. The skip
// reads the marker trailers of origin's audit-test-debt/<node>; observed.tsv is written only after a
// successful push. The origin is a local bare repo, so the forge is the no-op stub. Split from
// ./feature-2488-audit-test-debt-batch-publish.js (time-hard-limit: real git took that file past 150 s).
// TL3 gap: a real forge PR is not observed here.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const S = require("./feature-2488-audit-test-debt/_shared");
const { cli, DRY, paths } = require("./feature-2488-audit-test-debt/_cli");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const BRANCH = "audit-test-debt/local";
const PASSING = "#!/usr/bin/env bash\nexit 0\n";
// A run-all stub that answers --print-plan with two files and reports every .sh argument PASS.
const PLAN_STUB = "#!/usr/bin/env bash\n" +
  "if [ \"${1:-}\" = \"--print-plan\" ]; then printf 'plan\\t1\\t1\\ttests/a.sh\\tTL2\\nplan\\t2\\t1\\ttests/b.sh\\tTL2\\n'; exit 0; fi\n" +
  "n=0; for a in \"$@\"; do case \"$a\" in *.sh) echo \"PASS: $a\"; n=$((n+1));; esac; done\n" +
  "echo \"Results: $n passed, 0 failed\"\nexit 0\n";
const planned = () => S.auditedRepo({ "tests/run-all.sh": PLAN_STUB, "tests/a.sh": PASSING, "tests/b.sh": PASSING });

// marker(f, complete) — pushes a marker-only audit-test-debt/local whose Audit-Head is origin's main.
function marker(f, complete) {
  const head = S.sh(f.repo, "rev-parse", "origin/main");
  S.sh(f.repo, "checkout", "-q", "-b", BRANCH);
  S.sh(f.repo, "commit", "-q", "--allow-empty", "-m", `marker\n\nAudit-Head: ${head}\nAudit-Complete: ${complete}\nAudit-Not-Run: 0`);
  S.sh(f.repo, "push", "-q", "origin", BRANCH);
  S.sh(f.repo, "checkout", "-q", "main");
  return head;
}
const skipped = (r, head) => r.out.includes(`already audited ${S.short(head)}; nothing to do`);

caseBegin("skip-audited-head", "bin/audit-test-debt");
test("skip: a complete marker for origin's HEAD exits 0 before any checkout", () => {
  const f = planned();
  const head = marker(f, "yes");
  const r = cli(f, DRY);
  assert.equal(r.status, 0, r.out);
  assert.ok(skipped(r, head), `skip message: ${r.out}`);
  assert.equal(fs.existsSync(paths(f).checkout), false, "no checkout is made");
});
test("skip: --force audits anyway", () => {
  const f = planned();
  const head = marker(f, "yes");
  const r = cli(f, DRY.concat(["--force"]));
  assert.ok(!skipped(r, head), r.out);
  assert.ok(fs.existsSync(paths(f).checkout), `the forced run made its checkout: ${r.out}`);
});
test("skip: an incomplete marker does not skip", () => {
  const f = planned();
  const head = marker(f, "no");
  const r = cli(f, DRY);
  assert.ok(!skipped(r, head), r.out);
  assert.ok(fs.existsSync(paths(f).checkout), `the run made its checkout: ${r.out}`);
});
caseEnd();

const observedRows = (f) => fs.readFileSync(paths(f).observed, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"));

caseBegin("observed-after-publish-only", "bin/audit-test-debt");
test("observed: a published run records every observed path at HEAD", () => {
  const f = planned();
  const head = S.sh(f.repo, "rev-parse", "HEAD");
  const r = cli(f, ["--node", "local"]);
  assert.equal(r.status, 0, r.out);
  assert.equal(typeof paths(f).observed, "string", "the state names observed.tsv");
  assert.ok(fs.existsSync(paths(f).observed), `observed.tsv written: ${r.out}`);
  const rows = observedRows(f);
  assert.deepEqual(rows.map((x) => x[0]).sort(), ["tests/a.sh", "tests/b.sh"]);
  for (const x of rows) assert.equal(x[1], head, `${x[0]} at HEAD`);
  // #3291 D3: last-marker holds the published commit's trailer lines.
  assert.equal(typeof paths(f).lastMarker, "string", "the state names last-marker");
  assert.ok(fs.existsSync(paths(f).lastMarker), `last-marker written: ${r.out}`);
  const lm = fs.readFileSync(paths(f).lastMarker, "utf8");
  assert.match(lm, new RegExp(`^Audit-Head: ${head}$`, "m"), lm);
  assert.match(lm, /^Audit-Full-State: (running|done)$/m, lm);
  assert.ok(S.sh(path.dirname(f.bare), "ls-remote", f.bare, `refs/heads/${BRANCH}`) !== "", "the audit branch was pushed");
});
test("observed: --dry-run and a rejected push write no observed.tsv, last-marker or not-run.txt", () => {
  const f = planned();
  assert.equal(typeof paths(f).observed, "string", "the state names observed.tsv");
  assert.equal(typeof paths(f).lastMarker, "string", "the state names last-marker"); // #3291 D3
  const none = () => [paths(f).observed, paths(f).lastMarker, paths(f).notRun].filter((p) => fs.existsSync(p));
  const dry = cli(f, DRY);
  assert.equal(dry.status, 0, dry.out);
  assert.deepEqual(none(), [], "--dry-run writes none");
  const hooks = S.tmpDir("reject-hooks");
  fs.writeFileSync(path.join(hooks, "pre-receive"), "#!/usr/bin/env bash\necho rejected-by-fixture >&2\nexit 1\n", { mode: 0o755 });
  S.sh(f.bare, "config", "core.hooksPath", hooks.replace(/\\/g, "/"));
  const r = cli(f, ["--node", "local"]);
  assert.notEqual(r.status, 0, `a rejected push fails the run: ${r.out}`);
  assert.deepEqual(none(), [], "a rejected push writes none");
});
caseEnd();
