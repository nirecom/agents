"use strict";
// What the parts of make-outline-plan-driver.js share: the judgments and who mends the outline.
// State: phase entered -> [judge] -> planner -> review -> gate, or entered -> skipped; intent and outline are the plan paths.
// own: the main conversation wrote the outline, so it mends it. chosen: an approved review precedes the rewrite.

const F = require("../../../../bin/lib/skill-driver/frame");
const { load } = require("../../../../bin/lib/skill-driver/planning");

const { step, line } = F;
const JUDGE = "Follow skills/_shared/jev-two-stage-judge.md with point=JUDGE_POINT stage=outline.";

// detailSkip(c, shown, more) -> the judgment that precedes the completion of the outline step.
const detailSkip = (c, shown = [], more = {}) => c.answer("judge", [shown, line("JUDGE_POINT", "detail-skip"),
  step(JUDGE), c.then("completion", "--result true|false", "Pass SKIP")], more);

// writeOutline(c, s, body): the main conversation writes the outline.
function writeOutline(c, s, body) {
  c.save({ ...s, phase: "planner", own: true });
  return c.answer("write-outline", [line("OUTLINE_MD", s.outline), body, c.then("written")]);
}

module.exports = { load, detailSkip, writeOutline, JUDGE };
