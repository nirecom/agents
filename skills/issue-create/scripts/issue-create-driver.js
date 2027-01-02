#!/usr/bin/env node
"use strict";
// /issue-create as directives (#3331). Run it in the repository the issue belongs to, or name one in the request.
//   --at start --input <request.json>; every later call is printed by the one before it, with its --result tokens.
// Every point takes --session; a caller without a session leaves it out at start, and the printed calls carry one.

const crypto = require("node:crypto");
const F = require("../../../bin/lib/skill-driver/frame");
const { start } = require("./issue-create-driver/start");
const { body, route, survey } = require("./issue-create-driver/route");
const { review, gate } = require("./issue-create-driver/review");
const { reviewAgent } = require("./issue-create-driver/issue-review");
const { reviewPm, reviewPick, reviewSent, reviewReply } = require("./issue-create-driver/review-pm");
const { unreviewed } = require("./issue-create-driver/unreviewed");
const { decide } = require("./issue-create-driver/decide");
const { dispatch, record } = require("./issue-create-driver/dispatch");

const EITHER = new Set(["start", "route"]);

const def = {
  name: "issue-create",
  file: "skills/issue-create/scripts/issue-create-driver.js",
  check(o) {
    if (o.session === undefined) return "--session is missing";
    return EITHER.has(o.at) && (o.result === undefined) === (o.input === undefined) ? "this point needs one of --result and --input" : null;
  },
  points: {
    start: { results: ["run-issue-setup", "skip-this-time"], optional: true, input: "text?", run: start },
    body: { results: ["fix-now", "template", "bypass"], input: "text?", run: body },
    route: { results: ["answered"], optional: true, input: "text?", run: route },
    survey: { results: ["complete", "no_candidates", "failed"], input: "text?", inputIsPath: true, run: survey },
    "review-pm": { results: ["listed", "failed"], input: "text?", inputIsPath: true, run: reviewPm },
    "review-pick": { results: ["answered"], input: "text", run: reviewPick },
    "review-sent": { results: ["ok", "failed"], run: reviewSent },
    "review-reply": { results: ["received", "timeout"], input: "text?", inputIsPath: true, run: reviewReply },
    "review-agent": { results: ["done", "failed"], run: reviewAgent },
    unreviewed: { results: ["approved", "declined"], run: unreviewed },
    review: { results: ["revised"], input: "text", run: review },
    gate: { results: ["answered"], run: gate },
    decide: { results: ["agree", "disagree", "approved", "reviewer", "declined"], input: "text?", run: decide },
    dispatch: { results: /^\d+$/, input: "text", run: dispatch },
    record: { input: "text", run: record },
  },
};

const argv = process.argv.slice(2);
const sessionless = argv[argv.indexOf("--at") + 1] === "start" && !argv.includes("--session");
F.runDriver(def, sessionless ? [...argv, "--session", `no-session-${crypto.randomBytes(8).toString("hex")}`] : argv);
