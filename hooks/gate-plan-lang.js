#!/usr/bin/env node
"use strict";
// hooks/gate-plan-lang.js — PreToolUse gate: rejects a Write/Edit/MultiEdit/editFiles
// fragment that violates PLAN_LANG before it reaches a plan artifact (#2278).
// Lints each fragment on its own (a MultiEdit element may target another file, and
// an unclosed fence in one fragment must not hide prose in the next). A Write to an
// intent artifact carries the full text, so it also gets the intent structure check
// (#2529). Never reads the target file, never writes; every failure path approves
// (fail-open) so the PostToolUse checker check-plan-lang.js stays the backstop.

const path = require("path");
const { readStdinJson, collectEditTargets, approve, block } = require("./lib/pretool-lang-gate");
const {
  isPlanArtifactPath,
  stageOf,
  loadPlanPolicy,
  lintPlanArtifactText,
  lintPlanArtifactStructure,
  formatPlanLangViolations,
  formatStructureViolations,
} = require("./lib/plan-artifact-lang");

// #3262: the parsed input outlives main() so the fail-open catch path still hands the
// guard its ctx — a throw after a good parse approves unless an ask sentinel is present.
let parsedInput;

function main() {
  const input = readStdinJson();
  parsedInput = input;
  if (!input || typeof input !== "object") return approve(input);
  const targets = collectEditTargets(input.tool_name, input.tool_input);
  if (targets.length === 0) return approve(input);

  // Do not early-return on a non-strict policy: canonical-heading checks run
  // regardless of policy (#2338). lintPlanArtifactText only runs body-language
  // checks under a strict policy, so a non-strict policy is caught by heading
  // violations alone.
  const { policy } = loadPlanPolicy();

  const hits = [];
  const structureHits = [];
  let total = 0;
  for (const t of targets) {
    const resolved = path.resolve(t.filePath);
    if (!isPlanArtifactPath(resolved)) continue;
    const stage = stageOf(resolved);
    if (input.tool_name === "Write") {
      const structure = lintPlanArtifactStructure(t.fragment, stage);
      if (structure.length > 0) structureHits.push({ base: path.basename(resolved), violations: structure });
    }
    const violations = lintPlanArtifactText(t.fragment, policy, stage);
    if (violations.length === 0) continue;
    total += violations.length;
    hits.push({ base: path.basename(resolved), editIndex: t.editIndex, violations });
  }
  if (hits.length === 0 && structureHits.length === 0) return approve(input);

  const sections = [];
  if (hits.length > 0) {
    const body = hits.map((h) => {
      const label = h.editIndex === null ? "" : " (edits[" + h.editIndex + "])";
      const lines = formatPlanLangViolations(h.violations).map((s) => "    " + s);
      return "  " + h.base + label + ":\n" + lines.join("\n");
    });
    sections.push(
      "[gate-plan-lang] PLAN_LANG=" + policy + " — " + total + " violation(s) rejected before write:\n" +
        body.join("\n") +
        "\nRewrite the fragment(s) in " + policy + " before retrying." +
        " Line numbers are relative to the submitted fragment, not to the file on disk.",
    );
  }
  for (const h of structureHits) {
    const lines = formatStructureViolations(h.violations).map((s) => "  " + s);
    sections.push(
      "[gate-plan-lang] intent structure — " + h.base + ": " + h.violations.length + " violation(s) rejected before write:\n" +
        lines.join("\n"),
    );
  }
  return block(sections.join("\n"));
}

try {
  main();
} catch (e) {
  approve(parsedInput);
}
