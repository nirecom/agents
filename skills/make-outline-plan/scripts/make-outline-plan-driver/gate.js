"use strict";
// The approval of the outline: the glossary check, what follows each GATE_ACTION, and the completion of the step.

const F = require("../../../../bin/lib/skill-driver/frame");
const { gateAnswer, confirmSteps, settledBlock, PRESENT, UNTRUSTED, AUDIT_WAIT, AUDIT_BLOCK } = require("../../../../bin/lib/skill-driver/planning");
const { load, detailSkip } = require("./common");

const { step, run, tool, relay, raw, linesOf, need } = F;
const NEXT_STEP = "bin/workflow/next-step";
const DRIFT = "bin/check-glossary-drift";
const NOT_APPROVED = "the outline has not passed its review; begin again at --at start or --at exit";

const SUMMARY = "In CONV_LANG, one paragraph per approach (rationale, trade-offs, delivery plan), then `Recommended approach: <name> — <one-line reason>`.";
const changes = (c) => c.then("gate", "--result revise", "When the user asks for changes, run");
const again = (c, before) => c.then("gate", "", before);

// Each takes (c, shown, reason) and returns the text to print; an answer that is not listed is blocked.
const ACTIONS = {
  proceed: (c, shown) => detailSkip(c, [shown, step(`${PRESENT}, as one paragraph in CONV_LANG, without the confirm sentinel.`)], { hint: UNTRUSTED }),
  ask: (c, shown, reason) => c.answer("present", [shown, step(SUMMARY), confirmSteps("outline", reason),
    step("After Allow, in the same turn, follow skills/_shared/jev-two-stage-judge.md with point=detail-skip stage=outline."),
    c.then("completion", "--result true|false", "Pass SKIP"), changes(c)], { hint: UNTRUSTED }),
  "audit-wait": (c, shown) => c.answer("audit-wait", [shown, step(AUDIT_WAIT), again(c, "Once the verdict is recorded, run")], { hint: UNTRUSTED }),
  "audit-block": (c, shown, reason) => c.answer("audit-block", [shown, settledBlock(reason)
    ? c.then("gate", "--result revise", "Have the planner fix the findings of the audit: run")
    : [step(AUDIT_BLOCK), again(c, "Only after the user replies that they accept: run that command, then")]], { hint: UNTRUSTED }),
  none: (c, shown, reason) => c.answer("stop", shown, { hint: F.HALT_HINT, reason: reason || "the workflow has no gate now" }),
};

function askGate(c) {
  const r = c.cli(NEXT_STEP, ["--gate", "--session", c.sid]);
  return { ...gateAnswer(r.out, "outline"), ok: r.code === 0, why: F.whyOf(NEXT_STEP, r), shown: relay(r.out) };
}

function gateOf(c, s) {
  c.save(s);
  const drift = c.cli(DRIFT, ["--session", c.sid, "--step", "outline", "--record"]);
  if (drift.code === 1) {
    return c.answer("fix", [linesOf(drift.out).filter((l) => !/^RUN(?:_CONTINUE)?=/.test(l)).map(raw),
      step("The outline drifts from the glossary, as the lines above say; no approval passes it. Correct the wording in the outline, or add the term to the intent glossary, per skills/_shared/glossary-drift-check.md `## Deterministic check`."),
      again(c, "Once every finding is settled, run"),
      c.then("gate", "--result revise", "When a fix changes more than wording, run instead")], { hint: UNTRUSTED });
  }
  need(drift.code === 0, F.whyOf(DRIFT, drift));
  const g = askGate(c);
  if (!g.ok || !g.action || !Object.prototype.hasOwnProperty.call(ACTIONS, g.action)) {
    return c.answer("blocked", g.shown, { hint: F.HALT_HINT, reason: g.ok ? `next-step --gate gave no answer this step knows: ${g.action || "nothing"}` : g.why });
  }
  return ACTIONS[g.foreign ? "none" : g.action](c, g.shown, g.reason);
}

function completion(c) {
  const s = load(c, ["skipped", "gate"], NOT_APPROVED);
  if (s.phase === "gate") {
    const g = askGate(c);
    need(g.ok && g.action === "proceed" && !g.foreign, `the outline is not approved as it stands now (GATE_ACTION=${g.action || "none printed"}); run --at gate again`);
  }
  return c.answer("run", [run(tool(NEXT_STEP, "--advance", "--step", "outline", "--complete", "--next")), step("Follow its output.")]);
}

module.exports = { gateOf, completion, NOT_APPROVED };
