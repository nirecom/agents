"use strict";
// --at start of clarify-intent-driver.js: the skip sentinel, or the issues this session is about.

const F = require("../../../../bin/lib/skill-driver/frame");
const { refsIn, unique, planText } = require("./common");
const { openInterview } = require("./interview");

const { cont, run, tool, stop, oneLine } = F;

function start(c) {
  if (c.result === "noninteractive") stop("this skill interviews the user, and no user can answer in this session");
  if (c.result === "skip") {
    const reason = oneLine(c.input.replace(/["<>$`\\]/g, "")) || "no reason given";
    return c.answer("run", [run(`echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: ${reason}>>"`)], { hint: "The skill ends here." });
  }
  let closes = refsIn(c.input);
  if (closes.length === 0) closes = unique([...(planText(c, "issue-prefill") || "").matchAll(/^# Issue (#\d+):/gm)].map((m) => m[1]));
  const s = { phase: "companions", closes, notices: [], candidates: [], unreadable: [], picked: [], open: [], adds: [], baseline: "", rounds: 0, order: "" };
  if (closes.length === 0) return openInterview(c, s);
  c.save(s);
  return c.answer("run", [
    cont(tool("bin/pm-instructions", "--timing", "before-companions", ...closes.flatMap((ref) => ["--issue", ref.replace(/^#/, "")]))),
    c.then("companions", "", "Follow what it prints (on a failure show its stderr line), then run")]);
}

module.exports = { start };
