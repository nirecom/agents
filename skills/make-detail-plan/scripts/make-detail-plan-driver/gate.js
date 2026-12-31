"use strict";
// The approval of the assembled plan: what follows each GATE_ACTION, and the completion of the step.

const F = require("../../../../bin/lib/skill-driver/frame");
const { checkPlanApproval } = require("../../../../hooks/workflow-state/plan-approval-check");
const { isMainWorktree, resolveSessionWorktreePath } = require("../../../../hooks/workflow-state/resolve-worktree-path");
const { gateAnswer, confirmSteps, settledBlock, PRESENT, UNTRUSTED, AUDIT_WAIT, AUDIT_BLOCK } = require("../../../../bin/lib/skill-driver/planning");
const { load, reprompt } = require("./common");

const { step, run, tool, sentinel, raw, linesOf, oneLine, need, blocked, stop, isText } = F;
const REVISIONS = 2;
const NEXT_STEP = "bin/workflow/next-step";

function git(dir, ...args) {
  const r = F.exec("git", ["-C", dir, ...args]);
  return r.code === 0 ? oneLine(r.out) : "";
}

// The branching the session has now; a linked worktree is named, any other checkout counts as main.
function branching(sid) {
  const cwd = process.cwd();
  const worktree = resolveSessionWorktreePath(sid) || (isMainWorktree(cwd) ? "" : git(cwd, "rev-parse", "--show-toplevel"));
  const branch = git(worktree || cwd, "branch", "--show-current") || "none";
  return { worktree, text: `branch: ${branch}|${worktree ? `worktree: ${worktree.replace(/\\/g, "/")}` : "main"}` };
}

function complete(c, shown = []) {
  const at = branching(c.sid);
  return c.answer("run", [shown,
    run(tool(NEXT_STEP, "--advance", "--step", "detail", "--complete", "--next")),
    step("Keep its NEXT_SKILL for the last step. Read rules/branch.md and rules/worktree.md."),
    !at.worktree && step("When ENFORCE_WORKTREE is on, run /worktree-start first, and put its branch and `worktree: <path>` into the next line."),
    run(sentinel("WORKFLOW_BRANCHING_COMPLETE", at.text)),
    step('Invoke NEXT_SKILL, or echo "<<WORKFLOW_WRITE_TESTS_NOT_NEEDED: <reason>>>" when no test is needed.')]);
}

function approval(sid) {
  const a = checkPlanApproval(sid, "detail");
  need(a.verdict === "approved", `the detail plan is not approved as it stands now (${a.verdict}${a.code ? `, ${a.code}` : ""})`);
  return a;
}

const changes = (c) => c.then("gate", "--result revise", "When the user asks for changes, run");

// Each takes (c, s, g), g = {body, reason}, and returns the text to print.
const ACTIONS = {
  ask: (c, s, g) => c.answer("confirm", [g.body,
    confirmSteps("detail", g.reason),
    c.then("gate", "--result approved", "After Allow, in the same turn, run"), changes(c)], { hint: UNTRUSTED, reason: g.reason }),
  proceed(c, s, g) {
    approval(c.sid);
    return complete(c, [g.body, step(`${PRESENT}, as one paragraph in CONV_LANG that holds the plan-link line of the next command. ${UNTRUSTED}`),
      run(tool("bin/plan-link", "--step", "detail"))]);
  },
  "present-and-stop"(c, s, g) {
    c.save({ ...s, scope: true });
    return c.answer("stop", [g.body, step(`${PRESENT}, the scope change of GATE_HINT and the plan section it concerns; then end the turn.`),
      step("When the user approves, first send the recorded PM notifications per skills/_shared/pm-notify.md."),
      c.then("gate", "--result scope-approved"), changes(c)], { hint: UNTRUSTED, reason: g.reason });
  },
  "audit-wait": (c, s, g) => c.answer("wait", [g.body,
    step(AUDIT_WAIT),
    step("When the verdict is recorded, run next-step --gate again."), c.then("gate", "--input <its stdout>")], { hint: UNTRUSTED, reason: g.reason }),
  "audit-block"(c, s, g) {
    if (settledBlock(g.reason)) {
      return reprompt(c, s, [g.body, F.line("REASON", g.reason), step(`Pass on the findings of the audit and ask for a plan that fixes them. ${UNTRUSTED}`)]);
    }
    return c.answer("stop", [g.body, step(AUDIT_BLOCK),
      step("Only after the user replies that they accept, run that command, then next-step --gate again."),
      c.then("gate", "--input <its stdout>")], { hint: UNTRUSTED, reason: g.reason });
  },
  none: (c, s, g) => c.answer("stop", g.body, { hint: F.HALT_HINT, reason: g.reason }),
};

function follow(c, s) {
  need(isText(c.input), "the output of next-step --gate is empty");
  const { action, reason, foreign } = gateAnswer(c.input, "detail");
  need(action, "the input holds no GATE_ACTION");
  const g = { reason, body: linesOf(c.input).filter((l) => !/^(?:GATE_ACTION|REASON)=/.test(l)).map(raw) };
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) blocked(`next-step --gate printed an unknown GATE_ACTION: ${action}`);
  return ACTIONS[foreign ? "none" : action](c, s, g);
}

const RESULTS = {
  approved(c) {
    if (approval(c.sid).waived) blocked("no approval was given: CONFIRM_DETAIL is off; run next-step --gate again");
    return complete(c);
  },
  "scope-approved"(c, s) {
    need(s.scope, "no scope change is waiting for an approval");
    c.save({ ...s, scope: false });
    return c.answer("run", [run(tool(NEXT_STEP, "--gate", "--scope-change-approved")), c.then("gate", "--input <its stdout>")]);
  },
  revise(c, s) {
    if (s.revisions >= REVISIONS) stop(`the plan was already revised ${REVISIONS} times on the user's request; ask how to go on`);
    return reprompt(c, { ...s, revisions: s.revisions + 1, scope: false }, [
      step("Ask the user what to change, unless they said it, and pass it on verbatim as a revision of the existing plan.")]);
  },
};

function gate(c) {
  const s = load(c, ["gate"], "the plan has not passed its assembly; begin again at --at start or --at exit");
  return c.result === undefined ? follow(c, s) : RESULTS[c.result](c, s);
}

module.exports = { gate };
