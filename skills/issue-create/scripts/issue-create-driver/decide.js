"use strict";
// --at decide of issue-create-driver.js: the model's own agreement, or the user's answer to the confirm question.
// Each approval buys one more run: a G0 approval the gate, a G3 approval the review.

const { readFinal } = require("../../../../bin/lib/filing-claim");
const F = require("../../../../bin/lib/skill-driver/frame");
const { SCRIPTS, load, end } = require("./common");
const { toReview, toGate, confirm, reviewOf } = require("./review");
const { toFiling } = require("./filing");

const { need, isText, oneLine } = F;

const recorded = (c, s, by, rationale) => c.cli(`${SCRIPTS}/record-confirm-decision.sh`, [c.plansDir, c.sid, by, s.reasons.join(","), oneLine(rationale)]).code === 0;

function decide(c) {
  if (c.result === "agree" || c.result === "disagree") {
    const s = load(c, "judge", "ask");
    if (s.phase === "ask" || c.result === "disagree") return confirm(c, s);
    need(isText(c.input), "agree needs the rationale as --input");
    return recorded(c, s, "auto", c.input) ? toFiling(c, s) : confirm(c, s);
  }
  const s = load(c, "ask");
  if (c.result === "reviewer") {
    need(reviewOf(readFinal(s.files.final)).status === "disputed", "the review does not dispute the survey, so there is no reviewer's side to take");
  }
  recorded(c, s, "asked", `the user answered ${c.result}`);
  if (c.result === "declined") return end(c, s, "the user declined; nothing is filed");
  const next = { ...s, side: c.result === "reviewer" ? "reviewer" : "final" };
  if (s.reasons.includes("G3")) return toReview(c, { ...next, g3Approved: true });
  return s.reasons.includes("G0") ? toGate(c, { ...next, g0Approved: true }) : toFiling(c, next);
}

module.exports = { decide };
