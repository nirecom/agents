#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/audit.js, bin/lib/audit-test-debt/pr.js, bin/lib/audit-test-debt/flaky-streak.js, bin/lib/audit-test-debt/missing-files.js
// Tags: TL1, TL2, scope:issue-specific, test-debt, audit, ledger, flaky
// #2488 — which rows bin/audit-test-debt takes out of the test debt ledger: a flaky row after seven nights of
// PASS, and an xfail / heavy row whose test file is gone. Each run costs real git work, so the cases share one
// fixture and one run each; every case writes the consecutive-PASS record it starts from. The record's own
// rules live in ./feature-2488-audit-test-debt-row-removal/night-streaks.js.
// TL3 gap: seven real nights are not waited for; the record's earlier nights are planted with a past date.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
const D = require("./feature-2488-audit-test-debt/_delta");
const { DRY } = require("./feature-2488-audit-test-debt/_cli");
const { LEDGER_REL, BRANCH, PAST, PLAN, PLANTED, GONE, STAYING, LATER, ledgerLib, flakyRow, fixture, streakFile, plantStreaks,
  streaks, today, run, setCtl, says, recorded } = require("./feature-2488-audit-test-debt-row-removal/_fixture");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

require("./feature-2488-audit-test-debt-row-removal/night-streaks");

caseBegin("dry-run-diff-drops-rows-of-missing-files", "bin/lib/audit-test-debt/audit.js");
let dry = null;
// dryRun() -> {r, due, bad}: one --dry-run in which bad.sh fails, with the records it left; shared with the next case.
function dryRun() {
  if (dry) return dry;
  const f = fixture();
  plantStreaks(f, PLANTED);
  setCtl(f, "fail", "bad.sh\n");
  const r = run(f, DRY);
  setCtl(f, "fail", null);
  assert.equal(r.status, 0, r.out);
  dry = { r, due: streaks(f).get("tests/due.sh"), bad: streaks(f).get("tests/bad.sh") };
  return dry;
}
test("--dry-run: the diff drops the xfail and heavy rows of missing files and no staying row", () => {
  const { r } = dryRun();
  const removed = r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("- "));
  assert.ok(!removed.some((l) => /gone-long|kept/.test(l)), `the diff keeps the staying rows: ${r.out}`);
  for (const e of GONE) {
    assert.ok(removed.some((l) => l.startsWith(`- ${e.kind} ${e.node} ${e.path} `)), `the diff drops ${S.keyOf(e)}: ${r.out}`);
  }
});
caseEnd();

caseBegin("dry-run-records-the-reset-only", "bin/lib/audit-test-debt/flaky-streak.js");
test("--dry-run: a PASS is not counted and a FAIL resets", () => {
  const { r, due, bad } = dryRun();
  assert.deepEqual(due, [6, PAST], "the PASS is not counted");
  assert.ok(bad[0] === 0 && r.days.includes(bad[1]), `the FAIL resets: ${JSON.stringify(bad)}`);
});
caseEnd();

caseBegin("refused-push-records-the-reset-only", "bin/lib/audit-test-debt/pr.js");
test("a push origin refuses: the run fails, a PASS is not counted and a FAIL resets", () => {
  const f = fixture();
  plantStreaks(f, PLANTED);
  const hooks = S.tmpDir("refuse").replace(/\\/g, "/");
  fs.writeFileSync(`${hooks}/pre-receive`, "#!/bin/sh\necho refused >&2\nexit 1\n", { mode: 0o755 });
  const tip = D.tipOf(f);
  setCtl(f, "fail", "bad.sh\n");
  S.sh(f.bare, "config", "core.hooksPath", hooks);
  let r;
  try { r = run(f, ["--node", "local"]); } finally { S.sh(f.bare, "config", "core.hooksPath", "/dev/null"); }
  setCtl(f, "fail", null);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /git push failed/, "the push is what failed");
  assert.equal(D.tipOf(f), tip, "nothing is published");
  assert.deepEqual(streaks(f).get("tests/due.sh"), [6, PAST], "the PASS is not counted");
  recorded(f, "tests/bad.sh", 0, r);
});
caseEnd();

caseBegin("invalid-run-leaves-the-record-alone", "bin/lib/audit-test-debt/flaky-streak.js");
test("a run with a HIT line leaves the consecutive-PASS record byte for byte", () => {
  const f = fixture();
  plantStreaks(f, PLANTED);
  const before = fs.readFileSync(streakFile(f), "utf8");
  setCtl(f, "fail", "bad.sh\n");
  setCtl(f, "hit", "");
  const r = run(f, ["--node", "local"]);
  setCtl(f, "hit", null);
  setCtl(f, "fail", null);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /run invalid: 1 HIT/);
  assert.equal(fs.readFileSync(streakFile(f), "utf8"), before);
});
caseEnd();

let published = null;
// publishedRun() -> {f, r, rows}: one published audit, shared by the cases below; main gains later.sh meanwhile.
function publishedRun() {
  if (published) return published;
  const f = fixture();
  plantStreaks(f, [["tests/due.sh", 6, PAST]]);
  setCtl(f, "advance", `${f.later}\n`);
  const r = run(f, ["--node", "local"]);
  setCtl(f, "advance", null);
  assert.equal(r.status, 0, r.out);
  assert.equal(S.sh(f.bare, "rev-parse", "main"), f.later, "origin's main moved while the suite ran");
  const rows = ledgerLib.parse(S.sh(f.bare, "show", `${BRANCH}:${LEDGER_REL}`) + "\n").map(S.keyOf);
  published = { f, r, rows };
  return published;
}
const has = (p, e) => p.rows.includes(S.keyOf(e));

caseBegin("flaky-row-removed-on-the-seventh-night", "bin/lib/audit-test-debt/flaky-streak.js");
test("published: the seventh PASS in a row removes the flaky row, reports it, and is recorded", () => {
  const p = publishedRun();
  assert.ok(!has(p, flakyRow("tests/due.sh")), `the row is gone: ${p.r.out}`);
  says(p.r, "removed flaky: tests/due.sh (7 consecutive PASS)");
  recorded(p.f, "tests/due.sh", 7, p.r);
});
test("published: a flaky row without a record stays after one PASS, which counts 1", () => {
  const p = publishedRun();
  assert.ok(has(p, flakyRow("tests/young.sh")), `the row stays: ${p.r.out}`);
  recorded(p.f, "tests/young.sh", 1, p.r);
});
caseEnd();

caseBegin("branch-only-flaky-row-removed-by-one-pass", "bin/lib/audit-test-debt/audit.js");
test("published: a flaky row that only the audit branch holds goes after one PASS", () => {
  const p = publishedRun();
  assert.ok(!has(p, flakyRow("tests/branch-only.sh")), p.r.out);
});
caseEnd();

caseBegin("rows-of-missing-files-removed", "bin/lib/audit-test-debt/audit.js");
test("published: the xfail and heavy rows of a missing file go on every node, each file reported", () => {
  const p = publishedRun();
  assert.deepEqual(GONE.filter((e) => has(p, e)).map(S.keyOf), [], p.r.out);
  for (const f of ["tests/gone.sh", "tests/gone-worker.sh"]) says(p.r, `removed: ${f} (no such file)`);
});
test("published: the rows of existing files and every long row of another node stay", () => {
  const p = publishedRun();
  assert.deepEqual(STAYING.filter((e) => !has(p, e)).map(S.keyOf), [], p.r.out);
});
caseEnd();

caseBegin("file-added-to-base-during-the-run-keeps-its-row", "bin/lib/audit-test-debt/pr.js");
test("published: a row whose file reached main after the audit started stays", () => {
  const p = publishedRun();
  assert.ok(has(p, LATER), p.r.out);
});
caseEnd();

// The audit starts at 00:30 in Tokyo, when UTC is still on the day before, and its suite ends at noon the next
// day: only the start's host-local date is START_DAY.
const START = Date.UTC(2026, 2, 10, 15, 30);
const START_DAY = "2026-03-11";
const SUITE_END = Date.UTC(2026, 2, 12, 3, 0);
const SUITE_END_DAY = "2026-03-12";
// overnight(f, o, failing) -> runAudit's answer for one audit that starts at START and whose suite ends at SUITE_END.
function overnight(f, o, failing) {
  const tan = D.logTan(PLAN, failing);
  const suite = tan.runSuite;
  tan.runSuite = (req) => {
    const res = suite(req);
    if (!req.args.includes("--print-plan")) mock.timers.setTime(SUITE_END);
    return res;
  };
  const tz = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
  mock.timers.enable({ apis: ["Date"], now: START });
  try {
    assert.equal(today(), START_DAY, "the fixture clock starts on the start day");
    const r = D.runAudit(f, Object.assign({ tan, full: true }, o));
    assert.equal(today(), SUITE_END_DAY, "the clock moved to the next day during the suite");
    return r;
  } finally {
    mock.timers.reset();
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
}
const OVERNIGHT = [
  { name: "--dry-run, a FAIL", dryRun: true, failing: ["tests/bad.sh"], p: "tests/bad.sh", want: [0, START_DAY] },
  { name: "published, a PASS", dryRun: false, failing: [], p: "tests/young.sh", want: [1, START_DAY] },
];

caseBegin("record-is-dated-on-the-local-start-day", "bin/lib/audit-test-debt/audit.js");
for (const { name, dryRun: dryRunMode, failing, p, want } of OVERNIGHT) {
  test(`${name}: an audit that runs past midnight dates the record on the host-local day it started`, () => {
    const f = fixture();
    plantStreaks(f, PLANTED);
    const r = overnight(f, { dryRun: dryRunMode }, failing);
    assert.equal(r.code, 0, `${name}: ${r.error || ""}\n${r.lines.join("\n")}`);
    assert.deepEqual(streaks(f).get(p), want, name);
  });
}
caseEnd();

// unreadableTree(f, fromPublish) — git whose tree listing of the base rev fails, from the start or only once a
// publish attempt has fetched. The audit's first `fetch --prune` runs in the audited repo and a publish attempt's
// in the audit checkout, so only the latter arms it. A listing of HEAD (the long verdicts) keeps working; .refused
// counts the failed ones.
function unreadableTree(f, fromPublish) {
  let armed = !fromPublish;
  const inCheckout = (opts) => Boolean(opts && opts.cwd) && path.resolve(opts.cwd) === path.resolve(f.p.checkout);
  const git = (args, opts) => {
    if (args[0] === "fetch" && args.includes("--prune") && inCheckout(opts)) armed = true;
    if (!armed || args[0] !== "ls-tree" || args.includes("HEAD")) return S.realGit(args, opts);
    git.refused++;
    return { status: 128, stdout: "", stderr: "fatal: not a tree object" };
  };
  git.refused = 0;
  return git;
}
const UNREADABLE = [
  { name: "--dry-run", dryRun: true, fromPublish: false },
  { name: "a published run", dryRun: false, fromPublish: false },
  { name: "a publish attempt after its fetch", dryRun: false, fromPublish: true },
];

// These come last: until the failure is honoured, such a run publishes and moves the shared audit branch.
caseBegin("unreadable-base-tree-fails-the-run", "bin/lib/audit-test-debt/audit.js");
for (const { name, dryRun: dryRunMode, fromPublish } of UNREADABLE) {
  test(`${name}: a base tree that cannot be listed fails the run and pushes nothing`, () => {
    const f = fixture();
    const tip = D.tipOf(f);
    const git = unreadableTree(f, fromPublish);
    const r = D.runAudit(f, { tan: D.logTan(PLAN), full: true, dryRun: dryRunMode, git });
    const ctx = `${name}: ${r.error || ""}\n${r.lines.join("\n")}`;
    assert.ok(git.refused > 0, `the base tree was listed: ${ctx}`);
    // In process audit() may throw instead of answering a code; cli.js turns the throw into exit 1.
    assert.notEqual(r.code, 0, `the run fails: ${ctx}`);
    assert.equal(D.tipOf(f), tip, `nothing is pushed: ${ctx}`);
    if (fromPublish) assert.ok(r.lines.some((l) => l.startsWith("test debt ledger diff")), `the failure came after the diff: ${ctx}`);
    else assert.ok(!r.lines.some((l) => /no such file|^\s*- .*gone/.test(l)), `no row is reported removed: ${ctx}`);
  });
}
caseEnd();
