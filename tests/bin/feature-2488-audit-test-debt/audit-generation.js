"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-bash-path.js for #3291: audit.js end to end with an injected
// node and selection-tool launch. D3: last-marker, observed.tsv and not-run.txt change only after a publish lands.
// D7: a new xfail pin's range starts at last-ok, else the path's observed sha, else Audit-Full-Done-Head, else
// baseline (last-run is no longer a start). D1: `fetch --prune` runs before the marker is read, --force / --full too.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
const D = require("./_delta");

const PLAN = ["tests/a.sh", "tests/b.sh", "tests/c.sh"];
const quiet = () => ({ status: 0, stdout: "", stderr: "", signal: null });
// seedState(f) — a previous published run: observed.tsv, not-run.txt naming tests/c.sh, and last-marker.
function seedState(f) {
  assert.equal(typeof f.p.lastMarker, "string", "statePaths names last-marker (#3291 D3)");
  D.observeAll(f, PLAN);
  fs.writeFileSync(f.p.notRun, "tests/c.sh\n");
  fs.writeFileSync(f.p.lastMarker, `${D.trailers({ head: f.h0, started: f.started })}\n`);
  return Object.fromEntries(["observed", "notRun", "lastMarker"].map((k) => [k, fs.readFileSync(f.p[k], "utf8")]));
}
function sameState(f, before, label) {
  for (const [k, text] of Object.entries(before)) assert.equal(fs.readFileSync(f.p[k], "utf8"), text, `${label}: ${k} changed`);
}
// rivalForge(f) — every open-PR lookup moves origin's audit branch, so each leased push is refused.
function rivalForge(f) {
  const dir = path.join(S.tmpDir("rival3291"), "r");
  S.sh(path.dirname(dir), "clone", "-q", "-b", D.BRANCH, f.bare, dir);
  S.sh(dir, "config", "core.hooksPath", "/dev/null");
  let n = 0;
  return { createPullRequest: () => assert.fail("no PR after a lost lease"),
    openPullRequestForBranch: () => { S.commit(dir, { "rival.txt": `${++n}\n` }, "rival"); S.sh(dir, "push", "-q", "origin", D.BRANCH); return { number: 2, url: "u" }; } };
}

caseBegin("audit-state-written-after-publish-only", "bin/lib/audit-test-debt/audit.js");
test("audit: --dry-run keeps not-run.txt / observed.tsv / last-marker, and the next run still selects the not-run path", () => {
  const f = D.deltaRepo();
  const before = seedState(f);
  for (const label of ["dry run 1", "dry run 2"]) {
    const tan = D.logTan(PLAN);
    const r = D.runAudit(f, { tan, dryRun: true, selectLaunch: quiet });
    assert.equal(r.code, 0, `${label}: ${r.error || ""}\n${r.lines.join("\n")}`);
    assert.deepEqual(D.ran(tan), ["tests/c.sh"], `${label}: the last published not-run path runs`);
    sameState(f, before, label);
  }
});
test("audit: a publish that loses every lease retry keeps the three state files; the next run selects the not-run path", () => {
  const f = D.deltaRepo();
  const before = seedState(f);
  const r = D.runAudit(f, { tan: D.logTan(PLAN), forge: rivalForge(f), selectLaunch: quiet });
  assert.equal(r.code, 1, `${r.error || ""}\n${r.lines.join("\n")}`);
  sameState(f, before, "conflict");
  const tan = D.logTan(PLAN);
  const next = D.runAudit(f, { tan, dryRun: true, selectLaunch: quiet });
  assert.equal(next.code, 0, `${next.error || ""}\n${next.lines.join("\n")}`);
  assert.ok(D.ran(tan).includes("tests/c.sh"), `the not-run path runs next: ${D.ran(tan)}`);
});
caseEnd();

// rangeFixture() — an audited repo whose main is c0 -> c1 -> c2 (HEAD).
function rangeFixture() {
  const f = S.auditedRepo({ "tests/a.sh": D.PASSING });
  const c0 = S.sh(f.repo, "rev-parse", "HEAD");
  const c1 = S.commit(f.repo, { "docs/1.txt": "1\n" }, "c1");
  const c2 = S.commit(f.repo, { "docs/2.txt": "2\n" }, "c2");
  S.sh(f.repo, "push", "-q", "origin", "main");
  return Object.assign(f, { c0, c1, c2, p: S.lib("state").statePaths({ cacheDir: f.cache, node: "local" }) });
}
// timeoutTan() — logTan whose batch reports tests/a.sh TIMEOUT (a heavy verdict, never re-run as xfail).
function timeoutTan() {
  const tan = D.logTan(["tests/a.sh"]);
  const run = tan.runSuite;
  tan.runSuite = (req) => {
    const r = run(req);
    if (req.args.includes("--print-plan")) return r;
    return Object.assign({}, r, { status: 1, stdout: r.stdout.replace(/^PASS: (.*tests\/a\.sh)$/m, "TIMEOUT: $1") });
  };
  return tan;
}
// rangeOf(f, seed, kind) -> the range of the new <kind> pin of tests/a.sh in one --full --dry-run: xfail = a.sh
// fails twice, heavy = a.sh times out. seed = {lastOk, observed, doneHead, lastRun}: shas planted before the run.
// node overrides the node that <kind> picks.
function rangeOf(f, seed, kind = "xfail", node = null) {
  assert.equal(typeof f.p.lastMarker, "string", "statePaths names last-marker (#3291 D3)");
  fs.rmSync(f.p.root, { recursive: true, force: true });
  fs.mkdirSync(f.p.root, { recursive: true });
  if (seed.lastOk) fs.writeFileSync(f.p.lastOk, `${kind}\ttests/a.sh\t${seed.lastOk}\n`);
  if (seed.observed) fs.writeFileSync(f.p.observed, `tests/a.sh\t${seed.observed}\t1\n`);
  if (seed.lastRun) fs.writeFileSync(f.p.lastRun, `${seed.lastRun}\n`);
  if (seed.doneHead) fs.writeFileSync(f.p.lastMarker, `${D.trailers({ head: f.c0, started: 1, doneHead: seed.doneHead })}\n`);
  const tan = node || (kind === "heavy" ? timeoutTan() : D.logTan(["tests/a.sh"], ["tests/a.sh"]));
  const r = D.runAudit(f, { tan, dryRun: true, full: true, selectLaunch: D.noLaunch });
  const ctx = `${kind} ${JSON.stringify(seed)} ${r.error || ""}\n${r.lines.join("\n")}`;
  assert.equal(r.code, 0, ctx);
  const re = new RegExp(`^\\+ ${kind} local tests/a\\.sh \\(file\\) pinned (\\S+) `);
  const m = r.lines.map((l) => re.exec(l.trim())).find(Boolean);
  assert.ok(m, `no new ${kind} pin of tests/a.sh: ${ctx}`);
  return m[1];
}

caseBegin("audit-new-pin-range-start-order", "bin/lib/audit-test-debt/audit.js");
test("audit: a new pin's range starts at last-ok, then the observed sha, then Audit-Full-Done-Head, else baseline (table)", () => {
  const f = rangeFixture();
  const s = S.short;
  const rows = [
    [{ lastOk: f.c1, observed: f.c0, doneHead: f.c0 }, `${s(f.c1)}..${s(f.c2)}`, "last-ok first"],
    [{ observed: f.c1, doneHead: f.c0, lastRun: f.c0 }, `${s(f.c1)}..${s(f.c2)}`, "observed sha second"],
    [{ doneHead: f.c0, lastRun: f.c1 }, `${s(f.c0)}..${s(f.c2)}`, "Done-Head third, last-run ignored"],
    [{ lastRun: f.c1 }, "baseline", "none: baseline, last-run ignored"],
  ];
  for (const [seed, want, label] of rows) assert.equal(rangeOf(f, seed), want, label);
});
// D7: both rangeFor callers (xfail, heavy) put last-ok ahead of the observed sha and Audit-Full-Done-Head.
test("audit: last-ok precedes the observed sha and Done-Head in both the xfail and the heavy rangeFor", () => {
  const f = rangeFixture();
  const seed = { lastOk: f.c1, observed: f.c0, doneHead: f.c0 };
  for (const kind of ["xfail", "heavy"]) assert.equal(rangeOf(f, seed, kind), `${S.short(f.c1)}..${S.short(f.c2)}`, kind);
});
// A measured HARD row (not a TIMEOUT) with enough samples and no last-ok still has an earlier audit to start from.
test("audit: a new measured heavy row without last-ok starts at the observed sha, then Audit-Full-Done-Head, else baseline", () => {
  const f = rangeFixture();
  const s = S.short;
  const rows = [
    [{ observed: f.c1, doneHead: f.c0 }, `${s(f.c1)}..${s(f.c2)}`, "observed sha"],
    [{ doneHead: f.c0 }, `${s(f.c0)}..${s(f.c2)}`, "Done-Head"],
    [{}, "baseline", "neither"],
  ];
  for (const [seed, want, label] of rows) assert.equal(rangeOf(f, seed, "heavy", D.plantingTan({ "tests/a.sh": 200 })), want, label);
});
caseEnd();

caseBegin("audit-fetch-prune-before-marker", "bin/lib/audit-test-debt/audit.js");
test("audit: --force and --full still run `fetch --prune` before the audit branch marker is read", () => {
  for (const flag of ["force", "full"]) {
    const f = D.deltaRepo();
    const git = S.gitRecorder();
    const r = D.runAudit(f, { tan: D.logTan(["tests/a.sh"]), dryRun: true, [flag]: true, git,
      selectLaunch: flag === "full" ? D.noLaunch : quiet });
    const calls = git.calls.map((c) => c.args);
    const ctx = `${flag}: ${r.error || ""}\n${calls.map((a) => a.join(" ")).join("\n")}`;
    assert.equal(r.code, 0, ctx);
    const prune = calls.findIndex((a) => a[0] === "fetch" && a.includes("--prune"));
    const read = calls.findIndex((a) => a.some((x) => String(x).includes(`origin/${D.BRANCH}`)));
    assert.ok(prune >= 0, `a fetch --prune ran: ${ctx}`);
    assert.ok(read >= 0, `the marker was read: ${ctx}`);
    assert.ok(prune < read, `fetch --prune before the marker read: ${ctx}`);
  }
});
caseEnd();
