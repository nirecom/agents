"use strict";
// tests/bin/feature-3314-exits/reapprove.js
// #3314 S2: the re-approval procedure of the detail plan, step by step through the real CLIs and hooks:
// intent.md → its drift record → next-step --gate → the plan line and the Stop hook → the echo → the
// approval → the drift records of outline and detail. No approval event is written by hand.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./scene");
const J = require("../../lib/approval-scene-judge");
const audit = require("../../lib/pre-confirm-audit-settle");

const A = X.A;
const field = (out, key) => (String(out).match(new RegExp(`^${key}="?(.*?)"?$`, "m")) || [])[1] || "";

// approve(s, what): present the plan, end the turn, echo when the Stop hook asks, and let the user allow it.
async function approve(s, what) {
  const before = A.approvalsOf(s);
  await J.reachDialog(s, what);
  const r = await A.mark(s);
  assert.strictEqual(r.code, 0, `${what}: workflow-mark; ${J.show(r)}`);
  assert.strictEqual(A.approvalsOf(s), before + 1, `${what}: the approval was not recorded; ${J.show(r)}`);
  s.reapproved = true;
}

// judgePlanImpact(s): the re-approved plan is judged first (#2929). Only the judge's reply is a stub,
// with verdict none; next-step, input and record are the real CLIs.
async function judgePlanImpact(s) {
  const n = await X.nextStep(s);
  assert.match(n.out, /^ACTION=invoke$/m, `next-step after the re-approval; ${X.show(n)}`);
  assert.match(n.out, /^REASON=['"]?plan-impact-judge['"]?$/m, `next-step does not ask for the plan-impact judgment; ${X.show(n)}`);
  const input = await X.cli(s, "bin/workflow/plan-impact", ["input", "--session", s.sid]);
  assert.strictEqual(input.code, 0, `plan-impact input; ${X.show(input)}`);
  const key = field(fs.readFileSync(input.out.trim(), "utf8").replace(/\r/g, "").replace(/^key: /m, "key="), "key");
  assert.ok(key, `the input file holds no key; ${X.show(input)}`);
  const reply = path.join(s.plansDir, `${s.sid}-plan-impact-reply.txt`);
  fs.writeFileSync(reply, `PLAN_IMPACT: key=${key} result=none return_step=-\nREASON: the fixture change needs no downstream fix\n`);
  const r = await X.cli(s, "bin/workflow/plan-impact", ["record", "--session", s.sid, "--reply-file", reply]);
  assert.strictEqual(r.code, 0, `plan-impact record; ${X.show(r)}`);
}

const bash = (s, command, stdout) => A.spawnHook("hooks/workflow-mark.js", { session_id: s.sid, transcript_path: s.transcript,
  cwd: s.cwd, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command, description: "approval" },
  tool_response: { stdout, stderr: "", interrupted: false, exit_code: 0 } }, A.envOf(s), s.cwd);

// approveReentry(s, hint, step): the user allows the REENTRY_APPROVAL echo the hint names.
async function approveReentry(s, hint, step) {
  assert.match(hint, new RegExp(`WORKFLOW_REENTRY_APPROVED_${step}`), `the hint does not name the re-entry approval of ${step}: ${hint}`);
  const sentinel = `<<WORKFLOW_REENTRY_APPROVED_${step}: step=${step} kind=reentry-approval over-limit one more round>>`;
  await bash(s, `echo "${sentinel}"`, `${sentinel}\n`);
}

// gate(s) -> the actions next-step --gate answered on the way to the user's confirm, obeying each one.
async function gate(s) {
  const seen = [];
  for (let i = 0; i < 6; i += 1) {
    const r = await X.nextStep(s, "--gate");
    const action = field(r.out, "GATE_ACTION");
    const reason = field(r.out, "REASON");
    seen.push(reason.includes("reentry-limit") ? `${action}:reentry-limit` : action);
    if (action === "ask") return seen;
    if (action === "audit-wait" && field(r.out, "GATE_AUDIT_RUN_ID")) {
      A.inScene(s, () => audit.finalize(s.sid, field(r.out, "GATE_AUDIT_RUN_ID"), "CONTINUE"));
    } else if (action === "audit-block" && reason.includes("reentry-limit")) {
      await approveReentry(s, field(r.out, "GATE_HINT"), "clarify_intent");
    } else assert.fail(`next-step --gate gave no way on (${seen.join(" → ")}); ${X.show(r)}`);
  }
  return assert.fail(`next-step --gate never reached the confirm: ${seen.join(" → ")}`);
}

const revise = (s, rows, tag) => {
  fs.writeFileSync(s.file, X.intentBody(s.sid, rows, tag || "v2"));
  A.publish(s);
};

// reapprove(s): steps 2 to 5 of the procedure; the caller revised intent.md (step 1) and re-runs its check (step 6).
async function reapprove(s) {
  X.must(await X.drift(s, "clarify_intent"), 0, "drift record of the revised intent");
  const seen = await gate(s);
  const want = s.situation === "intent-held" ? ["audit-block:reentry-limit", "audit-wait", "ask"] : ["audit-wait", "ask"];
  assert.deepStrictEqual(seen, want, "the actions of next-step --gate on the way to the confirm");
  await approve(s, "re-approval");
  A.newTurn(s, "go on");
}

module.exports = { approve, approveReentry, gate, revise, reapprove, judgePlanImpact, field };
