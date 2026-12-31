#!/usr/bin/env node
"use strict";
// /issue-close-verified as printed directives (#3331). The window sentinels and the closes are printed, never
// run here, and only after every number another session holds has the user's answer.
//   start --input <json {reason, issues: [{number, why}]}>
//   wip --result confirm|drop      the answer for the number asked last

const F = require("../../../bin/lib/skill-driver/frame");

const { need, isText, oneLine } = F;
const CHECK = "skills/issue-close-verified/scripts/check-wip-owner.sh";
const ASK_ID = "issue-close-verified.wip-override";

function readIssues(v) {
  need(isText(v.reason), "reason is missing");
  need(Array.isArray(v.issues), "issues must be a list");
  for (const i of v.issues) {
    need(F.isObject(i) && Number.isInteger(i.number) && i.number > 0, "each issue needs a positive integer number");
  }
  const seen = new Set();
  return v.issues.filter((i) => isText(i.why) && !seen.has(i.number) && seen.add(i.number))
    .map((i) => ({ number: i.number, why: oneLine(i.why) }));
}

function next(c, s) {
  c.save(s);
  const asked = s.warned[0];
  if (asked) {
    return c.ask(ASK_ID, {
      question: `${asked.warn}. Close #${asked.number} anyway?`,
      options: ["Close it", "Leave it out"],
    }, [c.then("wip", "--result <confirm|drop>", "After the answer run")]);
  }
  c.save({ ended: true });
  if (s.issues.length === 0) F.stop("no issue is left to close; use /issue-close-stage and /issue-close-finalize");
  return c.answer("run", [
    F.run(F.sentinel("WORKFLOW_ISSUE_CLOSE_VERIFIED", s.reason)),
    s.issues.map((i) => F.cont(`gh issue close ${i.number} --comment ${F.q(i.why)}`)),
    F.cont(F.sentinel("WORKFLOW_ISSUE_CLOSE_VERIFIED_END", s.reason)),
    F.step("Report the numbers closed, and the numbers not closed with the reason for each."),
    F.step("Run /supervisor-report (category `workflow`, severity `notice` or higher); it is the only record of the window."),
  ], { hint: "When the first RUN is declined, stop: run no line after it. Once it has run, always run the END sentinel in the same turn, also after a failure or an interruption." });
}

function start(c) {
  const v = c.json("a JSON object {reason, issues: [{number, why}]}");
  const issues = readIssues(v);
  if (issues.length === 0) F.stop("no number has a reason in one line; use /issue-close-stage and /issue-close-finalize");
  const r = c.cli(CHECK, issues.map((i) => i.number));
  need(r.code === 0, F.whyOf(CHECK, r));
  const warned = F.linesOf(r.out).map((l) => /^warn: #(\d+)\b/.exec(l) && { number: Number(/#(\d+)/.exec(l)[1]), warn: oneLine(l) }).filter(Boolean);
  return next(c, { reason: oneLine(v.reason), issues, warned });
}

function wip(c) {
  const s = c.load();
  need(Array.isArray(s.warned) && s.warned.length > 0, "no question is open; begin again at start");
  const [{ number }, ...warned] = s.warned;
  const issues = c.result === "drop" ? s.issues.filter((i) => i.number !== number) : s.issues;
  return next(c, { ...s, issues, warned });
}

F.runDriver({
  name: "issue-close-verified",
  file: "skills/issue-close-verified/scripts/issue-close-verified-driver.js",
  points: {
    start: { input: "text?", run: start },
    wip: { results: ["confirm", "drop"], run: wip },
  },
}, process.argv.slice(2));
