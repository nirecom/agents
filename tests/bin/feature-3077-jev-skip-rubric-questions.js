#!/usr/bin/env node
// tests/bin/feature-3077-jev-skip-rubric-questions.js
// Tests: bin/workflow/lib/jev-skip-adapter/questions.js, skills/_shared/judge-plan-skip.md
// Tags: TL2, bin, jev, skip-judge, rubric, detail-skip, outline-skip, scope:issue-specific, pwsh-not-required
// #3077 / #2985: buildQuestions carries only the per-key "### <key>" section and "## Judgment rules"
// of the real rubric, so the detail-skip instruction (judge outline.md with its Accepted Tradeoffs
// (outline); at stage complexity judge intent.md instead) must live in each sd_* section to reach
// Jev, and must not leak into the so_* questions.
// TL3 gap: none; the real module reads the real rubric file in-process.
"use strict";

const { caseBegin, caseEnd } = require("../lib/harness");
const assert = require("node:assert");
const { test } = require("node:test");
const path = require("node:path");

const { buildQuestions } = require(path.join(__dirname, "..", "..", "bin", "workflow", "lib", "jev-skip-adapter", "questions.js"));

// outline.md is judged including its Accepted Tradeoffs (outline), in that order.
const INCLUDES_TRADEOFFS = /\boutline\.md[^;]{0,20}?\bincluding\b[^;]{0,40}?Accepted Tradeoffs \(outline\)/;
// At stage complexity, intent.md is judged instead.
const COMPLEXITY_INTENT_INSTEAD = /\bcomplexity\b[^;]{0,100}?\bintent\.md\s+instead\b/;
// A negation inside a matched span reverses the instruction.
const NEGATION = /\b(not|never|ignor\w*|without|exclud\w*)\b/i;

// The rubric part of a question (the judgment rules shared by every key are cut off).
function rubricPart(q) {
  return String(q.instructions).split("\nJudgment rules:")[0];
}

function assertRelation(key, body, re, what) {
  const m = body.match(re);
  assert.ok(m, `${key} instructions ${what}: ${body}`);
  assert.doesNotMatch(m[0], NEGATION, `${key} instruction "${m[0]}" must not negate: ${what}`);
}

function assertDetailInstruction(key) {
  const questions = buildQuestions({ target: "detail" });
  assert.ok(questions[key], `question ${key} exists`);
  const body = rubricPart(questions[key]);
  assertRelation(key, body, INCLUDES_TRADEOFFS, "judge outline.md including its Accepted Tradeoffs (outline)");
  assertRelation(key, body, COMPLEXITY_INTENT_INSTEAD, "judge intent.md instead at stage complexity");
}

caseBegin("sd-single-approach-carries-detail-instruction", "skills/_shared/judge-plan-skip.md");
test("sd_single_approach question carries the Accepted Tradeoffs and stage-complexity instruction", () => assertDetailInstruction("sd_single_approach"));
caseEnd();

caseBegin("sd-no-open-decision-carries-detail-instruction", "skills/_shared/judge-plan-skip.md");
test("sd_no_open_decision question carries the Accepted Tradeoffs and stage-complexity instruction", () => assertDetailInstruction("sd_no_open_decision"));
caseEnd();

caseBegin("so-keys-lack-detail-instruction", "skills/_shared/judge-plan-skip.md");
test("so_* questions carry none of the detail-only instruction", () => {
  const questions = buildQuestions({ target: "outline" });
  const keys = Object.keys(questions);
  assert.ok(keys.includes("so_c1") && keys.includes("so_c2"), `outline keys present: ${keys.join(",")}`);
  for (const key of keys) {
    assert.ok(key.startsWith("so_"), `outline question key ${key} is an so_* key`);
    const text = String(questions[key].instructions);
    assert.ok(!text.includes("Accepted Tradeoffs"), `${key} must not name Accepted Tradeoffs: ${text}`);
    assert.doesNotMatch(text, /\bcomplexity\b/, `${key} must not carry the stage-complexity switch: ${text}`);
  }
});
caseEnd();
