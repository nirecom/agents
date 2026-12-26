"use strict";
// Reads the result files of the subagents (#2708). They are untrusted input: nothing in them is run,
// and a result of another shape is not used at all.

const fs = require("node:fs");
const { extractBlocks } = require("../../user-block-guard.d/blocks");

// A shorter line of a <user> block ("OK", "TODO") also occurs in text that was not copied from it.
const MIN_COPIED_LINE = 12;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string";
const isNumber = (v) => Number.isInteger(v) && v > 0;
const optional = (check) => (v) => v == null || check(v);
const oneOf = (...values) => (v) => values.includes(v);
const listOf = (check) => (v) => Array.isArray(v) && v.every(check);
const shape = (checks) => (v) => isObject(v) && Object.entries(checks).every(([key, check]) => check(v[key]));

const isResult = shape({
  number: isNumber,
  verification_level: oneOf("deep", "screened", "skipped"),
  verdict: optional(oneOf("candidate", "valid")),
  category: optional(oneOf("1", "2", "3", "4", "5", "6", "7")),
  confidence: optional(oneOf("high", "medium")),
  operation: optional(isText),
  evidence: optional(shape({
    prs: optional(listOf(isNumber)), issues: optional(listOf(isNumber)), commits: optional(listOf(isText)),
    files: optional(listOf(shape({ path: isText, line: isNumber }))), tests: optional(listOf(isText)),
    paths: optional(listOf(shape({ path: isText }))), body_quote: optional(isText),
  })),
  merge_into: optional(shape({ number: isNumber, overlap: isText, explanation: isText })),
  reason: optional(isText),
  done: optional(listOf(isText)),
  remaining: optional(listOf(isText)),
  records: optional(isObject),
});

const isWellFormed = (result) => isResult(result) && (result.verdict !== "candidate" || Boolean(result.confidence));

// A row about an issue of another batch is dropped; a late file has no `numbers` to compare with.
function readFile({ k, result: file, numbers }, surveyId) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return { reason: "no-result", results: [] };
    throw e;
  }
  try {
    const data = JSON.parse(text);
    const ours = isObject(data) && data.schema_version === 1 && data.survey_id === surveyId && data.k === k && Array.isArray(data.results);
    if (!ours) return { reason: "malformed", results: [] };
    return { reason: "", results: numbers ? data.results.filter((r) => numbers.includes(r?.number)) : data.results };
  } catch {
    return { reason: "malformed", results: [] };
  }
}

// readResults(batches, surveyId) -> {results: Map<number, result>, missing}: `missing` is the reason
// for an issue that no file mentions. A result that names no issue cannot be reported per issue.
function readResults(batches, surveyId) {
  const files = batches.map((batch) => readFile(batch, surveyId));
  const results = new Map();
  for (const result of files.flatMap((file) => file.results)) {
    if (isObject(result) && isNumber(result.number) && !results.has(result.number)) results.set(result.number, result);
  }
  const missing = files.some((file) => file.reason === "malformed") ? "malformed" : "no-result";
  return { results, missing };
}

// The text of a <user> block must reach neither the screen, nor a comment, nor the store.
function copiesUserBlock({ reason, done, remaining, merge_into: mergeInto }, { body, comments }) {
  const secret = [body, ...comments.map((c) => c.body)].flatMap(extractBlocks)
    .flatMap((block) => block.replace(/<\/?user\b[^>]*>/gi, "\n").split("\n"))
    .map((line) => line.trim()).filter((line) => line.length >= MIN_COPIED_LINE);
  const texts = [reason, mergeInto?.explanation, ...(done || []), ...(remaining || [])].filter(isText);
  return texts.some((text) => secret.some((line) => text.includes(line)));
}

module.exports = { readResults, isWellFormed, copiesUserBlock };
