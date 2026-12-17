#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/lines.js, bin/lib/audit-test-debt/audit.js
// Tags: TL1, TL2, scope:issue-specific, test-debt, audit, skip, ledger, dup-group-keep:time-hard-limit
// #3291 D8 — a column-0 `SKIP: <path>` line counts as observed (observed.tsv, Audit-Complete, the generation's end)
// but is never judged: the xfail row of a skipped path stays in the ledger.
// TL3 gap: a real run-all SKIP (exit 77 from a real test) is not produced here; the run-all output is a stub.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");
// Assumed interface: parseRunOutput(text, root).skip = [path]; seenPaths(parsed) = observedPaths(parsed) + skip.

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const L = () => S.lib("lines");
const ROOT = "/c/work/ck";
const OUT = [`PASS: ${ROOT}/tests/p.sh`, `SKIP: ${ROOT}/tests/s.sh`, "  SKIP: /c/work/ck/tests/child.sh", "SKIP: tests/t.sh  ",
  `FAIL: ${ROOT}/tests/f.sh (exit 1)`, "Results: 1 passed, 1 failed"].join("\n");

caseBegin("parse-run-output-reads-skip", "bin/lib/audit-test-debt/lines.js");
test("parseRunOutput: column-0 SKIP lines become skip[] (checkout-relative); an indented child line is ignored", () => {
  const r = L().parseRunOutput(OUT, "C:/work/ck");
  assert.deepEqual(r.skip, ["tests/s.sh", "tests/t.sh"]);
});
test("observedPaths leaves SKIP out; seenPaths adds it", () => {
  const r = L().parseRunOutput(OUT, "C:/work/ck");
  assert.deepEqual([...L().observedPaths(r)].sort(), ["tests/f.sh", "tests/p.sh"]);
  assert.deepEqual([...L().seenPaths(r)].sort(), ["tests/f.sh", "tests/p.sh", "tests/s.sh", "tests/t.sh"]);
});
caseEnd();

caseBegin("audit-skip-keeps-xfail-row", "bin/lib/audit-test-debt/audit.js");
test("audit: a SKIP-reported path keeps its xfail row, is written to observed.tsv, and counts toward Audit-Complete", () => {
  const ledgerLib = require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
  const rel = "tests/test-debt-ledger.tsv";
  const row = S.entry({ path: "tests/b.sh", range: "baseline", flaky: "0" });
  const f = D.deltaRepo({ [rel]: ledgerLib.serialize([row]) });
  fs.rmSync(f.p.root, { recursive: true, force: true });
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const run = tan.runSuite;
  tan.runSuite = (req) => {
    const r = run(req);
    if (req.args.includes("--print-plan")) return r;
    return Object.assign({}, r, { stdout: r.stdout.replace(new RegExp(`^PASS: (.*tests/b\\.sh)$`, "m"), "SKIP: $1") });
  };
  const r = D.runAudit(f, { tan, full: true });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  const published = ledgerLib.parse(S.sh(f.bare, "show", `${D.BRANCH}:${rel}`) + "\n");
  assert.ok(published.some((e) => e.kind === "xfail" && e.path === "tests/b.sh"), `the skipped path's xfail row stays\n${ctx}`);
  const rows = fs.readFileSync(f.p.observed, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t")[0]);
  assert.ok(rows.includes("tests/b.sh"), `the skipped path is observed: ${rows}`);
  const complete = S.sh(f.bare, "log", "-1", "--format=%(trailers:key=Audit-Complete,valueonly)", D.BRANCH).trim();
  assert.equal(complete, "yes", `PASS + SKIP cover the plan\n${ctx}`);
  // D9: the SKIP path counts toward the generation's end too, so the --full generation closes at this run's HEAD.
  const t = (k) => S.sh(f.bare, "log", "-1", `--format=%(trailers:key=${k},valueonly)`, D.BRANCH).trim();
  assert.deepEqual([t("Audit-Full-State"), t("Audit-Full-Done-Head")], ["done", f.h1], `the generation is done\n${ctx}`);
});
caseEnd();
