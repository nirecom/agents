"use strict";
// What survey-code-driver.js and survey-history-driver.js share (#3331): the artifact path and the input file.
// surveyPaths(c, name) -> {artifact, input, source}; source is intent, context or none.

const fs = require("node:fs");
const F = require("./frame");
const { planPath } = require("./planning");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

const { line, blocked, need, isObject, isText } = F;
const fwd = (p) => p.replace(/\\/g, "/");

// The caller's {artifact_path, context_path} replace the paths under the plans dir.
function givenPaths(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch (e) {
    return blocked(`the --input file is no JSON: ${e.message}`);
  }
  need(isObject(o), "the --input file holds no JSON object");
  const [artifact, context] = ["artifact_path", "context_path"].map((k) => {
    need(isText(o[k]) && !/[\r\n]/.test(o[k]), `${k} must be a path on one line`);
    return fwd(toWindowsPath(o[k]));
  });
  need(fs.existsSync(context), `the context file does not exist: ${context}`);
  return { artifact, input: context, source: "context" };
}

function surveyPaths(c, name) {
  if (c.input !== undefined) return givenPaths(c.input);
  const artifact = `${c.plansDir}/${c.sid}-${name}.md`;
  const intent = planPath(c.sid, "INTENT_MD");
  if (fs.existsSync(intent)) return { artifact, input: intent, source: "intent" };
  const context = `${c.plansDir}/${c.sid}-context.md`;
  return fs.existsSync(context) ? { artifact, input: context, source: "context" } : { artifact, input: "", source: "none" };
}

const pathLines = (p) => [line("ARTIFACT", p.artifact), line("INPUT", p.input), line("INPUT_SOURCE", p.source)];

module.exports = { surveyPaths, pathLines };
