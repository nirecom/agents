#!/usr/bin/env node
"use strict";
// /make-outline-plan as directives (#3331). Every call takes --session <sid>.
//   --at start [--result <the chosen *-intent.md>] | skip --result true|false | model --result <alias>
//   --at draft --input <planner reply> | written | copy --result keep|revise | research --result approve|answer|scope
//   --at exit --result <wrapper exit code> | choose --result adopted|changed
//   --at gate [--result revise] | completion --result true|false
// It writes its own state and carries the issues into the outline; the review and the sentinels it only prints.

const F = require("../../../bin/lib/skill-driver/frame");
const { ALLOWED_MODEL_ALIASES } = require("../../../hooks/lib/role-model");
const entry = require("./make-outline-plan-driver/entry");
const planner = require("./make-outline-plan-driver/planner");
const review = require("./make-outline-plan-driver/review");
const { completion } = require("./make-outline-plan-driver/gate");

const VERDICT = ["true", "false"];

F.runDriver({
  name: "make-outline-plan",
  file: "skills/make-outline-plan/scripts/make-outline-plan-driver.js",
  check: (o) => (o.session === undefined ? "--session is missing" : entry.refusedChoice(o)),
  points: {
    start: { results: /^[^/\\]+-intent\.md$/, optional: true, run: entry.start },
    skip: { results: VERDICT, run: entry.skip },
    model: { results: ALLOWED_MODEL_ALIASES, run: planner.model },
    draft: { input: "text?", run: planner.draft },
    written: { run: planner.written },
    copy: { results: ["keep", "revise"], run: planner.copy },
    research: { results: ["approve", "answer", "scope"], run: planner.research },
    exit: { results: /^\d{1,3}$/, run: review.exit },
    choose: { results: ["adopted", "changed"], run: review.choose },
    gate: { results: ["revise"], optional: true, run: review.gate },
    completion: { results: VERDICT, run: completion },
  },
}, process.argv.slice(2));
