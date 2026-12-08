"use strict";
// tests/bin/fix-3229-bugfix-signal.js
// Tests: bin/workflow/bugfix-signal, hooks/workflow-state/is-bugfix-session.js, hooks/workflow-state/state-io/projection.js
// Tags: TL2, fix-3229, bugfix-signal, gh-stub, fail-closed, workflow-state, scope:issue-specific, pwsh-not-required
// #3229 D4 (plan S8): `bugfix-signal --session <sid>` reads the labels of every closes_issues entry
// and records bugfix / not-bugfix / unknown on branching_complete (annotation `bugfix_signal`);
// isBugfixFromSignals(branch, signal) ORs it with the fix/* rule, unknown and no record fail closed.
// TL3 gap: a real `gh issue view` against GitHub and the WS-2 call site in worktree-start are not
// exercised; gh is tests/lib/fix-3229-gh-stub.js.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../lib/worktree-leftover-fixture");
const { makeGh3229Stub } = require("../lib/fix-3229-gh-stub");

const CLI_REL = "bin/workflow/bugfix-signal";
const IBS_REL = "hooks/workflow-state/is-bugfix-session.js";
const restore = isolate();
delete process.env.CLAUDE_PROJECT_DIR;
const BASE = F.makeBase("f3229bs-");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(BASE, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
process.chdir(os.tmpdir());
process.on("exit", () => { restore(); fs.rmSync(BASE, { recursive: true, force: true }); });
const PLANS = process.env.WORKFLOW_PLANS_DIR;
const GH = makeGh3229Stub(path.join(BASE, "stub"));
const REPO = F.makeRepo(path.join(BASE, "repo"));
F.git(["-C", REPO, "remote", "add", "origin", "https://github.com/example/repo.git"]);

let n = 0;
// session(branch, refs) — a seeded session whose cwd is the fixture repo and whose intent lists refs.
function session(branch, refs) {
  const sid = `s3229bs-${++n}`;
  const SIO = F.io();
  SIO.writeState(sid, SIO.createInitialState(sid, { cwd: REPO, git_branch: branch }));
  if (refs) fs.writeFileSync(path.join(PLANS, `${sid}-intent.md`), `# Intent\n\n## Issues\n${refs.map((r) => `- ${r}`).join("\n")}\n`);
  return sid;
}
// labels({701: ["bug"]}) — answers for both the bare and the home-repo key.
function labels(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) { out[k] = v; if (/^[0-9]+$/.test(k)) out[`example/repo#${k}`] = v; }
  return out;
}
function annotate(sid, value) {
  F.io().appendEvents(sid, [{ kind: "step_annotation", step: "branching_complete", key: "bugfix_signal", value, provenance: "observed", origin: "fix-3229-test" }]);
}
const signalOf = (sid) => ((F.io().readState(sid).steps || {}).branching_complete || {}).bugfix_signal;
const currentOf = (sid) => { const s = F.io().readState(sid); return (s && s.current) || s; };
function run(sid, map) {
  if (!fs.existsSync(F.rel(CLI_REL))) throw new Error(`NOT YET IMPLEMENTED: ${CLI_REL} does not exist`);
  const env = GH.env({ labels: labels(map) });
  const r = F.runNode([F.rel(CLI_REL), "--session", sid], { cwd: REPO, env, timeout: 60000 });
  return { r, env, show: `rc=${r.rc} out=${r.out.trim()} err=${r.err.trim()} gh=${JSON.stringify(GH.calls(env))}` };
}

// Rows: branch, signal, want — the OR of the branch rule and the signal; unknown / absent fail closed.
caseBegin("isBugfixFromSignals ORs the fix/* rule with the signal and fails closed", "hooks/workflow-state/is-bugfix-session.js");
test("S8: isBugfixFromSignals truth table", () => {
  const fn = F.need(IBS_REL, "isBugfixFromSignals");
  const rows = [
    ["fix/3229-x", "bugfix", true], ["fix/3229-x", "not-bugfix", true], ["fix/3229-x", "unknown", true], ["fix/3229-x", undefined, true],
    ["feature/3229-x", "bugfix", true], ["feature/3229-x", "not-bugfix", false], ["feature/3229-x", "unknown", true],
    ["feature/3229-x", undefined, true], ["feature/3229-x", null, true], ["feature/3229-x", "garbage", true],
    [null, "not-bugfix", false], [null, "bugfix", true], ["fix/", "not-bugfix", false],
  ];
  for (const [branch, signal, want] of rows) {
    assert.equal(fn(branch, signal), want, `isBugfixFromSignals(${JSON.stringify(branch)}, ${JSON.stringify(signal)})`);
  }
  assert.equal(typeof F.need(IBS_REL, "isBugfixBranch"), "function", "isBugfixBranch stays exported");
});
caseEnd();

caseBegin("the projected is_bugfix follows the recorded signal", "hooks/workflow-state/state-io/projection.js");
test("S8: feature branch + bugfix or no record -> true; + not-bugfix -> false; fix/* stays true", () => {
  const featBug = session("feature/3229-a"); annotate(featBug, "bugfix");
  assert.equal(currentOf(featBug).is_bugfix, true, "feature + bugfix");
  const featNone = session("feature/3229-b");
  assert.equal(currentOf(featNone).is_bugfix, true, "feature + no record (fail-closed)");
  const featUnknown = session("feature/3229-c"); annotate(featUnknown, "unknown");
  assert.equal(currentOf(featUnknown).is_bugfix, true, "feature + unknown (fail-closed)");
  const featNot = session("feature/3229-d"); annotate(featNot, "not-bugfix");
  assert.equal(currentOf(featNot).is_bugfix, false, "feature + not-bugfix");
  const fixNot = session("fix/3229-e"); annotate(fixNot, "not-bugfix");
  assert.equal(currentOf(fixNot).is_bugfix, true, "fix/* + not-bugfix");
});
caseEnd();

caseBegin("the skippable step set follows the signal", "hooks/workflow-state/state-io/projection.js");
test("S8: getSkippableSteps drops write_tests / review_tests exactly when the signal makes it a bugfix", () => {
  const SIO = F.io();
  const bug = session("feature/3229-f"); annotate(bug, "bugfix");
  const not = session("feature/3229-g"); annotate(not, "not-bugfix");
  const sBug = SIO.getSkippableSteps(bug);
  const sNot = SIO.getSkippableSteps(not);
  assert.ok(sNot.includes("write_tests") && sNot.includes("review_tests"), `not-bugfix keeps them: ${sNot}`);
  assert.ok(!sBug.includes("write_tests") && !sBug.includes("review_tests"), `bugfix drops them: ${sBug}`);
  const { isBugfixSession } = require(F.rel(IBS_REL));
  assert.equal(isBugfixSession({ sessionId: bug }), true, "isBugfixSession reads the signal");
  assert.equal(isBugfixSession({ sessionId: not }), false, "isBugfixSession: not-bugfix feature branch");
});
caseEnd();

// Rows: name, refs, gh answers, want — any labelled issue wins; any gh failure is unknown.
caseBegin("bugfix-signal records bugfix / not-bugfix / unknown from the issue labels", "bin/workflow/bugfix-signal");
test("S8: the CLI writes branching_complete.bugfix_signal from gh labels", () => {
  const rows = [
    ["type:incident on the only issue", ["#701"], { 701: ["type:incident"] }, "bugfix"],
    ["bug on the only issue", ["#701"], { 701: ["enhancement", "bug"] }, "bugfix"],
    ["only the 2nd issue is labelled", ["#701", "#702"], { 701: ["enhancement"], 702: ["type:incident"] }, "bugfix"],
    ["all read, none labelled", ["#701", "#702"], { 701: ["enhancement"], 702: [] }, "not-bugfix"],
    ["look-alike labels do not count", ["#701"], { 701: ["bugfix-later", "type:incidental", "debug"] }, "not-bugfix"],
    ["one gh failure is unknown", ["#701", "#702"], { 701: ["enhancement"], 702: "FAIL" }, "unknown"],
    // S8: any gh failure is unknown, even when another issue carries a bug label.
    ["first fails, second labelled", ["#701", "#702"], { 701: "FAIL", 702: ["bug"] }, "unknown"],  ];
  for (const [name, refs, map, want] of rows) {
    const sid = session("feature/3229-cli", refs);
    const t = run(sid, map);
    assert.equal(signalOf(sid), want, `${name}: ${t.show}`);
    if (want === "bugfix" || want === "not-bugfix") assert.equal(t.r.rc, 0, `${name}: rc 0: ${t.show}`);
    const asked = GH.calls(t.env).filter((a) => a[0] === "issue" && a[1] === "view");
    assert.ok(asked.length >= 1, `${name}: gh issue view was called: ${t.show}`);
  }
});
caseEnd();

caseBegin("an empty closes_issues is not-bugfix without a gh call", "bin/workflow/bugfix-signal");
test("S8: no issue in the intent (or no intent) records not-bugfix", () => {
  for (const refs of [[], null]) {
    const sid = session("feature/3229-empty", refs);
    const t = run(sid, {});
    assert.equal(t.r.rc, 0, t.show);
    assert.equal(signalOf(sid), "not-bugfix", t.show);
    assert.deepEqual(GH.calls(t.env).filter((a) => a[0] === "issue"), [], `no gh issue call: ${t.show}`);
  }
});
caseEnd();

caseBegin("a re-run records the latest signal", "bin/workflow/bugfix-signal");
test("S8: unknown, then a successful re-run, leaves the new value (preflight re-fetch path)", () => {
  const sid = session("feature/3229-rerun", ["#701"]);
  run(sid, { 701: "FAIL" });
  assert.equal(signalOf(sid), "unknown", "first run: gh failed");
  assert.equal(currentOf(sid).is_bugfix, true, "unknown projects as bugfix");
  const t = run(sid, { 701: ["enhancement"] });
  assert.equal(signalOf(sid), "not-bugfix", t.show);
  assert.equal(currentOf(sid).is_bugfix, false, "re-run not-bugfix projects as not bugfix");
});
caseEnd();

caseBegin("an invalid session id is refused before gh runs", "bin/workflow/bugfix-signal");
test("S8: a traversal-shaped or missing --session exits non-zero and asks gh nothing", () => {
  for (const argv of [["--session", "../x"], []]) {
    if (!fs.existsSync(F.rel(CLI_REL))) throw new Error(`NOT YET IMPLEMENTED: ${CLI_REL} does not exist`);
    const env = GH.env({ labels: labels({ 701: ["bug"] }) });
    const r = F.runNode([F.rel(CLI_REL), ...argv], { cwd: REPO, env, timeout: 60000 });
    assert.notEqual(r.rc, 0, `${JSON.stringify(argv)}: rc=${r.rc} out=${r.out} err=${r.err}`);
    assert.deepEqual(GH.calls(env), [], `${JSON.stringify(argv)}: no gh call`);
  }
});
caseEnd();
