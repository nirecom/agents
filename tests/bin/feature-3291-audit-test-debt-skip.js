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

// Git Bash on Windows may name a path through a mount (%TEMP% as /tmp): `cygpath -u` prints that form.
const NO_MOUNT = D.mountForm(require("node:os").tmpdir()) ? false : "needs a Git Bash mount over the temp dir (Windows)";

caseBegin("delta-audit-mount-form-plan-paths", "bin/lib/audit-test-debt/audit.js");
test("audit (delta): --print-plan paths in the mount form still select and run exactly the changed test, repo-relative", { skip: NO_MOUNT }, () => {
  const f = D.deltaRepo();
  D.observeAll(f, ["tests/a.sh", "tests/b.sh"]);
  const mount = D.mountForm(f.p.checkout);
  assert.ok(mount, `the checkout ${f.p.checkout} has a mount form`);
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const run = tan.runSuite;
  tan.runSuite = (req) => {
    if (!req.args.includes("--print-plan")) return run(req);
    assert.equal(path.resolve(req.cwd), path.resolve(f.p.checkout), "the plan is listed in the audit's checkout");
    return { status: 0, stderr: "", stdout: ["tests/a.sh", "tests/b.sh"].map((x, i) => `plan\t${i + 1}\t1\t${mount}/${x}\tTL2`).join("\n") + "\n" };
  };
  const selectLaunch = () => ({ status: 0, stdout: `${mount}/tests/b.sh\n`, stderr: "", signal: null });
  const r = D.runAudit(f, { tan, dryRun: true, selectLaunch });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  assert.deepEqual(D.ran(tan), ["tests/b.sh"], ctx);
  assert.ok(r.lines.some((l) => /: 1 of 2 path\(s\)$/.test(l)), ctx);
});
caseEnd();

caseBegin("rel-to-mount-form", "bin/lib/audit-test-debt/lines.js");
test("relTo(Windows-form root): the mount form under the root becomes checkout-relative; drive and MSYS forms keep working", { skip: NO_MOUNT }, () => {
  const root = S.tmpDir("relm");
  const mount = D.mountForm(root);
  const fwd = root.replace(/\\/g, "/");
  const msys = fwd.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const rel = L().relTo(root);
  const rows = [[`${mount}/tests/x.sh`, "tests/x.sh"], [`${mount}/./tests/y.js`, "tests/y.js"], [`${fwd}/tests/x.sh`, "tests/x.sh"],
    [`${root}\\tests\\x.sh`, "tests/x.sh"], [`${msys}/tests/x.sh`, "tests/x.sh"], ["tests/x.sh", "tests/x.sh"]];
  for (const [input, want] of rows) assert.equal(rel(input), want, input);
});
test("relTo(Windows-form root): a mount-form path outside the root (a prefix-named sibling included) is left unchanged", { skip: NO_MOUNT }, () => {
  const root = S.tmpDir("relo");
  const mount = D.mountForm(root);
  const rel = L().relTo(root);
  for (const input of [`${mount}-sib/tests/x.sh`, `${mount}x/tests/x.sh`, `${path.posix.dirname(mount)}/elsewhere/tests/x.sh`]) {
    assert.equal(rel(input), input, input);
  }
});
caseEnd();
