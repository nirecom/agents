#!/usr/bin/env node
"use strict";
// /make-detail-plan as directives (#3331). Every call takes --session <sid>.
//   --at start | model --result <alias> | draft --input <planner reply>
//   --at written (the main conversation wrote the plan itself) | check-draft --result keep|revise
//   --at check-copy --result keep|revise | research --result approve|answer|scope
//   --at exit --result <wrapper exit code> [--input <stdout of review-loop-upstream list>]
//   --at assemble | gate --input <stdout of next-step --gate> | gate --result revise|approved|scope-approved
// draft and written read the plan file and never write it; the review, the gate and the sentinels are only printed.

const F = require("../../../bin/lib/skill-driver/frame");
const { ALLOWED_MODEL_ALIASES } = require("../../../hooks/lib/role-model");
const planner = require("./make-detail-plan-driver/planner");
const review = require("./make-detail-plan-driver/review");
const { gate } = require("./make-detail-plan-driver/gate");

F.runDriver({
  name: "make-detail-plan",
  file: "skills/make-detail-plan/scripts/make-detail-plan-driver.js",
  check(o) {
    if (o.session === undefined) return "--session is missing";
    if (o.at === "gate" && (o.input === undefined) === (o.result === undefined)) return "gate takes either --input or --result";
    return null;
  },
  points: {
    start: { run: planner.start },
    model: { results: ALLOWED_MODEL_ALIASES, run: planner.model },
    draft: { input: "text", run: planner.draft },
    written: { run: planner.written },
    "check-draft": { results: ["keep", "revise"], run: planner.checkDraft },
    "check-copy": { results: ["keep", "revise"], run: planner.checkCopy },
    research: { results: ["approve", "answer", "scope"], run: planner.research },
    exit: { results: /^\d{1,3}$/, input: "text?", run: review.exit },
    assemble: { run: review.assembleAccepted },
    gate: { results: ["revise", "approved", "scope-approved"], optional: true, input: "text?", run: gate },
  },
}, process.argv.slice(2));
