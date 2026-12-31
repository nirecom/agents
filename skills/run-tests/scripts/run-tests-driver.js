#!/usr/bin/env node
"use strict";
// /run-tests as directives (#3331), one call per point, each with --session <sid>, run in the worktree root:
//   start | merge-base --result <sha>|HEAD|abort | select --input <json> | empty --result skip|all|specify
//   | calibrate --result calibrate|defer|verify | dispatch [--input <json>] | settle --result <status>
//   | baseline --result <exit>
// It publishes the test-runner payload and records a "not now"; every other effect is a printed command.

const F = require("../../../bin/lib/skill-driver/frame");
const select = require("./run-tests-driver/select");
const dispatch = require("./run-tests-driver/dispatch");
const settle = require("./run-tests-driver/settle");

F.runDriver({
  name: "run-tests",
  file: "skills/run-tests/scripts/run-tests-driver.js",
  points: {
    start: { run: select.start },
    "merge-base": { results: /^(?:HEAD|abort|[0-9a-f]{7,40})$/, run: select.mergeBase },
    select: { input: "text?", run: select.select },
    empty: { results: ["skip", "all", "specify"], run: select.empty },
    calibrate: { results: ["calibrate", "defer", "verify"], run: dispatch.calibrate },
    dispatch: { input: "text?", run: dispatch.again },
    settle: { results: settle.OUTCOMES, run: settle.settle },
    baseline: { results: /^[0-9]{1,3}$/, run: settle.baseline },
  },
}, process.argv.slice(2));
