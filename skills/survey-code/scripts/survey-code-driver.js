#!/usr/bin/env node
"use strict";
// /survey-code as directives (#3331): --at start --session <sid> [--input <JSON {artifact_path, context_path}>]
// Read-only: it names the input and the artifact, and the caller writes the artifact.

const F = require("../../../bin/lib/skill-driver/frame");
const { surveyPaths, pathLines } = require("../../../bin/lib/skill-driver/survey");

const { step } = F;

function start(c) {
  const p = surveyPaths(c, "survey-code");
  return c.answer("judge", [pathLines(p),
    p.source === "none"
      ? step("There is no input file: go on with an empty claim list.")
      : step(`Read INPUT before any code${p.source === "context" ? ', sections "User initial prompt" and "Issue body"' : ""}, and extract the claims (SVC-1).`),
    step("Survey the code and verify the claims (SVC-2)."),
    step("Write ARTIFACT, then present the findings (SVC-3).")]);
}

F.runDriver({
  name: "survey-code",
  file: "skills/survey-code/scripts/survey-code-driver.js",
  points: { start: { input: "text?", run: start } },
}, process.argv.slice(2));
