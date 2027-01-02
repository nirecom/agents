"use strict";
// --at unreviewed of issue-create-driver.js (#3342): no review was completed, so only the user's own approval files the issue.
// This one question also stands for the confirm gate. The dispatcher checks the approval by itself.

const { load, keyArgs, end, dialog, recorded, isSessionless } = require("./common");
const { toFiling } = require("./filing");

function toUnreviewed(c, s) {
  if (isSessionless(c)) return end(c, s, "the review was not completed, and an approval to file without one needs a session; run /issue-create again from a session");
  c.save({ ...s, phase: "unreviewed" });
  return dialog(c, "issue-create.confirm-gate", ["confirm-gate", { "--final": s.files.final, "--claim": s.survey, "--reasons": "G4" }, "--unreviewed", ...keyArgs(s)],
    c.then("unreviewed", "--result <approved|declined>"));
}

function unreviewed(c) {
  const s = load(c, "unreviewed");
  recorded(c, "asked", ["G4"], `the user answered ${c.result} to filing without a review`);
  return c.result === "declined" ? end(c, s, "the user declined to file without a review; nothing is filed") : toFiling(c, s);
}

module.exports = { toUnreviewed, unreviewed };
