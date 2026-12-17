"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-checkout-pr.js for #3291 D2 / D5: pr.js writes and reads the
// five full-generation trailers (a missing or broken one reads as full: null, the old three stay), and
// branchLedger({git, cwd, base, ledgerRel, branch, forge}) -> {baseLedger, latest, open} lays the unmerged audit
// branch's delta over the base ledger. The origin is a local bare repo; the forge is an injected stub.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
const ledgerLib = require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
// Assumed interface: publishAudit({..., full}) with full = {mode, started, startHead, state, doneHead} writes Audit-Mode,
// Audit-Full-Started, -Start-Head, -State and -Done-Head after the old three; readAuditMarker(...).full is that object.

const LEDGER_REL = "tests/test-debt-ledger.tsv";
const BRANCH = "audit-test-debt/local";

// clone() -> {bare, checkout, main}: an origin with main only, and a clone of it.
function clone(ledger = []) {
  const bare = path.join(S.tmpDir("tr-origin"), "o.git");
  S.sh(path.dirname(bare), "init", "-q", "--bare", bare);
  S.sh(bare, "config", "core.hooksPath", "/dev/null");
  const seed = S.newRepo("tr-seed");
  const main = S.commit(seed, { [LEDGER_REL]: ledgerLib.serialize(ledger) }, "init ledger");
  S.sh(seed, "push", "-q", bare, "main");
  S.sh(bare, "symbolic-ref", "HEAD", "refs/heads/main");
  const checkout = path.join(S.tmpDir("tr-co"), "checkout");
  S.sh(path.dirname(checkout), "clone", "-q", bare, checkout);
  S.sh(checkout, "config", "core.hooksPath", "/dev/null");
  return { bare, checkout, main };
}
const NO_FORGE = { openPullRequestForBranch: () => null, createPullRequest: () => null };
const FULL = (head) => ({ mode: "delta", started: 1772000000, startHead: head, state: "done", doneHead: head });
const marker = (o) => {
  S.sh(o.checkout, "fetch", "-q", "--prune", "origin");
  return S.lib("pr").readAuditMarker({ git: S.realGit, cwd: o.checkout, node: "local" });
};
// pushTip(o, trailerText) — a marker-only commit with these trailers as origin's audit branch tip.
function pushTip(o, text) {
  S.sh(o.checkout, "checkout", "-q", "-b", BRANCH);
  S.sh(o.checkout, "commit", "-q", "--allow-empty", "-m", `marker\n\n${text}`);
  S.sh(o.checkout, "push", "-q", "origin", BRANCH);
  S.sh(o.checkout, "checkout", "-q", "main");
}

caseBegin("pr-full-generation-trailers-round-trip", "bin/lib/audit-test-debt/pr.js");
test("pr: publishAudit with full writes the five generation trailers; readAuditMarker reads them back as .full", () => {
  const o = clone();
  const r = S.lib("pr").publishAudit({ checkoutDir: o.checkout, node: "local", base: "main", ledgerRel: LEDGER_REL, head: o.main,
    complete: true, notRun: 2, nextOf: (latest) => latest, forge: NO_FORGE, git: S.realGit, full: FULL(o.main) });
  assert.equal(r.pushed, true, r.message);
  const body = S.sh(o.bare, "log", "-1", "--format=%(trailers:only,unfold)", BRANCH);
  for (const k of ["Audit-Head", "Audit-Complete", "Audit-Not-Run", "Audit-Mode", "Audit-Full-Started", "Audit-Full-Start-Head",
    "Audit-Full-State", "Audit-Full-Done-Head"]) assert.match(body, new RegExp(`^${k}: \\S+$`, "m"), `${k} missing:\n${body}`);
  assert.deepEqual(marker(o), { head: o.main, complete: true, notRun: 2, full: FULL(o.main) });
});
test("pr: Audit-Full-Done-Head none and state running read back as written", () => {
  const o = clone();
  const full = { mode: "full", started: 1772000001, startHead: o.main, state: "running", doneHead: "none" };
  pushTip(o, `Audit-Head: ${o.main}\nAudit-Complete: no\nAudit-Not-Run: 0\nAudit-Mode: full\nAudit-Full-Started: 1772000001\n`
    + `Audit-Full-Start-Head: ${o.main}\nAudit-Full-State: running\nAudit-Full-Done-Head: none`);
  assert.deepEqual(marker(o).full, full);
});
caseEnd();

caseBegin("pr-old-or-broken-tip-full-null", "bin/lib/audit-test-debt/pr.js");
test("pr: an old tip with only the three trailers reads as before plus full: null", () => {
  const o = clone();
  pushTip(o, `Audit-Head: ${o.main}\nAudit-Complete: yes\nAudit-Not-Run: 0`);
  assert.deepEqual(marker(o), { head: o.main, complete: true, notRun: 0, full: null });
});
test("pr: a broken generation trailer reads full: null and keeps Audit-Head / Audit-Complete", () => {
  const o = clone();
  pushTip(o, `Audit-Head: ${o.main}\nAudit-Complete: yes\nAudit-Not-Run: 0\nAudit-Mode: weekly\nAudit-Full-Started: 1772000000\n`
    + `Audit-Full-Start-Head: ${o.main}\nAudit-Full-State: done\nAudit-Full-Done-Head: ${o.main}`);
  const m = marker(o);
  assert.equal(m.head, o.main);
  assert.equal(m.complete, true);
  assert.equal(m.full, null);
});
caseEnd();

caseBegin("pr-branch-ledger-overlays-unmerged-delta", "bin/lib/audit-test-debt/pr.js");
const row = (p) => S.entry({ path: p, flaky: "0" });
test("pr: branchLedger lays the unmerged audit branch's added row over the base ledger; open comes from the forge", () => {
  const o = clone([row("tests/base.sh")]);
  S.sh(o.checkout, "checkout", "-q", "-b", BRANCH);
  S.commit(o.checkout, { [LEDGER_REL]: ledgerLib.serialize([row("tests/base.sh"), row("tests/branch.sh")]) }, "audit");
  S.sh(o.checkout, "push", "-q", "origin", BRANCH);
  S.sh(o.checkout, "checkout", "-q", "main");
  S.sh(o.checkout, "fetch", "-q", "--prune", "origin");
  const pr = { number: 4, url: "https://forge.invalid/pr/4" };
  const r = S.lib("pr").branchLedger({ git: S.realGit, cwd: o.checkout, base: "main", ledgerRel: LEDGER_REL, branch: BRANCH,
    forge: { openPullRequestForBranch: () => pr } });
  assert.deepEqual(r.baseLedger.map((e) => e.path), ["tests/base.sh"]);
  assert.deepEqual(r.latest.map((e) => e.path).sort(), ["tests/base.sh", "tests/branch.sh"]);
  assert.deepEqual(r.open, pr);
});
test("pr: branchLedger with no audit branch answers the base ledger as latest and open null", () => {
  const o = clone([row("tests/base.sh")]);
  const r = S.lib("pr").branchLedger({ git: S.realGit, cwd: o.checkout, base: "main", ledgerRel: LEDGER_REL, branch: BRANCH, forge: NO_FORGE });
  assert.deepEqual(r.latest.map((e) => e.path), ["tests/base.sh"]);
  assert.equal(r.open, null);
});
caseEnd();
