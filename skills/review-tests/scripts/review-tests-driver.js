#!/usr/bin/env node
"use strict";
// /review-tests as directives (#3331). Every call takes --session <sid>.
//   --at start [--input <the fallback-report file>] | language --result supported|skip|abort | judged --input <JSON {gaps: [n]}>
//   --at exit | brief --result <exit code> --input <the REVIEW_LOOP_ or FALLBACK_ lines of the stdout>
//   --at triage --input <JSON {rejects: [{id, reason}], fixed, drift, remaining, upstream: [id]}>
//   --at high --input <JSON {id, reason, discrim}> | high-answer --result approved|declined | report
// It runs the gate, the selection, the assembly and the glossary check itself; the reviews, the ledger
// commands and every sentinel it only prints, the sentinels for the main conversation.

const F = require("../../../bin/lib/skill-driver/frame");
const S = require("./review-tests-driver/start");
const E = require("./review-tests-driver/exit");
const T = require("./review-tests-driver/triage");

const EXIT_CODE = /^\d{1,3}$/;

F.runDriver({
  name: "review-tests",
  file: "skills/review-tests/scripts/review-tests-driver.js",
  points: {
    start: { input: "text?", inputIsPath: true, run: S.start },
    language: { results: ["supported", "skip", "abort"], run: S.language },
    judged: { input: "text?", run: S.judged },
    exit: { results: EXIT_CODE, input: "text?", run: E.exit },
    brief: { results: EXIT_CODE, input: "text?", run: E.brief },
    triage: { input: "text?", run: T.triage },
    high: { input: "text?", run: T.high },
    "high-answer": { results: ["approved", "declined"], run: T.highAnswer },
    report: { run: T.report },
  },
}, process.argv.slice(2));
