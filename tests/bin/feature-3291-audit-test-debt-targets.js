#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/targets.js, bin/lib/audit-test-debt/batch.js
// Tags: TL1, TL2, scope:issue-specific, test-debt, audit, delta, select-tests
// #3291 D5 / D6 / D11 — the paths a delta run audits: (i) unobserved in the generation, (ii) changed since the last
// published Audit-Head, (iii) this node's xfail rows (the audit branch's unmerged delta included), (iv) last not-run,
// all within the plan; their order; and the selection tool's failures, which stop the run before anything is published.
// The last case launches the real bin/select-tests.sh on a fixture checkout; the others stub the launch.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");
// Assumed interface: selectTargets({planPaths, observed, genStartEpoch, changed, ledger, node, notRun}) -> [path] (D5);
// changedTests({checkoutDir, sha, launch, timeoutMs}) -> [checkout-relative path], throws on any failure (D6); launch(req)
// answers like spawnSync, req = {script, args, cwd, timeoutMs}. audit({..., full, selectLaunch}) hands selectLaunch on.

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const T = () => S.lib("targets");
const H = "d".repeat(40);
const START = 1772000000;
const obs = (rows) => new Map(rows.map(([p, epoch]) => [p, { sha: H, epoch }]));

caseBegin("select-targets-union-within-plan", "bin/lib/audit-test-debt/targets.js");
test("selectTargets: (i) unobserved / observed before Full-Started, (ii) changed, (iii) xfail, (iv) not-run — only plan paths", () => {
  const plan = ["t/new", "t/old", "t/fresh", "t/chg", "t/xf", "t/flaky", "t/nr", "t/quiet"];
  const observed = obs([["t/old", START - 1], ["t/fresh", START], ["t/chg", START + 5], ["t/xf", START + 5], ["t/flaky", START + 5],
    ["t/nr", START + 5], ["t/quiet", START + 5]]);
  const ledger = [S.entry({ path: "t/xf" }), S.entry({ path: "t/flaky", state: "flaky" }), S.entry({ path: "t/other-node", node: "ci" }),
    S.entry({ path: "t/quiet", kind: "heavy" }), S.entry({ path: "t/gone" })];
  const got = T().selectTargets({ planPaths: plan, observed, genStartEpoch: START, changed: ["t/chg", "t/not-in-plan"], ledger,
    node: "local", notRun: ["t/nr", "t/gone-too"] });
  assert.deepEqual([...got].sort(), ["t/chg", "t/flaky", "t/new", "t/nr", "t/old", "t/xf"]);
});
test("selectTargets: a new generation (every path unobserved since Full-Started) selects the whole plan", () => {
  const plan = ["t/a", "t/b"];
  const got = T().selectTargets({ planPaths: plan, observed: obs([["t/a", START - 9]]), genStartEpoch: START, changed: [], ledger: [],
    node: "local", notRun: [] });
  assert.deepEqual([...got].sort(), plan);
});
caseEnd();

caseBegin("select-targets-branch-only-xfail", "bin/lib/audit-test-debt/targets.js");
test("selectTargets over pr.branchLedger's latest: an xfail row only on the unmerged audit branch is selected", () => {
  const ledgerLib = require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
  const rel = "tests/test-debt-ledger.tsv";
  const f = S.auditedRepo();
  S.sh(f.repo, "checkout", "-q", "-b", D.BRANCH);
  S.commit(f.repo, { [rel]: ledgerLib.serialize([S.entry({ path: "tests/b.sh", flaky: "0" })]) }, "audit");
  S.sh(f.repo, "push", "-q", "origin", D.BRANCH);
  S.sh(f.repo, "checkout", "-q", "main");
  S.sh(f.repo, "fetch", "-q", "--prune", "origin");
  const bl = S.lib("pr").branchLedger({ git: S.realGit, cwd: f.repo, base: "main", ledgerRel: rel, branch: D.BRANCH, forge: null });
  assert.ok(!bl.baseLedger.some((e) => e.path === "tests/b.sh"), "the base ledger lacks the row");
  const got = T().selectTargets({ planPaths: ["tests/a.sh", "tests/b.sh"], observed: obs([["tests/a.sh", START], ["tests/b.sh", START]]),
    genStartEpoch: START, changed: [], ledger: bl.latest, node: "local", notRun: [] });
  assert.deepEqual([...got], ["tests/b.sh"]);
});
caseEnd();

caseBegin("order-paths-unobserved-first", "bin/lib/audit-test-debt/batch.js");
test("orderPaths(paths, observed, genStartEpoch): generation-unobserved first, then the rest; oldest epoch first, plan order on ties", () => {
  const paths = ["t/1", "t/2", "t/3", "t/4", "t/5", "t/6"];
  const observed = obs([["t/1", START + 30], ["t/2", START - 5], ["t/4", START + 10], ["t/5", START + 10], ["t/6", START - 50]]);
  assert.deepEqual(S.lib("batch").orderPaths(paths, observed, START), ["t/3", "t/6", "t/2", "t/4", "t/5", "t/1"]);
});
caseEnd();

caseBegin("changed-tests-launch-and-failures", "bin/lib/audit-test-debt/targets.js");
const okLaunch = (stdout, seen) => (req) => { seen.push(req); return { status: 0, stdout, stderr: "", signal: null }; };
test("changedTests: launches select-tests.sh with the sha as its argument in the checkout; answers checkout-relative paths", () => {
  const dir = S.tmpDir("chg");
  const seen = [];
  const out = `${dir.replace(/\\/g, "/")}/tests/x.sh\n${dir.replace(/\\/g, "/")}/tests/y.js\n`;
  const got = T().changedTests({ checkoutDir: dir, sha: H, launch: okLaunch(out, seen) });
  assert.deepEqual([...got].sort(), ["tests/x.sh", "tests/y.js"]);
  assert.equal(seen.length, 1);
  assert.match(String(seen[0].script).replace(/\\/g, "/"), /\/bin\/select-tests\.sh$/);
  assert.ok(seen[0].args.includes(H), JSON.stringify(seen[0].args));
  assert.equal(path.resolve(seen[0].cwd), path.resolve(dir));
});
test("changedTests: exit 0 with no output is an empty selection", () => {
  assert.deepEqual([...T().changedTests({ checkoutDir: S.tmpDir("chg0"), sha: H, launch: okLaunch("", []) })], []);
});
test("changedTests: exit 1 / 4 / 6, a spawn error, a timeout and a signal all throw (table)", () => {
  const rows = [["exit 1", { status: 1 }], ["exit 4", { status: 4 }], ["exit 6", { status: 6 }],
    ["spawn error", { status: null, error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }) }],
    ["timeout", { status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) }],
    ["signal", { status: null, signal: "SIGKILL" }]];
  const changedTests = T().changedTests; // resolved outside assert.throws so a missing module cannot pass as a throw
  assert.equal(typeof changedTests, "function", "targets.changedTests exists");
  for (const [label, res] of rows) {
    const launch = () => Object.assign({ stdout: "tests/x.sh\n", stderr: "boom", signal: null }, res);
    assert.throws(() => changedTests({ checkoutDir: S.tmpDir("chgf"), sha: H, launch }), Error, label);
  }
});
test("changedTests: an answered path outside the checkout throws, never a silently dropped test (table)", () => {
  const changedTests = T().changedTests;
  const dir = S.tmpDir("chgo");
  for (const line of ["/tmp/elsewhere/tests/x.sh", "/c/elsewhere/tests/x.sh", "C:/elsewhere/tests/x.sh"]) {
    assert.throws(() => changedTests({ checkoutDir: dir, sha: H, launch: okLaunch(`${line}\n`, []) }), /outside the checkout/, line);
  }
});
caseEnd();

// The checkout is a direct child of the temp dir, so on Windows its mount form is /tmp/<checkout basename>.
const NO_MOUNT = D.mountForm(require("node:os").tmpdir()) ? false : "needs a Git Bash mount over the temp dir (Windows)";
caseBegin("changed-tests-mount-child-checkout", "bin/lib/audit-test-debt/targets.js");
test("changedTests: a checkout directly under the mount answered as /<mount>/<basename>/tests/x.sh gives tests/x.sh", { skip: NO_MOUNT }, () => {
  const dir = S.tmpDir("chgm");
  const mount = D.mountForm(dir);
  assert.equal(path.posix.basename(mount), path.basename(dir), mount);
  const got = T().changedTests({ checkoutDir: dir, sha: H, launch: okLaunch(`${mount}/tests/x.sh\n`, []) });
  assert.deepEqual([...got], ["tests/x.sh"]);
});
test("changedTests: a sibling under the same mount (a prefix-named one included) still throws", { skip: NO_MOUNT }, () => {
  const changedTests = T().changedTests;
  const dir = S.tmpDir("chgs");
  const mount = D.mountForm(dir);
  for (const line of [`${mount}-sib/tests/x.sh`, `${path.posix.dirname(mount)}/elsewhere/tests/x.sh`]) {
    assert.throws(() => changedTests({ checkoutDir: dir, sha: H, launch: okLaunch(`${line}\n`, []) }), /outside the checkout/, line);
  }
});
caseEnd();

caseBegin("delta-audit-selection-failure-publishes-nothing", "bin/lib/audit-test-debt/targets.js");
test("audit (delta): a selection tool exiting 1 / 4 / 6, failing to spawn, timing out or killed by a signal fails the run; nothing is published", () => {
  const timedOut = { status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) };
  for (const res of [{ status: 1 }, { status: 4 }, { status: 6 }, { status: null, error: new Error("spawn ENOENT") }, timedOut,
    { status: null, signal: "SIGKILL" }]) {
    const f = D.deltaRepo();
    D.observeAll(f, ["tests/a.sh", "tests/b.sh"]);
    const tip = D.tipOf(f);
    const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
    let called = 0;
    const r = D.runAudit(f, { tan, selectLaunch: () => { called++; return Object.assign({ stdout: "", stderr: "x", signal: null }, res); } });
    const ctx = `${JSON.stringify(res)} ${r.error || ""}\n${r.lines.join("\n")}`;
    assert.equal(called, 1, `the selection tool ran once: ${ctx}`);
    // In process audit() throws (cli.js turns the throw into the exit code), so the failure must be the selection tool's.
    assert.equal(r.code, null, `the run fails: ${ctx}`);
    assert.match(String(r.error && r.error.message), /the test selection \(bin\/select-tests\.sh\) failed/, ctx);
    assert.equal(D.tipOf(f), tip, `nothing is pushed: ${ctx}`);
    assert.deepEqual(tan.batches, [], `no batch runs: ${ctx}`);
    assert.equal(fs.existsSync(f.p.lastMarker), false, `no last-marker: ${ctx}`);
  }
});
test("audit (delta): the selection tool gets the tip's Audit-Head; changed plus not-run paths are the only ones run", () => {
  const f = D.deltaRepo();
  D.observeAll(f, ["tests/a.sh", "tests/b.sh", "tests/c.sh"]);
  fs.writeFileSync(f.p.notRun, "tests/c.sh\n");
  const tan = D.logTan(["tests/a.sh", "tests/b.sh", "tests/c.sh"]);
  const seen = [];
  const r = D.runAudit(f, { tan, dryRun: true, selectLaunch: (req) => { seen.push(req); return { status: 0, stdout: "tests/b.sh\n", stderr: "", signal: null }; } });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  assert.equal(seen.length, 1, ctx);
  assert.ok(seen[0].args.includes(f.h0), `origin = the tip's Audit-Head: ${JSON.stringify(seen[0].args)}`);
  assert.deepEqual(D.ran(tan), ["tests/b.sh", "tests/c.sh"], ctx);
});
test("audit (delta, published): a delta run that publishes records this run's HEAD in last-run", () => {
  const f = D.deltaRepo();
  D.observeAll(f, ["tests/a.sh", "tests/b.sh"]);
  fs.writeFileSync(f.p.lastRun, `${f.h0}\n`);
  const tip = D.tipOf(f);
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const r = D.runAudit(f, { tan, selectLaunch: () => ({ status: 0, stdout: "tests/b.sh\n", stderr: "", signal: null }) });
  const ctx = `${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  assert.ok(r.lines.some((l) => l.startsWith("delta run from ")), `a delta run: ${ctx}`);
  assert.notEqual(D.tipOf(f), tip, `published: ${ctx}`);
  assert.equal(fs.readFileSync(f.p.lastRun, "utf8").trim(), f.h1, `last-run = this run's HEAD: ${ctx}`);
});
test("audit --full: no selection tool call, every plan path runs, even with a recent done generation", () => {
  const f = D.deltaRepo();
  D.observeAll(f, ["tests/a.sh", "tests/b.sh"]);
  const tan = D.logTan(["tests/a.sh", "tests/b.sh"]);
  const r = D.runAudit(f, { tan, dryRun: true, full: true, selectLaunch: D.noLaunch });
  assert.equal(r.code, 0, `${r.error || ""}\n${r.lines.join("\n")}`);
  assert.deepEqual(D.ran(tan), ["tests/a.sh", "tests/b.sh"]);
});
caseEnd();

caseBegin("delta-audit-real-select-tests", "bin/lib/audit-test-debt/targets.js");
// The fixture checkout sits under %TEMP%, so on Windows the script answers through the MSYS /tmp mount.
test("audit (delta): the real bin/select-tests.sh maps a changed source to its test as a repo-relative path", () => {
  const settings = { tests: { dir: "tests", categorization: "flat", testHarness: "off", caseMarker: "off" } };
  const f = D.deltaRepo({ ".agents.json": `${JSON.stringify(settings)}\n`, "bin/widget.sh": D.PASSING, "tests/widget.sh": D.PASSING });
  S.commit(f.repo, { "bin/widget.sh": `${D.PASSING}# changed\n` }, "change widget");
  S.sh(f.repo, "push", "-q", "origin", "main");
  const plan = ["tests/a.sh", "tests/b.sh", "tests/widget.sh"];
  D.observeAll(f, plan);
  const tan = D.logTan(plan);
  // selectLaunch left out: audit() starts the script with its own launch.
  const r = D.runAudit(f, { tan, dryRun: true });
  assert.equal(r.code, 0, `${r.error || ""}\n${r.lines.join("\n")}`);
  assert.deepEqual(D.ran(tan), ["tests/widget.sh"], r.lines.join("\n"));
});
caseEnd();
