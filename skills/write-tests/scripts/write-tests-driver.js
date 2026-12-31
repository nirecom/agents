#!/usr/bin/env node
"use strict";
// /write-tests as directives (#3331), one call per point, each with --session <sid>:
//   start | destinations --input <json> | language --result supported|skip|abort | approve --result approved|revise
//   | model --result <alias> | gate [--result approved|revise] | completion | not-needed --input <json>
// It stages and advances nothing; those commands are printed.

const F = require("../../../bin/lib/skill-driver/frame");
const { ALLOWED_MODEL_ALIASES } = require("../../../hooks/lib/role-model");
const plan = require("./write-tests-driver/plan");
const finish = require("./write-tests-driver/finish");

F.runDriver({
  name: "write-tests",
  file: "skills/write-tests/scripts/write-tests-driver.js",
  points: {
    start: { run: plan.start },
    destinations: { input: "text?", run: plan.destinations },
    language: { results: ["supported", "skip", "abort"], run: plan.language },
    approve: { results: ["approved", "revise"], run: plan.approve },
    model: { results: ALLOWED_MODEL_ALIASES, run: plan.model },
    gate: { results: ["approved", "revise"], optional: true, run: finish.gate },
    completion: { run: finish.completion },
    "not-needed": { input: "text?", run: finish.notNeeded },
  },
}, process.argv.slice(2));
