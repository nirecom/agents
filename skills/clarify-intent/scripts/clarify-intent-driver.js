#!/usr/bin/env node
"use strict";
// /clarify-intent as directives (#3331). Begin with --at start --session <sid> --result ready --input <request text>;
// every later call is printed by the one before it. A point without --result prints its open question again.
// It writes its own state only: the intent, the sentinels and every change of an issue are the caller's.

const F = require("../../../bin/lib/skill-driver/frame");
const { start } = require("./clarify-intent-driver/start");
const { companions } = require("./clarify-intent-driver/companions");
const { interview } = require("./clarify-intent-driver/interview");
const { type, write } = require("./clarify-intent-driver/write");
const { gate } = require("./clarify-intent-driver/gate");
const { completion } = require("./clarify-intent-driver/completion");

const WITH_INPUT = new Set(["start ready", "start skip", "companions offer", "companions answered", "write answered",
  "gate revised", "completion token", "completion failed"]);

F.runDriver({
  name: "clarify-intent",
  file: "skills/clarify-intent/scripts/clarify-intent-driver.js",
  check(o) {
    if (o.session === undefined) return "--session is missing";
    const call = `${o.at} ${o.result || ""}`.trim();
    if (call === "completion" || WITH_INPUT.has(call) === (o.input !== undefined)) return null;
    return `${call} ${o.input === undefined ? "needs" : "takes no"} --input`;
  },
  points: {
    start: { results: ["ready", "skip", "noninteractive"], input: "text?", run: start },
    companions: { results: ["offer", "answered", "confirmed", "declined"], optional: true, input: "text?", run: companions },
    interview: { results: ["asked", "done"], optional: true, run: interview },
    type: { results: ["yes", "no"], optional: true, run: type },
    write: { results: ["answered", "add", "skip"], optional: true, input: "text?", run: write },
    gate: { results: ["revised"], optional: true, input: "text?", run: gate },
    completion: { results: ["token", "failed", "reopen", "remove", "retry", "skip", "manual", "abort"], optional: true, input: "text?", run: completion },
  },
}, process.argv.slice(2));
