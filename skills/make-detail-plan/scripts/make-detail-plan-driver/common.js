"use strict";
// What the parts of make-detail-plan-driver.js share: the upstream plans and the planner loop.
// State: phase judge -> planner -> review -> gate; the counters live in it, so --at start resets them.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { planPath, load, wrapperCommand } = require("../../../../bin/lib/skill-driver/planning");
const { plannerLoop, TO_DRAFT } = require("../../../../bin/lib/skill-driver/planner-loop");

const { step, run } = F;
const WRAPPER = "skills/make-detail-plan/scripts/run-codex-review-loop.sh";

// upstreams(sid) -> [[key, path]] of the intent and the outline that exist.
const upstreams = (sid) => ["INTENT_MD", "OUTLINE_MD"].map((k) => [k, planPath(sid, k)]).filter(([, p]) => fs.existsSync(p));

function reviewRun(c, s) {
  c.save({ ...s, phase: "review", accepting: false });
  return c.answer("run", [
    run(wrapperCommand(c, WRAPPER)),
    step("Whatever its exit code, show one status line for the round; its diagnostics are in the detail-debug.log of the session."),
    step("When a concern holds `[upstream-inconsistency `, first follow skills/_shared/codex-review-loop/upstream-inconsistency-pause.md."),
    step("When a concern holds `[glossary-drift `, settle it per skills/_shared/glossary-drift-check.md `## Reviewer-raised drift`, stage detail."),
    c.then("exit", "--result <the exit code of the wrapper>"),
  ]);
}

const loop = plannerLoop({
  name: "make-detail-plan",
  agent: "detail-planner",
  planKey: "DETAIL_MD",
  plan: (c) => planPath(c.sid, "DETAIL_MD"),
  upstream: (c) => upstreams(c.sid).map(([, p]) => p),
  upstreamNames: "the intent or the outline",
  copyPoint: "check-copy",
  malformedAsk: "make-detail-plan.malformed-cap",
  passed: reviewRun,
});

module.exports = { planPath, upstreams, load, loop, reprompt: loop.reprompt, target: loop.target, TO_DRAFT };
