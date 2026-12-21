"use strict";
// Tests: hooks/confirm-checkpoint.js, hooks/workflow-mark.js, hooks/gate-plan-skill-advance.js, bin/workflow/check-plan-approval, bin/workflow/next-step
// Tags: TL2, hooks, pre-tool-use, confirm-gate, plan-approval, skill-gate, approval, scope:issue-specific
// #2513: a refused CONFIRM echo approves nothing, so no later gate opens; the echo whose dialog was
// answered Allow records one approval of the plan's content, and the same gates then open.
// TL3 gap (what this test does NOT catch):
// - the host running PreToolUse, the permission dialog and PostToolUse of one echo itself
// Closest-to-action mitigation: each hook and CLI runs as a process in the host's order on its stdin payload.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
after(() => { X.finish(); restore(); });

const STEP = { intent: "clarify_intent", outline: "outline", detail: "detail" };
const NEXT_SKILL = { intent: "make-outline-plan", outline: "make-detail-plan", detail: "write-tests" };
const each = (what, fn) => { for (const m of X.PLANS) test(`${m}: ${what}`, () => fn(m)); };

const cli = (s, rel, ...args) => spawnSync(process.execPath, [path.join(X.ROOT, rel), "--session", s.sid, ...args],
  { env: X.envOf(s), cwd: s.cwd, encoding: "utf8", timeout: 60000 });
const verdict = (s) => cli(s, "bin/workflow/check-plan-approval", "--step", STEP[s.member]).stdout.trim();
// advance(s): the step's glossary check is on record first, so only the approval can refuse the completion.
function advance(s) {
  const g = cli(s, "bin/check-glossary-drift", "--step", STEP[s.member], "--record");
  assert.strictEqual(g.status, 0, `fixture: glossary check: ${g.stdout}${g.stderr}`);
  return cli(s, "bin/workflow/next-step", "--advance", "--step", STEP[s.member], "--complete");
}
const skillGate = (s) => X.spawnHook("hooks/gate-plan-skill-advance.js", { hook_event_name: "PreToolUse", tool_name: "Skill",
  tool_input: { skill: NEXT_SKILL[s.member] }, session_id: s.sid }, X.envOf(s), s.cwd);
const statusOf = (s) => X.stepOf(s, STEP[s.member]).status;
const findings = (s) => X.inScene(s, () => {
  const st = require("../../hooks/lib/supervisor-state-writer").readState(s.sid);
  return ((st && st.layer1 && st.layer1.findings) || []).filter((f) => f.reporter === "confirm-checkpoint");
});

caseBegin("denied-echo-records-nothing", "hooks/confirm-checkpoint.js");
each("an echo before any presentation is refused, recorded as a finding, and opens no gate", async (m) => {
  const s = X.planScene(m);
  J.denied(await X.echo(s), "unpresented echo");
  assert.strictEqual(X.approvalsOf(s), 0, "no plan_approval");
  assert.strictEqual(findings(s).length, 1, `one finding: ${JSON.stringify(findings(s))}`);
  assert.strictEqual(verdict(s), "APPROVAL=unapproved");
  assert.ok(J.denies(await skillGate(s)), `the Skill gate refuses ${NEXT_SKILL[m]}`);
  const a = advance(s);
  assert.notStrictEqual(a.status, 0, `next-step refuses to complete the step: ${a.stdout}${a.stderr}`);
  assert.doesNotMatch(a.stdout + a.stderr, /glossary/, "refused for the approval, not for the glossary check");
  assert.notStrictEqual(statusOf(s), "complete");
});
each("no cap: the third echo is refused like the first", async (m) => {
  const s = X.planScene(m);
  for (const n of [1, 2, 3]) J.denied(await X.echo(s), `echo ${n}`);
  assert.strictEqual(X.approvalsOf(s), 0);
});
caseEnd();

caseBegin("allowed-echo-records-one-approval-and-opens-the-gates", "hooks/workflow-mark.js");
each("refused first, then presented and allowed -> one approval bound to the plan, every gate opens", async (m) => {
  const s = X.planScene(m);
  J.denied(await X.echo(s), "unpresented echo");
  await J.reachDialog(s, "after the presentation");
  await X.mark(s);
  assert.strictEqual(X.approvalsOf(s), 1, "exactly one approval");
  const sha = X.inScene(s, () => require("../../hooks/workflow-state/completion-approval").computeArtifactSha(s.sid, STEP[m]));
  const [ev] = X.stateOf(s).events.filter((e) => e.kind === "plan_approval" && e.step === STEP[m]);
  assert.ok(sha, "fixture: the plan has a hash");
  assert.deepStrictEqual([ev.source, ev.artifact_sha256], ["confirm-sentinel", sha]);
  assert.strictEqual(verdict(s), "APPROVAL=approved");
  const g = await skillGate(s);
  assert.ok(g.code === 0 && !J.denies(g), `the Skill gate lets ${NEXT_SKILL[m]} through: ${J.show(g)}`);
  const a = advance(s);
  assert.strictEqual(a.status, 0, `${a.stdout}${a.stderr}`);
  assert.strictEqual(statusOf(s), "complete");
});
caseEnd();
