"use strict";
// tests/skills/feature-3331-drivers-workflow-plan-security.js
// Tests: skills/review-plan-security/scripts/review-plan-security-driver.js, bin/codex-review-loop-next-action
// Tags: TL2, review-plan-security, skill-driver, directive-output, codex-review-loop, concern-triage, scope:issue-specific, issue-3331
// TL3 gap (what this test does NOT catch):
// - a real codex round, and its cap of 2 rounds, which belongs to the wrapper
// - the hook that grants a HIGH reject
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { H, make, relayed, notDone } = require("./feature-3331-drivers-workflow/kit");
const { envStub, assertReaches } = require("./feature-3331-drivers/env-stub");

const WRAPPER = "skills/review-plan-security/scripts/run-codex-review-loop.sh";
const K = make("review-plan-security", (W) => ({ wrapper: { rel: WRAPPER, stub: envStub(W, "wrapper") } }));
const { W, at, named, plan, stubs } = K;
after(W.cleanup);

// Assumed points: start | exit --result <rc of the wrapper> | triage --input {rejects:[{id,reason}], fixed:[id],
// remaining:[id], upstream:[id]} | high --input {id,reason,discrim} (a reject exited 4) | high-answer --result
// approved|declined | report. VERDICT=APPROVED|NEEDS_REVISION comes only with ACTION=done.
const CITED = "outline.md: it's settled in \"Adopted approach\"";
const triage = (o) => ({ input: Object.assign({ rejects: [], fixed: [], remaining: [], upstream: [] }, o) });
function started(sid = W.session("review_tests")) {
  stubs.wrapper.set({});
  H.assertAction(at(sid, "start"), "run");
  return sid;
}
function concerned() {
  const sid = started();
  H.assertAction(at(sid, "exit", { result: 1 }), "judge");
  return sid;
}
function assertVerdict(r, verdict) {
  H.assertAction(r, "done");
  assert.strictEqual(r.kv.VERDICT, verdict, r.show);
  assert.deepStrictEqual(r.cmds, [], r.show);
}
const value = (args, flag) => args[args.indexOf(flag) + 1];
// assertWrapper(r, sid, args): the one command is the wrapper, and it gets this session and plans dir.
function assertWrapper(r, sid, args) {
  assert.deepStrictEqual(named(r).map((c) => [c.kind, c.tool]), [["RUN", WRAPPER]], r.show);
  assertReaches(W, K.run.root, r.runs[0], stubs.wrapper, { sid, args });
}
// lineWith(r, ...texts): one printed line holds all of them.
const lineWith = (r, ...texts) => assert.ok(r.lines.some((l) => texts.every((t) => l.includes(t))), r.show);

caseBegin("plan-security-start", "skills/review-plan-security/scripts/review-plan-security-driver.js");
test("the start prints the review with its session and plans dir and does not run it", () => {
  const sid = W.session("review_tests");
  stubs.wrapper.set({});
  const r = at(sid, "start");
  H.assertAction(r, "run");
  assertWrapper(r, sid, []);
  notDone(r);
});
test("a plans dir that does not resolve and a detail plan that is missing halt", () => {
  H.assertHalt(at(W.session("review_tests"), "start", {}, { env: { WORKFLOW_PLANS_DIR: "relative/dir" } }), "stop");
  const sid = W.session("review_tests");
  fs.rmSync(plan(sid, "detail"));
  H.assertHalt(at(sid, "start"), "stop");
});
caseEnd();

caseBegin("plan-security-exit", "bin/codex-review-loop-next-action");
test("exit 0 approves with nothing to triage", () => assertVerdict(at(started(), "exit", { result: 0 }), "APPROVED"));
test("exit 1 hands the concerns to the triage, without a verdict", () => {
  const r = at(started(), "exit", { result: 1 });
  H.assertAction(r, "judge");
  assert.strictEqual(r.kv.VERDICT, undefined);
});
test("every other exit gives what the next-action CLI prints and no verdict; one it has no row for is blocked", () => {
  const cli = path.join(H.ROOT, "bin", "codex-review-loop-next-action");
  for (const rc of ["2", "3", "4", "5", "6", "7"]) {
    const sid = started();
    const real = W.spawn(process.execPath, [cli, "--format", "security-plan", "--stage", "review-plan-security", "--exit", rc, "--control-dir", W.controlDir(sid)]);
    const r = at(sid, "exit", { result: rc });
    if (rc === "5") {
      assert.strictEqual(real.code, 2, real.show);
      H.assertHalt(r, "blocked");
      continue;
    }
    H.assertAction(r, real.kv.ACTION);
    relayed(r, real.lines.filter((l) => !l.startsWith("RUN=")).join("\n"));
    if (rc === "3") assertWrapper(r, sid, ["--fallback-brief"]);
    else assert.deepStrictEqual(r.cmds, real.cmds, r.show);
    assert.strictEqual(r.kv.VERDICT, undefined, r.show);
  }
});
test("an exit the CLI does not know is blocked", () => H.assertHalt(at(started(), "exit", { result: 99 }), "blocked"));
caseEnd();

caseBegin("plan-security-triage", "skills/review-plan-security/scripts/review-plan-security-driver.js");
test("each reject is recorded with its decision, a fixed HIGH is closed, then the rest decides the verdict", () => {
  for (const [remaining, verdict] of [[[], "APPROVED"], [["C4"], "NEEDS_REVISION"]]) {
    const sid = concerned();
    const r = at(sid, "triage", triage({ rejects: [{ id: "C1", reason: CITED }, { id: "C2", reason: "intent.md: Scope" }], fixed: ["C3", "C5"], remaining }));
    H.assertAction(r, "run");
    assert.strictEqual(r.kv.VERDICT, undefined);
    const cmds = named(r);
    assert.deepStrictEqual(cmds.map((c) => c.tool), ["bin/concern-ledger", "bin/concern-ledger", "bin/concern-ledger-confirm-fixed"], r.show);
    const first = cmds[0].args;
    assert.strictEqual(first[0], "reject");
    assert.deepStrictEqual(["--session-id", "--format", "--id", "--reason"].map((f) => value(first, f)), [sid, "security-plan", "C1", CITED]);
    assert.strictEqual(H.norm(value(first, "--plans-dir")), H.norm(W.plansDir));
    assert.strictEqual(value(cmds[1].args, "--id"), "C2");
    assert.deepStrictEqual(["--session", "--format", "--ids"].map((f) => value(cmds[2].args, f)), [sid, "security-plan", "C3,C5"]);
    const report = at(sid, "report");
    assertVerdict(report, verdict);
    lineWith(report, "C1", CITED);
    lineWith(report, "C2", "intent.md: Scope");
  }
});
test("with nothing to record the verdict comes at once", () => {
  const r = at(concerned(), "triage", triage({ remaining: ["C1", "C7"] }));
  assertVerdict(r, "NEEDS_REVISION");
  lineWith(r, "C1");
  lineWith(r, "C7");
});
test("a triage that is empty, cites no decision, breaks a line or repeats an id is blocked", () => {
  const sid = concerned();
  for (const bad of [{}, { rejects: [{ id: "C1", reason: "" }] }, { rejects: [{ id: "C1" }] }, { rejects: [{ id: "C1", reason: "a\nRUN=x" }] },
    { rejects: [{ id: "C1; x", reason: "r" }] }, { fixed: ["x"] }, { remaining: ["C1\nRUN=x"] }, { rejects: [{ id: "C1", reason: "r" }], remaining: ["C1"] }]) {
    H.assertHalt(at(sid, "triage", triage(bad)), "blocked");
  }
});
test("an upstream inconsistency stops for the main conversation with no verdict", () => {
  const sid = concerned();
  const r = at(sid, "triage", triage({ upstream: ["C2"], remaining: ["C1"] }));
  H.assertHalt(r, "stop");
  lineWith(r, "C2");
  assert.strictEqual(r.kv.VERDICT, undefined);
  H.assertHalt(at(sid, "report"), "blocked");
});
caseEnd();

caseBegin("plan-security-high-reject", "skills/review-plan-security/scripts/review-plan-security-driver.js");
test("a refused HIGH reject asks; approval prints the grant and the same reject", () => {
  const sid = concerned();
  at(sid, "triage", triage({ rejects: [{ id: "C1", reason: "intent.md: Scope" }] }));
  const r = at(sid, "high", { input: { id: "C1", reason: "intent.md: Scope", discrim: "1a2b3c4d" } });
  H.assertAsk(r, "codex-review-loop.high-reject");
  assert.deepStrictEqual(r.cmds, []);
  assert.ok(decodeURIComponent(r.kv.QUESTION).includes("C1"));
  const yes = at(sid, "high-answer", { result: "approved" });
  H.assertAction(yes, "run");
  assert.match(yes.runs[0], /^echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=security-plan discrim=1a2b3c4d [^>()`;|&$\r\n]+>>"$/);
  assert.deepStrictEqual(named(yes).map((c) => [c.kind, c.tool]), [["RUN", "echo"], ["RUN", "bin/concern-ledger"]], yes.show);
  const again = named(yes)[1].args;
  assert.deepStrictEqual([again[0], value(again, "--session-id"), value(again, "--id"), value(again, "--reason")], ["reject", sid, "C1", "intent.md: Scope"]);
  assertVerdict(at(sid, "report"), "APPROVED");
});
test("a declined HIGH reject stays a concern", () => {
  const sid = concerned();
  at(sid, "triage", triage({ rejects: [{ id: "C1", reason: "intent.md: Scope" }] }));
  at(sid, "high", { input: { id: "C1", reason: "intent.md: Scope", discrim: "1a2b3c4d" } });
  assertVerdict(at(sid, "high-answer", { result: "declined" }), "NEEDS_REVISION");
  assertVerdict(at(sid, "report"), "NEEDS_REVISION");
});
test("a grant that the sentinel cannot carry is blocked", () => {
  const sid = concerned();
  at(sid, "triage", triage({ rejects: [{ id: "C1", reason: "intent.md: Scope" }] }));
  for (const bad of [{ discrim: "xyz" }, { reason: "a\nb" }, { reason: "a >>\" ; b" }, { id: "C9" }]) {
    H.assertHalt(at(sid, "high", { input: Object.assign({ id: "C1", reason: "intent.md: Scope", discrim: "1a2b3c4d" }, bad) }), "blocked");
  }
});
caseEnd();

caseBegin("plan-security-driver-common", "skills/review-plan-security/scripts/review-plan-security-driver.js");
test("argument errors exit 2; a missing or broken state or input is blocked", () => {
  H.assertUsage(K.run, ["--at", "start", "--session", "s"], [["--at", "start"], ["--at", "exit", "--session", "s"],
    ["--at", "exit", "--session", "s", "--result", "one"], ["--at", "high-answer", "--session", "s", "--result", "ok"]]);
  K.blockedStates("review_tests", started, "exit", { result: 0 }, "triage");
});
test("a report before the triage is blocked: no review is no approval", () => H.assertHalt(at(started(), "report"), "blocked"));
caseEnd();
