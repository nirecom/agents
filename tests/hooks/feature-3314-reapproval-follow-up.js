"use strict";
// Tests: hooks/lib/presentation-turn/block-reasons.js, hooks/lib/presentation-turn/reapproval-follow-up.js, hooks/stop-confirm-plan-guard.js, hooks/lib/workflow-driver-commands.js
// Tags: TL2, scope:issue-specific, issue-3314, stop-guard, hook, sentinel, confirm, workflow, layer2, reapproval
// #3314 S3: a CONFIRM_INTENT given while a later step is under way (a re-approval) must be followed by an operation
// that returns to that step, whichever entry of the turn holds it. Every other approval keeps its rule.
// Regression cases (they pass before the change too): initial-approval-unchanged, other-approvals-unchanged.
// TL3 gap (what this test does NOT catch): the Stop hook firing in a live session; checked at the
// WORKFLOW_USER_VERIFIED preflight, bin/check-verification-gate.sh category hook-registration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "reapproval-3314-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "no-transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const F = require("./feature-2852-reset-allowance/fixture");
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const HOOK = path.join(F.ROOT, "hooks", "stop-confirm-plan-guard.js");
const { STEP_TO_SKILL } = require(path.join(F.ROOT, "bin", "workflow", "lib", "next-step", "steps.js"));
const FOLLOW_UP = "Layer 2/follow-up";

let n = 0;
const newSid = () => `reapproval-3314-${process.pid}-${n += 1}`;
// at(step): a session whose steps before `step` are complete and whose step in progress is `step`.
function at(step) {
  const sid = newSid();
  F.seed(sid, F.completeRange("workflow_init", step).concat([F.st(step, "in_progress")]));
  const { resolveCurrentEffectiveStep } = F.mod("hooks/workflow-state/current-step");
  assert.strictEqual(resolveCurrentEffectiveStep(sid), step, "fixture: the current step");
  return sid;
}

let ids = 0;
const use = (name, input) => ({ type: "tool_use", id: `t${ids += 1}`, name, input });
const bash = (command) => use("Bash", { command });
const skill = (name) => use("Skill", { skill: name });
const confirm = (stage) => bash(`echo "<<WORKFLOW_CONFIRM_${stage}: approved>>"`);
const user = (content) => ({ type: "user", message: { role: "user", content } });
const assistant = (content) => ({ type: "assistant", message: { role: "assistant", content } });
const resultOf = (item, isError) => user([{ type: "tool_result", tool_use_id: item.id, is_error: isError === true, content: "fixture" }]);
const DONE = { type: "text", text: "Done." };

const sameEntry = (echo, ops) => [user("go"), assistant([echo].concat(ops, [DONE])), resultOf(echo)];
const laterEntry = (echo, ops) => {
  const out = [user("go"), assistant([echo]), resultOf(echo)];
  for (const op of ops) out.push(assistant([op]), resultOf(op));
  return out.concat([assistant([DONE])]);
};
const SHAPES = { "same entry": sameEntry, "later entry": laterEntry };

// followUp(sid, entries) -> the follow-up block's reason, or "" when the hook asks for no follow-up.
function followUp(sid, entries, extra) {
  const transcript = path.join(TMP, `${sid}-${n += 1}.jsonl`);
  fs.writeFileSync(transcript, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const input = JSON.stringify(Object.assign({ session_id: sid, transcript_path: transcript, stop_hook_active: false, cwd: TMP, last_assistant_message: "Done." }, extra));
  const r = spawnSync(process.execPath, [HOOK], { input, cwd: TMP, encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, { CONV_LANG: "english" }) });
  assert.ok(r.status === 0 || r.status === 2, `the hook crashed: ${r.status} ${r.stderr}`);
  const out = r.stdout ? JSON.parse(r.stdout) : {};
  return out.decision === "block" && out.reason.includes(FOLLOW_UP) ? out.reason : "";
}

// judge(step, op, want): the verdict of one operation after a re-approval, in both transcript shapes.
function judge(step, ops, want) {
  judgeSession(at(step), ops, want);
}
function judgeSession(sid, ops, want) {
  for (const [shape, build] of Object.entries(SHAPES)) {
    const reason = followUp(sid, build(confirm("INTENT"), ops));
    assert.strictEqual(reason ? "block" : "pass", want, `${shape}: ${reason}`);
  }
}

const LEDGER = "bash bin/concern-ledger";
const ADDR = "--plans-dir /p --session-id s --format detail-plan --id C1 --reason fixed";
const BIN = path.join(F.ROOT, "bin").replace(/\\/g, "/");
const NEXT_STEP = `node "${BIN}/workflow/next-step" --session s`;
const drift = (step) => bash(`node "${BIN}/check-glossary-drift" --session s --step ${step} --record`);

caseBegin("stopped-check-rerun-is-a-follow-up", "hooks/lib/presentation-turn/reapproval-follow-up.js");
for (const [name, command] of [
  ["check-glossary-provenance", `node "${BIN}/check-glossary-provenance" --staged --session s`],
  ["review-doc-glossary", "bash bin/review-doc-glossary --staged --session s"],
  ["glossary-promote", "node bin/glossary-promote /plans/s-intent.md /repo"],
  ["concern-ledger accept", `${LEDGER} accept ${ADDR}`],
]) {
  test(`${name} after a re-approval passes at any step`, () => judge("write_code", [bash(command)], "pass"));
}
for (const [current, step] of [["write_code", "review_tests"], ["write_code", "review_security"], ["write_code", "review_docs"], ["outline", "outline"], ["detail", "detail"]]) {
  test(`check-glossary-drift --step ${step} passes while ${current} is the current step`, () => judge(current, [drift(step)], "pass"));
}
caseEnd();

caseBegin("returning-to-the-current-step-is-a-follow-up", "hooks/lib/presentation-turn/reapproval-follow-up.js");
for (const step of ["outline", "detail", "write_tests", "review_tests", "write_code", "run_tests", "review_security", "docs", "review_docs", "push_branch"]) {
  test(`the skill of ${step} passes while it is the current step`, () => judge(step, [skill(STEP_TO_SKILL[step])], "pass"));
}
test("WORKFLOW_BRANCHING_COMPLETE passes while branching_complete is the current step", () => {
  judge("branching_complete", [bash('echo "<<WORKFLOW_BRANCHING_COMPLETE: worktree: /wt>>"')], "pass");
});
test("a follow-up found after unrelated operations still counts", () => {
  judge("write_code", [bash("git status"), use("Read", { file_path: "/x" }), skill("write-code")], "pass");
});
caseEnd();

caseBegin("operations-that-do-not-return-are-blocked", "hooks/lib/presentation-turn/reapproval-follow-up.js");
for (const [name, step, ops] of [
  ["nothing", "write_code", []],
  ["an unrelated Read", "write_code", [use("Read", { file_path: "/x" })]],
  ["next-step only", "write_code", [bash(NEXT_STEP)]],
  ["git status only", "write_code", [bash("git status")]],
  ["reading a check's source", "write_code", [bash("cat bin/check-glossary-provenance")]],
  ["check-glossary-drift --step clarify_intent", "write_code", [drift("clarify_intent")]],
  ["check-glossary-drift of a step neither current nor a review step", "write_code", [drift("detail")]],
  ["concern-ledger reject", "write_code", [bash(`${LEDGER} reject ${ADDR}`)]],
  ["the skill of an earlier step", "write_code", [skill("make-outline-plan")]],
  ["the skill of a later step", "write_tests", [skill("write-code")]],
  ["a skill while the current step has none", "branching_complete", [skill("write-tests")]],
  ["WORKFLOW_BRANCHING_COMPLETE at another step", "write_code", [bash('echo "<<WORKFLOW_BRANCHING_COMPLETE: worktree: /wt>>"')]],
]) {
  test(`${name} after a re-approval blocks`, () => judge(step, ops, "block"));
}
test("a valid operation before the echo does not count", () => {
  const sid = at("write_code");
  const echo = confirm("INTENT");
  assert.notStrictEqual(followUp(sid, [user("go"), assistant([skill("write-code"), echo, DONE]), resultOf(echo)]), "");
  assert.notStrictEqual(followUp(sid, [user("go"), assistant([skill("write-code")]), assistant([echo]), resultOf(echo), assistant([DONE])]), "");
});
caseEnd();

caseBegin("plan-impact-judge-launch-is-a-follow-up-only-while-due", "hooks/lib/presentation-turn/reapproval-follow-up.js");
// #2929: real plan files and hashes, so the hook's own evaluation of the session decides.
const P = require("./feature-2929-plan-impact/fixture");
after(() => P.E.cleanup());
// underWay(sid) -> the session with write_code in progress.
function underWay(sid) {
  P.batch(sid, [F.st("write_code", "in_progress")]);
  return sid;
}
const due = () => underWay(P.due("fu", { at: "write_code" }));
const unchanged = () => underWay(P.planned("fu", { at: "write_code" }));
function judged() {
  const sid = due();
  P.verdict(sid, "agent", null);
  return sid;
}
const answerOf = (sid) => F.mod("hooks/workflow-state/plan-impact/evaluate").evaluatePlanImpact(sid, F.read(sid), { repoDir: P.E.REPO }).answer;
const agent = (type, tool) => use(tool || "Agent", { subagent_type: type, prompt: "/plans/input.md", description: "judge" });
const planImpactInput = () => bash(`node "${BIN}/workflow/plan-impact" input --session s`);

test("the due and the not-due fixtures differ in the evaluate answer", () => {
  assert.deepStrictEqual([due(), unchanged(), judged()].map(answerOf), ["judge", "clear", "clear"]);
});
for (const tool of ["Agent", "Task"]) {
  test(`launching plan-impact-judge with ${tool} passes while the judgment is due`, () => {
    judgeSession(due(), [agent("plan-impact-judge", tool)], "pass");
  });
}
test("plan-impact input followed by the launch passes while the judgment is due", () => {
  judgeSession(due(), [planImpactInput(), agent("plan-impact-judge")], "pass");
});
for (const [name, make] of [["no plan changed", unchanged], ["the verdict is recorded already", judged]]) {
  test(`launching plan-impact-judge blocks when ${name}`, () => judgeSession(make(), [agent("plan-impact-judge")], "block"));
}
test("launching another agent blocks while the judgment is due", () => {
  judgeSession(due(), [agent("general-purpose")], "block");
});
test("plan-impact input alone blocks while the judgment is due", () => judgeSession(due(), [planImpactInput()], "block"));
caseEnd();

caseBegin("what-counts-as-a-re-approval", "hooks/lib/presentation-turn/block-reasons.js");
for (const status of ["in_progress", "complete", "skipped"]) {
  test(`outline recorded ${status} makes the approval a re-approval`, () => {
    const sid = newSid();
    F.seed(sid, F.completeRange("workflow_init", "outline").concat([F.approval("outline"), F.st("outline", status)]));
    const echo = confirm("INTENT");
    assert.strictEqual(followUp(sid, sameEntry(echo, [bash("node bin/check-glossary-provenance --staged")])), "");
  });
}
test("the block names next-step and not the first approval's skill", () => {
  const reason = followUp(at("write_code"), sameEntry(confirm("INTENT"), []));
  assert.ok(reason.includes("next-step") && !reason.includes("make-outline-plan"), reason);
});
test("a refused echo, a past turn's echo and stop_hook_active ask for nothing", () => {
  const sid = at("write_code");
  const refused = confirm("INTENT");
  assert.strictEqual(followUp(sid, [user("go"), assistant([refused]), resultOf(refused, true), assistant([DONE])]), "", "refused");
  const past = laterEntry(confirm("INTENT"), []);
  assert.strictEqual(followUp(sid, past.concat([user("next"), assistant([DONE])])), "", "past turn");
  assert.strictEqual(followUp(sid, sameEntry(confirm("INTENT"), []), { stop_hook_active: true }), "", "stop_hook_active");
});
caseEnd();

caseBegin("initial-approval-unchanged", "hooks/lib/presentation-turn/block-reasons.js");
const PROVENANCE = "node bin/check-glossary-provenance --staged";
function initialRule(sid) {
  for (const ops of [[], [bash(PROVENANCE)], [bash(NEXT_STEP)]]) {
    assert.match(followUp(sid, sameEntry(confirm("INTENT"), ops)), /make-outline-plan/);
  }
  assert.strictEqual(followUp(sid, sameEntry(confirm("INTENT"), [skill("make-outline-plan")])), "");
  assert.strictEqual(followUp(sid, laterEntry(confirm("INTENT"), [])), "", "only the last entry is judged");
}
test("the first approval needs make-outline-plan", () => {
  const sid = newSid();
  F.seed(sid, F.completeRange("workflow_init", "clarify_intent"));
  initialRule(sid);
});
test("research finished before the approval does not make it a re-approval", () => {
  const sid = newSid();
  F.seed(sid, F.completeRange("workflow_init", "outline"));
  initialRule(sid);
});
test("an unreadable state is judged as the first approval", () => {
  const sid = newSid();
  fs.writeFileSync(F.statePath(sid), "{ not json");
  initialRule(sid);
});
caseEnd();

caseBegin("other-approvals-unchanged", "hooks/lib/presentation-turn/block-reasons.js");
test("CONFIRM_OUTLINE and CONFIRM_DETAIL keep their own follow-up while a later step is under way", () => {
  const sid = at("write_code");
  for (const [stage, next] of [["OUTLINE", "make-detail-plan"], ["DETAIL", "write-tests"]]) {
    for (const ops of [[bash(PROVENANCE)], [skill("write-code")]]) {
      assert.ok(followUp(sid, sameEntry(confirm(stage), ops)).includes(next), stage);
    }
    assert.strictEqual(followUp(sid, sameEntry(confirm(stage), [skill(next)])), "", stage);
    assert.strictEqual(followUp(sid, laterEntry(confirm(stage), [])), "", stage);
  }
});
caseEnd();
