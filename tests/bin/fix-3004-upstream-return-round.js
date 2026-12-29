// Tests: bin/lib/codex-review-loop/review-rounds-store.js, hooks/workflow-state/reentry/reenters.js
// Tags: layer:TL2, scope:issue-specific, issue-3004, review-loop, reentry
"use strict";
// #3004: after a detail review round, an upstream return (RESET_FROM, then the `return` command) must
// start the next detail review at round 1 again, whichever step it returns to.
// The real bin/review-loop-upstream (bash) is exercised as a step of the procedure, but it is not listed
// in the Tests header: the language-match gate refuses a bash source in a JS test.
// TL3 gap (what this test does NOT catch):
// - a live codex review of the reworked plan, and the main conversation issuing the sentinel
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const X = require("../hooks/feature-3143-reentry/fixture");
const { runMark, bashPayload } = require("../lib/workflow-mark-output");

const { F } = X;
const E = X.env("f3004");
after(() => { E.cleanup(); restore(); });

const FORMAT = "detail-plan";
const TARGETS = ["clarify_intent", "outline", "detail"];
const store = () => F.mod("bin/lib/codex-review-loop/review-rounds-store.js");

// sh(script, args) — one bin/ shell entry point run in the fixture repo.
function sh(script, args) {
  const r = spawnSync("bash", [F.fwd(path.join(F.ROOT, "bin", script)), ...args], { cwd: E.REPO, env: X.childEnv(E), encoding: "utf8", timeout: 60000 });
  return { status: r.status, out: `${r.error || ""}${r.stdout}${r.stderr}` };
}
// ledgerRound1(sid) -> the three concern-ledger runs of one round 1 review.
function ledgerRound1(sid) {
  const report = F.fwd(path.join(E.BASE, `report-${sid}.txt`));
  fs.writeFileSync(report, "C1. [HIGH] the outline misses a requirement\n");
  const ids = ["--plans-dir", F.fwd(process.env.WORKFLOW_PLANS_DIR), "--session-id", sid, "--format", FORMAT, "--round", "1"];
  return [
    ["begin-round", []],
    ["stage", ["--producer", "review-plan-codex", "--exec", "PERFORMED", "--parser", "numbered", "--from-report", report]],
    ["reduce", []],
  ].map(([sub, extra]) => sh("concern-ledger", [sub, ...ids, ...extra]));
}
const round = (sid) => {
  const r = store().nextRound({ sid, format: FORMAT, stateSid: sid });
  return [r.round, r.reentry];
};

// flow(target) — a round 1 review of a pending detail, then the whole return, observed at each point.
const flows = new Map();
function flow(target) {
  if (flows.has(target)) return flows.get(target);
  const sid = `r3004-${target}`;
  F.seed(sid, F.completeRange("workflow_init", "detail"), { cwd: E.REPO });
  const seen = { ledger: ledgerRound1(sid), detail: X.statusOf(sid, "detail"), empty: round(sid) };
  store().appendRow({
    sid, format: FORMAT, round: 1, exit: 0, verdict: "NEEDS_REVISION", source: "codex", run_id: "3004000000000001",
    fingerprint: "f".repeat(64), writer_sid: sid, state_sid: sid, untilSeq: null, untilAt: new Date().toISOString(),
  });
  seen.before = round(sid);
  const cmd = X.resetCmd(target, "upstream return for the 3004 fixture");
  const mark = runMark(bashPayload(cmd, { sid, cwd: E.REPO }), { env: X.childEnv(E), cwd: E.REPO });
  seen.mark = `code=${mark.code} out=${mark.stdout} err=${mark.stderr}`;
  seen.resets = X.ofKind(sid, "reset").map((e) => e.from_step);
  seen.target = X.statusOf(sid, target);
  seen.returned = sh("review-loop-upstream", ["return", "--session", sid, "--to", target, "--from-format", FORMAT]);
  seen.after = round(sid);
  process.stdout.write(`observed ${target}: before=${JSON.stringify(seen.before)} return_rc=${seen.returned.status} after=${JSON.stringify(seen.after)}\n`);
  flows.set(target, seen);
  return seen;
}

caseBegin("round-choice-across-the-return", "bin/lib/codex-review-loop/review-rounds-store.js");
for (const target of TARGETS) {
  test(`${target}: the round 1 ledger is written (precondition)`, () => {
    for (const r of flow(target).ledger) assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(flow(target).empty[0], 1, "the ledger alone already counts as a round");
  });
  test(`${target}: nextRound is 2 before the return`, () => assert.strictEqual(flow(target).before[0], 2));
  test(`${target}: the return command exits 0`, () => assert.strictEqual(flow(target).returned.status, 0, flow(target).returned.out));
  test(`${target}: nextRound is 1 after the return`, () => assert.strictEqual(flow(target).after[0], 1));
}
caseEnd();

caseBegin("reviewed-pending-detail-reenters", "hooks/workflow-state/reentry/reenters.js");
for (const target of TARGETS) {
  test(`${target}: detail is pending before the return (precondition)`, () => assert.strictEqual(flow(target).detail, "pending"));
  test(`${target}: the reset leaves the target pending`, () => {
    assert.deepStrictEqual(flow(target).resets, [target], flow(target).mark);
    assert.strictEqual(flow(target).target, "pending", flow(target).mark);
  });
  test(`${target}: the reviewed, still pending detail reenters once`, () =>
    assert.deepStrictEqual([flow(target).before[1], flow(target).after[1]], [0, 1]));
}
caseEnd();
