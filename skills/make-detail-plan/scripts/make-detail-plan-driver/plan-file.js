"use strict";
// Whether the file at DETAIL_MD is a plan (#3407): the driver reads the file and never writes it.
// The form check only tells a plan from a report written in its place; its content is for the review.

const fs = require("node:fs");
const { stop } = require("../../../../bin/lib/skill-driver/frame");
const { canonicalizeHeading } = require("../../../../hooks/lib/plan-schema");

const REQUIRED = { light: "Open decisions", full: "Steps" };

// planDefect(file, form) -> null for a plan, else {kind: "missing" | "empty" | "form", text}.
function planDefect(file, form) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") stop(`the detail plan cannot be read: ${e.code || e.message}`);
    return { kind: "missing", text: "missing: the plan file does not exist" };
  }
  if (text.trim() === "") return { kind: "empty", text: "empty: the plan file holds no text" };
  const lines = text.split(/\r?\n/);
  const section = form === "light" ? REQUIRED.light : REQUIRED.full;
  const lacks = [];
  // The H1 of skills/_shared/assemble-mandatory.sh Phase 4.
  if (!lines.some((l) => /^# [^#]/.test(l))) lacks.push("an H1 line");
  if (!lines.some((l) => /^## /.test(l) && canonicalizeHeading(l) === section)) lacks.push(`the section "## ${section}"`);
  return lacks.length === 0 ? null : { kind: "form", text: `form: the plan file lacks ${lacks.join(" and ")}` };
}

module.exports = { planDefect };
