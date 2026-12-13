"use strict";
// Tests: bin/vscode-cc-repair/cli.js, bin/vscode-cc-repair/prune/stamp.js
// Tags: TL2, bin, vscode, prune, prune-stamp, incremental, scope:issue-specific
// #2508 S6: the prune stamp (<home>/.claude/vscode-cc-repair/prune-stamp.json) drives the
// incremental/full choice. A missing, broken, wrong-version, non-numeric or future stamp forces
// a full scan; baseMs = t0 - 10min after every successful run; fullScanMs = t0 only after a full
// scan; VSCODE_CC_PRUNE_FULL_SCAN_HOURS (default 24, 0 = always full, invalid = warn + 24);
// a run without --prune-incremental or a failed run leaves the stamp as it was; an unwritable
// stamp dir costs one warning line and keeps the exit code.
// TL3 gap: the real ~/.claude tree and real VS Code launches (fixture-approximated).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
after(() => {
  restoreIsolation();
  X.cleanup();
});

// prime(tag) -> env whose stamp was written by one successful incremental run.
function prime(tag) {
  const env = X.mkEnv(tag);
  const r = X.run(env, X.incArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(X.rootEntry(env), `the priming run writes one root entry: ${X.stampText(env)}`);
  return env;
}
const modeOf = (r) => {
  const m = X.modeLine(r.out);
  assert.ok(m, `prune-mode line present: ${r.out}\n${r.err}`);
  return m.mode;
};

caseBegin("invalid-stamp-forces-full-scan", "bin/vscode-cc-repair/prune/stamp.js");
test("invalid-stamp-forces-full-scan", () => {
  const fresh = X.mkEnv("missing");
  assert.strictEqual(modeOf(X.run(fresh, X.incArgs(fresh))), "full", "missing stamp -> full");
  const rows = [
    ["broken JSON", (env) => fs.writeFileSync(X.stampPath(env), "{not json")],
    ["version 2", (env) => {
      const s = X.readStamp(env);
      s.version = 2;
      fs.writeFileSync(X.stampPath(env), JSON.stringify(s));
    }],
    ["non-numeric baseMs", (env) => X.setRoot(env, { baseMs: "yesterday" })],
    ["future baseMs", (env) => X.setRoot(env, { baseMs: Date.now() + 2 * X.HOUR })],
    ["non-numeric fullScanMs", (env) => X.setRoot(env, { fullScanMs: "yesterday" })],
    ["future fullScanMs", (env) => X.setRoot(env, { fullScanMs: Date.now() + 2 * X.HOUR })],
  ];
  for (const [label, spoil] of rows) {
    const env = prime(`bad-${label.replace(/\W+/g, "-")}`);
    assert.strictEqual(modeOf(X.run(env, X.incArgs(env))), "incremental", `${label}: control is incremental before spoiling`);
    spoil(env);
    const r = X.run(env, X.incArgs(env));
    assert.strictEqual(r.code, 0, `${label}: ${r.err}`);
    assert.strictEqual(modeOf(r), "full", `${label} -> full`);
  }
});
caseEnd();

caseBegin("base-and-full-scan-recorded-after-success", "bin/vscode-cc-repair/prune/stamp.js");
test("base-and-full-scan-recorded-after-success", () => {
  const env = X.mkEnv("record");
  const first = X.run(env, X.incArgs(env));
  assert.strictEqual(first.code, 0, first.err);
  assert.strictEqual(modeOf(first), "full");
  const s = X.readStamp(env);
  assert.strictEqual(s.version, 1);
  const e1 = X.rootEntry(env);
  assert.ok(e1, "one root entry");
  assert.ok(e1.baseMs >= first.t0 - 10 * X.MIN && e1.baseMs <= first.t1 - 10 * X.MIN, `baseMs = t0 - 10min: ${e1.baseMs}`);
  assert.ok(e1.fullScanMs >= first.t0 && e1.fullScanMs <= first.t1, `fullScanMs = t0 after a full scan: ${e1.fullScanMs}`);
  const second = X.run(env, X.incArgs(env));
  assert.strictEqual(second.code, 0, second.err);
  assert.strictEqual(modeOf(second), "incremental", "a fresh stamp gives an incremental run");
  const e2 = X.rootEntry(env);
  assert.strictEqual(e2.fullScanMs, e1.fullScanMs, "an incremental run keeps fullScanMs");
  assert.ok(e2.baseMs >= second.t0 - 10 * X.MIN && e2.baseMs <= second.t1 - 10 * X.MIN, `baseMs advances on an incremental run: ${e2.baseMs}`);
});
caseEnd();

caseBegin("full-scan-hours-setting", "bin/vscode-cc-repair/prune/stamp.js");
test("full-scan-hours-setting", () => {
  const env = prime("hours");
  const zero = X.run(env, X.incArgs(env), { VSCODE_CC_PRUNE_FULL_SCAN_HOURS: "0" });
  assert.strictEqual(zero.code, 0, zero.err);
  assert.strictEqual(modeOf(zero), "full", "HOURS=0 -> always full");
  const bad = X.run(env, X.incArgs(env), { VSCODE_CC_PRUNE_FULL_SCAN_HOURS: "soon" });
  assert.strictEqual(bad.code, 0, bad.err);
  assert.strictEqual(modeOf(bad), "incremental", "an invalid value falls back to 24h (stamp is fresh)");
  const warn = bad.err.split(/\r?\n/).filter((l) => l.includes("VSCODE_CC_PRUNE_FULL_SCAN_HOURS"));
  assert.strictEqual(warn.length, 1, `one warning naming the setting: ${bad.err}`);
  X.setRoot(env, { fullScanMs: Date.now() - 25 * X.HOUR });
  const stale = X.run(env, X.incArgs(env));
  assert.strictEqual(modeOf(stale), "full", "now - fullScanMs >= 24h -> full under the default");
  X.setRoot(env, { fullScanMs: Date.now() - 3 * X.HOUR });
  const two = X.run(env, X.incArgs(env), { VSCODE_CC_PRUNE_FULL_SCAN_HOURS: "2" });
  assert.strictEqual(modeOf(two), "full", "HOURS=2 with a 3h-old full scan -> full");
});
caseEnd();

caseBegin("stamp-untouched-without-incremental", "bin/vscode-cc-repair/cli.js");
test("stamp-untouched-without-incremental", () => {
  const env = prime("explicit");
  const before = X.stampText(env);
  const r = X.run(env, X.pruneArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(X.stampText(env), before, "an explicit full prune leaves the stamp as it was");
  assert.doesNotMatch(r.out, /^prune-mode:/m);
});
caseEnd();

caseBegin("failed-run-leaves-stamp", "bin/vscode-cc-repair/cli.js");
test("failed-run-leaves-stamp", () => {
  const env = prime("failed");
  const before = X.stampText(env);
  fs.writeFileSync(path.join(env.ext, X.EXT_DIR, "extension.js"), X.BODY_TWO_FALSY);
  const r = X.run(env, X.incArgs(env));
  assert.strictEqual(r.code, 1, `patch failure exits 1: ${r.err}`);
  assert.strictEqual(X.stampText(env), before, "a failed run leaves the stamp unchanged");
  const none = X.mkEnv("failed-none", X.BODY_TWO_FALSY);
  assert.strictEqual(X.run(none, X.incArgs(none)).code, 1);
  assert.strictEqual(X.stampText(none), null, "a failed first run writes no stamp");
});
caseEnd();

// An observation failure in the prune (unclassified: a title-only copy over the 1 MiB read
// budget) fails the run and leaves the stamp byte-identical; an indeterminate copy (read in
// full, neither stub nor real) is not a failure, so the stamp still advances.
caseBegin("prune-observation-failure-leaves-stamp", "bin/vscode-cc-repair/cli.js");
test("prune-observation-failure-leaves-stamp", () => {
  const sid = require("node:crypto").randomUUID();
  const env = prime("unclassified");
  const before = X.stampText(env);
  X.session(path.join(env.projects, "a"), sid, "stub");
  const big = X.session(path.join(env.projects, "b"), sid, "stub");
  const title = `${JSON.stringify({ type: "custom-title", sessionId: sid, customTitle: "x".repeat(200) })}\n`;
  fs.appendFileSync(big, title.repeat(6000));
  const r = X.run(env, X.incArgs(env));
  assert.match(r.out, /^prune-summary: .* unclassified=1 /m, `the scenario reports one unclassified copy: ${r.out}`);
  assert.notStrictEqual(r.code, 0, "an unclassified copy fails the run");
  assert.strictEqual(X.stampText(env), before, "the stamp stays byte-identical after an observation failure");

  const sid2 = require("node:crypto").randomUUID();
  const ok = prime("indeterminate");
  const okBefore = X.stampText(ok);
  X.session(path.join(ok.projects, "a"), sid2, "stub");
  const ind = path.join(ok.projects, "b", `${sid2}.jsonl`);
  fs.mkdirSync(path.dirname(ind), { recursive: true });
  fs.writeFileSync(ind, `${JSON.stringify({ type: "summary", summary: "s" })}\n`);
  const r2 = X.run(ok, X.incArgs(ok));
  assert.strictEqual(r2.code, 0, `indeterminate is not a failure: ${r2.err}`);
  assert.match(r2.out, /^prune-summary: .* unclassified=0 .* failed=0$/m);
  assert.notStrictEqual(X.stampText(ok), okBefore, "control: the stamp advances when only indeterminate copies remain");
});
caseEnd();

caseBegin("unreadable-stamp-forces-full","bin/vscode-cc-repair/prune/stamp.js");
test("unreadable-stamp-forces-full", { skip: process.platform === "win32" || (process.getuid && process.getuid() === 0) ? "chmod 000 is not enforced here" : false }, () => {
  const env = prime("unreadable");
  fs.chmodSync(X.stampPath(env), 0o000);
  try {
    const r = X.run(env, X.incArgs(env));
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(modeOf(r), "full");
  } finally {
    fs.chmodSync(X.stampPath(env), 0o600);
  }
});
caseEnd();

caseBegin("unwritable-stamp-dir-warns-once", "bin/vscode-cc-repair/prune/stamp.js");
test("unwritable-stamp-dir-warns-once", () => {
  const env = X.mkEnv("unwritable");
  const control = X.run(env, X.pruneArgs(env));
  assert.strictEqual(control.code, 0, control.err);
  fs.mkdirSync(path.join(env.home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(env.home, ".claude", "vscode-cc-repair"), "not a dir");
  const r = X.run(env, X.incArgs(env));
  assert.strictEqual(r.code, control.code, `the exit code is unchanged: ${r.err}`);
  assert.ok(X.modeLine(r.out), `the run still reports its mode: ${r.out}`);
  const warn = r.err.split(/\r?\n/).filter(Boolean);
  assert.strictEqual(warn.length, 1, `exactly one warning line: ${r.err}`);
  assert.match(warn[0], /stamp/i, "the warning names the stamp");
});
caseEnd();
