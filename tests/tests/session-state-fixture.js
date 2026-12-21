#!/usr/bin/env node
"use strict";
// Tests: tests/lib/session-state-fixture.js, tests/lib/session-state-fixture.sh
// Tags: TL2, test-infrastructure, workflow-gate, shared-lib, test-lang-exception:symmetry, scope:common
// The default fixture state passes the real commit gate, so a new gate rule shows up here before it
// turns into a false reason in the suites that share the fixture.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const { buildSessionState } = require("../lib/session-state-fixture");
const G = require("../lib/glossary-check-fixture");

const JS = "tests/lib/session-state-fixture.js";
const SH = G.slash(`${G.ROOT}/tests/lib/session-state-fixture.sh`);
const repos = [];
after(() => {
  repos.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  restore();
});

const cli = (...args) => G.runNode(JS, args);
const sh = (...args) =>
  spawnSync("bash", ["-c", '. "$1" && shift && "$@"', "_", SH, ...args], { encoding: "utf8", timeout: 60000 });
const twin = (...args) => sh("session_state_json", ...args);

// gate(tag, opts) -> { decision, reason, steps } of the real hook for a staged code change whose
// glossary checks are recorded. steps is the list the block reason names.
function gate(tag, opts) {
  const repo = G.mkRepo(tag);
  repos.push(repo);
  const sid = G.newSid(tag);
  G.stageFile(repo, G.TARGET.review_security, G.targetBody("review_security", G.TERM));
  const state = buildSessionState({ sid, cwd: repo, ...opts });
  fs.writeFileSync(G.statePath(sid), JSON.stringify(state));
  for (const step of G.RS_STEPS) {
    const recorded = G.drift(sid, step, repo);
    assert.equal(recorded.code, 0, `glossary record ${step}: ${recorded.err}`);
  }
  const run = G.runNode("hooks/workflow-gate.js", [], {
    cwd: repo,
    env: { CLAUDE_PROJECT_DIR: repo },
    input: JSON.stringify({ session_id: sid, cwd: repo, tool_name: "Bash", tool_input: { command: 'git commit -m "x"' } }),
  });
  const reply = JSON.parse(run.out);
  const named = /steps are not complete: (.*)/.exec(reply.reason || "");
  return { decision: reply.decision, reason: reply.reason, steps: named ? named[1].split(", ") : [] };
}

caseBegin("default-state-passes-the-commit-gate", "tests/lib/session-state-fixture.js");
test("default-state-passes-the-commit-gate", () => {
  const got = gate("default", {});
  assert.equal(got.decision, "approve", got.reason);
});
caseEnd();

caseBegin("one-pending-step-is-the-only-reason", "tests/lib/session-state-fixture.js");
test("one-pending-step-is-the-only-reason", () => {
  for (const step of ["detail", "docs"]) {
    const got = gate(`pending-${step}`, { steps: { [step]: "pending" } });
    assert.equal(got.decision, "block");
    assert.deepEqual(got.steps, [step]);
  }
});
caseEnd();

caseBegin("worktree-makes-the-session-owe-cleanup", "tests/lib/session-state-fixture.js");
test("worktree-makes-the-session-owe-cleanup", () => {
  const steps = { cleanup: "pending" };
  const direct = gate("direct", { steps });
  assert.equal(direct.decision, "approve", direct.reason);
  const linked = gate("linked", { steps, worktree: "C:/wt" });
  assert.equal(linked.decision, "block");
  assert.deepEqual(linked.steps, ["cleanup"]);
  assert.equal(JSON.parse(cli("wt", "--worktree", "C:/wt").out).session_worktree, "C:/wt");
});
caseEnd();

caseBegin("no-bugfix-signal-blocks-on-review-tests", "tests/lib/session-state-fixture.js");
test("no-bugfix-signal-blocks-on-review-tests", () => {
  const got = gate("nosignal", { bugfixSignal: "none" });
  assert.equal(got.decision, "block");
  assert.deepEqual(got.steps, ["review_tests"]);
});
caseEnd();

caseBegin("only-complete-plan-steps-carry-an-approval", "tests/lib/session-state-fixture.js");
test("only-complete-plan-steps-carry-an-approval", () => {
  const approved = (opts) => Object.keys(buildSessionState({ sid: "approvals", ...opts }).plan_approvals || {});
  assert.deepEqual(approved({}), ["clarify_intent", "outline", "detail"]);
  assert.deepEqual(approved({ steps: { detail: "pending" } }), ["clarify_intent", "outline"]);
  assert.deepEqual(approved({ omit: ["outline"] }), ["clarify_intent", "detail"]);
  assert.deepEqual(approved({ base: "pending" }), []);
});
caseEnd();

caseBegin("cli-flags-reach-the-state", "tests/lib/session-state-fixture.js");
test("cli-flags-reach-the-state", () => {
  const run = cli("flags", "--pending", "--step", "docs=complete", "--omit", "cleanup", "--cwd", "C:/x y", "--branch", "null", "--bugfix-signal", "fix");
  assert.equal(run.code, 0, run.err);
  const state = JSON.parse(run.out);
  assert.equal(state.session_id, "flags");
  assert.equal(state.cwd, "C:/x y");
  assert.equal(state.git_branch, null);
  assert.equal(state.steps.docs.status, "complete");
  assert.equal(state.steps.research.status, "pending");
  assert.equal("cleanup" in state.steps, false);
  assert.equal(state.steps.branching_complete.bugfix_signal, "fix");
});
caseEnd();

caseBegin("bad-arguments-exit-1-with-empty-stdout", "tests/lib/session-state-fixture.js");
test("bad-arguments-exit-1-with-empty-stdout", () => {
  for (const args of [
    ["s", "--step", "detial=pending"], ["s", "--omit", "detial"], ["s", "--step", "detail=done"],
    ["s", "--nope", "x"], ["s", "--cwd"], [],
  ]) {
    const run = cli(...args);
    assert.equal(run.code, 1, args.join(" "));
    assert.equal(run.out, "", args.join(" "));
    assert.notEqual(run.err, "", args.join(" "));
  }
});
caseEnd();

caseBegin("bash-twin-prints-the-same-state", "tests/lib/session-state-fixture.sh");
test("bash-twin-prints-the-same-state", () => {
  const args = ["twin", "--step", "detail=pending", "--cwd", "C:/x y"];
  const run = twin(...args);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, cli(...args).out);
});
caseEnd();

caseBegin("bash-twin-fails-with-empty-stdout", "tests/lib/session-state-fixture.sh");
test("bash-twin-fails-with-empty-stdout", () => {
  const run = twin("s", "--step", "detial=pending");
  assert.notEqual(run.status, 0);
  assert.equal(run.stdout, "");
});
caseEnd();

caseBegin("bash-pending-state-is-a-begun-session", "tests/lib/session-state-fixture.sh");
test("bash-pending-state-is-a-begun-session", () => {
  const run = sh("session_state_pending_json", "begun", "--step", "docs=complete");
  assert.equal(run.status, 0, run.stderr);
  const { steps } = JSON.parse(run.stdout);
  const done = Object.keys(steps).filter((s) => steps[s].status === "complete").sort();
  assert.deepEqual(done, ["branching_complete", "clarify_intent", "docs", "workflow_init"]);
});
caseEnd();

caseBegin("bash-blocked-steps-reads-both-block-shapes", "tests/lib/session-state-fixture.sh");
test("bash-blocked-steps-reads-both-block-shapes", () => {
  const blocked = (text) => sh("gate_blocked_steps", text).stdout.trim();
  const real = gate("blocked-steps", { steps: { detail: "pending", docs: "pending" } });
  assert.equal(blocked(JSON.stringify(real)), real.steps.join(", "));
  assert.equal(real.steps.length, 2);
  assert.equal(blocked("docs-only commit — only user_verification is required."), "user_verification");
  assert.equal(blocked('{"decision":"approve"}'), "");
});
caseEnd();
