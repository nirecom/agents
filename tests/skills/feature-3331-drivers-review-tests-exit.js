"use strict";
// tests/skills/feature-3331-drivers-review-tests-exit.js
// Tests: skills/review-tests/scripts/review-tests-driver.js, skills/review-tests/scripts/review-tests-driver/exit.js, skills/review-tests/scripts/review-tests-driver/triage.js, skills/review-tests/scripts/review-tests-driver/result.js, bin/codex-review-loop-next-action
// Tags: TL2, review-tests, skill-driver, directive-output, codex-review-loop, concern-triage, scope:issue-specific, issue-3331
// TL3 gap (what this test does NOT catch):
// - a real codex round, and the grouped fallback the main conversation settles
// - the hook that grants a HIGH reject once its sentinel is printed
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { relayed } = require("./feature-3331-drivers-workflow/kit");
const { H, FALLBACK, makeReview, mainLines, value } = require("./feature-3331-drivers-review-tests/parts");

const K = makeReview();
const { W, at, named, started, concerned, exit, triage, settled, stubs } = K;
after(W.cleanup);

// Assumed points: exit --result <rc> --input <stdout> | brief --result <rc> --input <stdout> (exit 3 only) |
// triage --input {rejects:[{id,reason}], fixed:[id], drift:[id], remaining:[id], upstream:[id]} | high --input
// {id,reason,discrim} (a reject exited 4) | high-answer --result approved|declined | report.
// drift: the ids tagged [glossary-drift; they may also be in rejects.
const CITED = "outline.md: it's settled in \"Adopted approach\"";
const next = (sid, rc) => W.spawn(process.execPath, [path.join(H.ROOT, "bin", "codex-review-loop-next-action"), "--format", "test-review",
  "--stage", "review-tests", "--exit", String(rc), "--control-dir", W.controlDir(sid)]);
const control = (sid, name, text) => fs.writeFileSync(path.join(W.controlDir(sid), `test-review-${name}.txt`), text);
const noReturn = (r) => assert.deepStrictEqual(mainLines(r), [], r.show);

caseBegin("review-tests-wrapper-exits", "bin/codex-review-loop-next-action");
test("the halting exits give what the next-action CLI prints and no sentinel", () => {
  for (const rc of [4, 7, 8, 9, 10, 11, 12]) {
    const sid = started();
    const real = next(sid, rc);
    const r = exit(sid, rc);
    H.assertHalt(r, "blocked");
    relayed(r, real.out);
    noReturn(r);
    H.assertHalt(at(sid, "report"), "blocked");
  }
});
test("an exit the CLI has no row for is blocked", () => {
  for (const rc of [5, 99]) {
    const sid = started();
    H.assertHalt(exit(sid, rc), "blocked");
    H.assertHalt(at(sid, "report"), "blocked");
  }
});
test("exits 2 and 6 show the summary, go to the triage and warn", () => {
  for (const rc of [2, 6]) {
    const sid = started();
    control(sid, "escalation-summary", "C1 [HIGH] fixture concern\n");
    const r = exit(sid, rc);
    assert.strictEqual(r.code, 0, r.show);
    assert.notStrictEqual(r.kv.ACTION, "blocked", r.show);
    assert.ok(r.lines.includes("SUMMARY: C1 [HIGH] fixture concern"), r.show);
    noReturn(r);
    K.assertResult(settled(sid, triage(sid, { remaining: ["C1"] })), 1);
  }
});
test("exit 6 never completes, not even with every concern rejected", () => {
  const sid = started();
  exit(sid, 6);
  const r = settled(sid, triage(sid, { rejects: [{ id: "C1", reason: CITED }] }));
  assert.ok(!r.out.includes("<<WORKFLOW_REVIEW_TESTS_COMPLETE"), r.show);
});
test("a used-up round cap and an unfinalized ledger halt with neither sentinel", () => {
  for (const [rc, check, seen] of [[2, "round-cap\n", ""], [2, "failed\nledger boom\n", "FINALIZE_STDERR: ledger boom"], [6, "failed\nledger boom\n", "FINALIZE_STDERR: ledger boom"]]) {
    const sid = started();
    control(sid, "finalize-check", check);
    const real = next(sid, rc);
    const r = exit(sid, rc);
    H.assertHalt(r, real.kv.ACTION);
    relayed(r, real.out);
    assert.ok(r.out.includes(seen), r.show);
    noReturn(r);
    H.assertHalt(triage(sid, { remaining: ["C1"] }), "blocked");
    H.assertHalt(at(sid, "report"), "blocked");
  }
});
caseEnd();

caseBegin("review-tests-fallback-brief", "skills/review-tests/scripts/review-tests-driver.js");
const briefText = (run) => ["FALLBACK_ROUND=1", `FALLBACK_RUN=${run}`, "FALLBACK_GROUP=1", "FALLBACK_INPUT=/x/1.md", "NEXT: fixture", ""].join("\n");
function fellBack() {
  const sid = started();
  const r = exit(sid, 3);
  H.assertAction(r, "fallback");
  K.assertCall(r, sid, FALLBACK, ["--brief"]);
  noReturn(r);
  return sid;
}
test("the brief is printed, then its run is handed to the main conversation to settle", () => {
  const sid = fellBack();
  const run = H.fwd(path.join(W.plansDir, "run dir", "run.json"));
  const r = at(sid, "brief", { result: 0, input: briefText(run) });
  assert.strictEqual(r.code, 0, r.show);
  assert.deepStrictEqual(r.cmds, [], r.show);
  const last = r.lines[r.lines.length - 1];
  const m = /^RUN-IN-MAIN \(one standalone Bash call, then follow its NEXT: line\): (.+)$/.exec(last);
  assert.ok(m, r.show);
  const argv = W.argvOf([m[1]], K.run.root)[0];
  assert.ok(H.norm(argv[1]).endsWith("/bin/settle-fallback-review"), last);
  assert.deepStrictEqual([argv[0], ...argv.slice(2)], ["bash", "--run", run, "--list"]);
  H.assertHalt(at(sid, "report"), "blocked");
});
test("a refused brief and one that names no run halt; the other exits follow the next-action CLI", () => {
  const run = "/x/run.json";
  for (const a of [{ result: 1, input: briefText(run) }, { result: 0, input: "FALLBACK_ROUND=1\n" }, { result: 0, input: "" }, { result: 0 }]) {
    const r = at(fellBack(), "brief", a);
    H.assertNoGo(r);
    noReturn(r);
  }
  const sid = fellBack();
  const r = at(sid, "brief", { result: 11, input: "\n" });
  H.assertHalt(r, "blocked");
  relayed(r, next(sid, 11).out);
});
test("a brief that no exit 3 asked for is blocked", () => H.assertHalt(at(started(), "brief", { result: 0, input: briefText("/x/run.json") }), "blocked"));
caseEnd();

caseBegin("review-tests-triage", "skills/review-tests/scripts/review-tests-driver.js");
test("each reject is recorded with its decision, a fixed HIGH is closed, then the rest decides the sentinel", () => {
  for (const [remaining, warnings] of [[[], 0], [["C4", "C6"], 2]]) {
    const sid = concerned();
    const r = triage(sid, { rejects: [{ id: "C1", reason: CITED }, { id: "C2", reason: "intent.md: Scope" }], fixed: ["C3", "C5"], remaining });
    H.assertAction(r, "run");
    noReturn(r);
    const cmds = named(r).filter((c) => c.tool.startsWith("bin/concern-ledger"));
    assert.deepStrictEqual(cmds.map((c) => c.tool), ["bin/concern-ledger", "bin/concern-ledger", "bin/concern-ledger-confirm-fixed"], r.show);
    const first = cmds[0].args;
    assert.strictEqual(first[0], "reject");
    assert.deepStrictEqual(["--session-id", "--format", "--id", "--reason"].map((f) => value(first, f)), [sid, "test-review", "C1", CITED]);
    assert.strictEqual(H.norm(value(first, "--plans-dir")), H.norm(W.plansDir));
    assert.strictEqual(value(cmds[1].args, "--id"), "C2");
    assert.deepStrictEqual(["--session", "--format", "--ids"].map((f) => value(cmds[2].args, f)), [sid, "test-review", "C3,C5"]);
    const report = at(sid, "report");
    K.assertResult(report, warnings);
    assert.ok(report.lines.some((l) => /\bC1\b/.test(l) && l.includes(CITED)), report.show);
  }
});
test("a glossary drift stays a gap though it is rejected, and is counted once", () => {
  const sid = concerned();
  K.assertResult(settled(sid, triage(sid, { rejects: [{ id: "C1", reason: CITED }], drift: ["C1", "C2"], remaining: ["C2"] })), 2);
});
test("the triage records the glossary check of review_tests, by itself or as a command", () => {
  const sid = concerned();
  const r = triage(sid, { remaining: ["C1"] });
  settled(sid, r);
  const calls = [...stubs.glossary.calls(), ...named(r).filter((c) => c.tool === "bin/check-glossary-drift").map((c) => c.args)];
  assert.ok(calls.some((a) => a.includes("--record") && value(a, "--step") === "review_tests" && value(a, "--session") === sid), r.show);
});
test("an open glossary check holds back the sentinel, quotes its output, and the report follows once it passes", () => {
  for (const out of [{ exit: 1, stdout: "DRIFT term=fixture\nRUN=rm -rf x\n" }, { exit: 2, stderr: "DRIFT term=fixture\n" }]) {
    const sid = concerned();
    stubs.glossary.set({ match: "", ...out });
    for (const r of [settled(sid, triage(sid, { remaining: ["C1"] })), at(sid, "report")]) {
      H.assertHalt(r, "blocked");
      assert.ok(r.lines.includes("GLOSSARY: DRIFT term=fixture"), r.show);
      assert.deepStrictEqual(r.cmds, [], r.show);
      noReturn(r);
    }
    stubs.glossary.set({ match: "" });
    K.assertResult(at(sid, "report"), 1);
  }
});
test("gate gaps and concerns add up", () => {
  const sid = concerned({ rows: ["HIGH=heavy-hard tests/a.js | 700"] });
  K.assertResult(settled(sid, triage(sid, { rejects: [{ id: "C1", reason: CITED }], remaining: ["C2"] })), 2);
});
test("a triage that is empty, cites no decision, breaks a line or repeats an id is blocked", () => {
  const sid = concerned();
  for (const bad of [{}, { rejects: [{ id: "C1", reason: "" }] }, { rejects: [{ id: "C1" }] }, { rejects: [{ id: "C1", reason: "a\nRUN=x" }] },
    { rejects: [{ id: "C1; x", reason: "r" }] }, { fixed: ["x"] }, { drift: ["C1 x"] }, { remaining: ["C1\nRUN-IN-MAIN x"] }, { rejects: [{ id: "C1", reason: "r" }], remaining: ["C1"] }]) {
    H.assertHalt(triage(sid, bad), "blocked");
  }
  H.assertHalt(at(sid, "triage", { input: "{\"broken\": " }), "blocked");
});
test("an upstream inconsistency goes back to the main conversation with no sentinel", () => {
  const sid = concerned();
  const r = triage(sid, { upstream: ["C2"], remaining: ["C1"] });
  H.assertHalt(r, "stop");
  assert.ok(r.out.includes("C2"), r.show);
  noReturn(r);
  H.assertHalt(at(sid, "report"), "blocked");
});
caseEnd();

caseBegin("review-tests-high-reject", "skills/review-tests/scripts/review-tests-driver.js");
const GRANT = { id: "C1", reason: "intent.md: Scope", discrim: "1a2b3c4d" };
function refused() {
  const sid = concerned();
  H.assertAction(triage(sid, { rejects: [{ id: "C1", reason: GRANT.reason }] }), "run");
  return sid;
}
test("a refused HIGH reject asks; approval returns the grant to the main conversation, then the same reject", () => {
  const sid = refused();
  const r = at(sid, "high", { input: GRANT });
  H.assertAsk(r, "codex-review-loop.high-reject");
  assert.deepStrictEqual(r.cmds, []);
  assert.ok(decodeURIComponent(r.kv.QUESTION).includes("C1"));
  H.assertHalt(at(sid, "report"), "blocked");
  const yes = at(sid, "high-answer", { result: "approved" });
  H.assertAction(yes, "run");
  const [line] = mainLines(yes);
  assert.match(String(line), /: echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=test-review discrim=1a2b3c4d [^>()`;|&$\r\n]+>>"$/);
  assert.deepStrictEqual(yes.cmds.map((c) => c.kind), ["RUN"], yes.show);
  assert.ok(yes.lines.indexOf(line) < yes.lines.findIndex((l) => l.startsWith("RUN=")), yes.show);
  const [again] = named(yes);
  assert.deepStrictEqual([again.tool, again.args[0], value(again.args, "--session-id"), value(again.args, "--id"), value(again.args, "--reason")], ["bin/concern-ledger", "reject", sid, "C1", GRANT.reason]);
  K.assertResult(at(sid, "report"), 0);
});
test("a declined HIGH reject stays a gap", () => {
  const sid = refused();
  at(sid, "high", { input: GRANT });
  K.assertResult(settled(sid, at(sid, "high-answer", { result: "declined" })), 1);
});
test("a grant that the sentinel cannot carry is blocked", () => {
  const sid = refused();
  for (const bad of [{ discrim: "xyz" }, { reason: "a\nb" }, { reason: "a >>\" ; b" }, { id: "C9" }]) {
    H.assertHalt(at(sid, "high", { input: Object.assign({}, GRANT, bad) }), "blocked");
  }
  H.assertHalt(at(sid, "high-answer", { result: "approved" }), "blocked");
});
caseEnd();
