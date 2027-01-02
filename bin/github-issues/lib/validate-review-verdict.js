#!/usr/bin/env node
// bin/github-issues/lib/validate-review-verdict.js — decide whether a reviewer's verdict may
// replace the survey's, and format the single-line note that records it. The reviewer is an LLM
// reading untrusted text, so its answer must survive a structural check against the survey
// artifact; anything else folds to `invalid`, which upholds the survey verdict.
// CLI (always exit 0 — a classifier, not a gate):
//   --artifact <survey.json> --review-raw <raw.txt> → `valid|invalid`, reason, canonical review JSON
//   --format-note --from <final.json> → one comment-safe note read from the artifact (preferred)
//   --format-note --survey-verdict A --review-verdict B --status S --reason "<text>" → same, explicit
"use strict";

const fs = require("fs");
const constants = require("./validate-review-verdict/constants");
const { validateArtifact } = require("./validate-review-verdict/artifact");
const { validate, readAnswer, validateAnswer } = require("./validate-review-verdict/verdict");
const { formatNote, stripCommentMarkers } = require("./validate-review-verdict/note");

module.exports = { validate, readAnswer, validateAnswer, validateArtifact, formatNote, stripCommentMarkers, ...constants };

function readArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

// The note is read out of the artifact so that the model which dispatches the reopen cannot paraphrase
// a reason; an unreadable artifact yields a note that SAYS so, never a plausible-looking blank one.
function noteFrom(file) {
  let final = null;
  try {
    final = JSON.parse(fs.readFileSync(String(file), "utf8"));
  } catch (_e) {
    final = null;
  }
  if (!final || typeof final !== "object") return "verdict review: the final verdict artifact could not be read";
  const review = final.review && typeof final.review === "object" ? final.review : {};
  const survey = final.survey && typeof final.survey === "object" ? final.survey : {};
  const verdict = review.verdict === undefined || review.verdict === null ? final.verdict : review.verdict;
  return formatNote(survey.verdict, verdict, review.status, review.reason);
}

function judge(args) {
  let artifact = null;
  let raw = "";
  try {
    artifact = JSON.parse(fs.readFileSync(String(args.artifact), "utf8"));
  } catch (_e) {
    return "invalid\nsurvey artifact is missing or unparseable";
  }
  try {
    raw = fs.readFileSync(String(args["review-raw"]), "utf8");
  } catch (_e) {
    return "invalid\nreview output is missing or unreadable";
  }
  let result;
  try {
    result = validate(artifact, raw);
  } catch (e) {
    result = { ok: false, reason: "validator error: " + (e && e.message ? e.message : String(e)) };
  }
  return result.ok ? "valid\n\n" + JSON.stringify(result.review) : "invalid\n" + result.reason;
}

function main(args) {
  if (!args["format-note"]) return judge(args);
  if (args.from !== undefined && args.from !== true) return noteFrom(args.from);
  return formatNote(args["survey-verdict"], args["review-verdict"], args.status, args.reason);
}

if (require.main === module) process.stdout.write(main(readArgs(process.argv.slice(2))) + "\n");
