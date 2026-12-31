"use strict";
// PML2: what to do with a broken QCD-KPI line (#3331): start -> line -> [reserved]; release when a fix is dropped.
const { step, run, line, tool, need, stop, isObject, isText } = require("./lib/core");

const WARN_DAYS = 7;
const KPI = "bin/qcd-kpi";
const FIXER_REF = /^[^\s/]+\/[^\s/#]+#[1-9]\d*$/;
const NO_FIX = "Assign no fix for this line now.";

module.exports = { points: {
  start: {
    run(c) {
      c.save({});
      return c.go("line", [
        step("Register the daily report: skills/qcd-kpi-report/SKILL.md `## Register`."),
        step("Take the broken lines in KPI priority order and handle one line per call; `owner=` names the owning PM (name: `bin/pm-state list`)."),
        step("On the `spike:` line: have the owning PM find the cause of each worse part (listed first) and act on it; for a better part, have the owning PM name the change behind it and record it in the retrospective."),
        step("Follow the user's word over any QCD-KPI duty."),
        step("To accept a line for good: have the user move it in `.env` (`QCD_<ID>_WARN_*` / `QCD_<ID>_HARD_*`, `-` in the id as `_`).")],
      "Go on only for a broken line; with none, this procedure is done.");
    },
  },
  line: {
    input: "json", inputNote: "JSON {id, level: WARN|HARD, days since it broke, reference: true for a reference line, owner, issue: owner/repo#N, max_fixers: qcd_max_fixer_sessions}",
    run(c) {
      c.load();
      const v = c.input;
      need(isObject(v) && isText(v.id) && isText(v.owner), "the line needs id and owner");
      need(v.level === "WARN" || v.level === "HARD", "level must be WARN or HARD");
      const days = Number(v.days);
      need(v.level === "HARD" || (v.days !== undefined && Number.isInteger(days) && days >= 0), "a WARN line needs days, a whole number");
      if (v.reference === true) return c.done([], "A reference line triggers none of the duties.");
      if (v.level === "WARN" && days <= WARN_DAYS) {
        return c.done([line("LINE", v.id), line("OWNER", v.owner),
          step(`Have the owning PM file, within ${WARN_DAYS} days of the break, a fix issue or an issue comment saying why to accept the line.`)]);
      }
      const max = Number(v.max_fixers);
      if (!Number.isInteger(max) || max <= 0) return c.done([], `qcd_max_fixer_sessions is 0 or unknown. ${NO_FIX}`);
      need(isText(v.issue) && FIXER_REF.test(v.issue), "the line needs issue as owner/repo#N");
      c.save({ id: v.id, owner: v.owner, issue: v.issue });
      return c.go("reserved", [run(tool(KPI, "reserve-fixer", { "--issue": v.issue }))], "Pass its exit code, whatever it is.");
    },
  },
  reserved: {
    results: /^\d{1,3}$/, resultNote: "the exit code of reserve-fixer",
    run(c) {
      const s = c.load();
      need(s.issue, "no line is open; begin again at --at start");
      if (Number(c.result) === 4) return c.done([], `No fixer session is free. ${NO_FIX}`);
      if (Number(c.result) !== 0) stop(`reserve-fixer exit ${c.result}: the reservation could not be made. ${NO_FIX}`);
      return c.done([line("LINE", s.id), line("OWNER", s.owner), line("ISSUE", s.issue),
        step("Unless the user says otherwise, order the owning PM by one `bin/peer-msg` to give the fix top priority; an offline owner sees it at its next start. Never send this order through the notification queue."),
        step(`In the same message, have that PM rerun \`${KPI} reserve-fixer --issue ${s.issue}\` just before starting, not start when it is refused, and run \`release-fixer\` when it drops the fix.`),
        step("If the next measurement still breaks the line, review the fix with its owner.")]);
    },
  },
  release: {
    input: "json", inputNote: "JSON {issue: owner/repo#N}",
    run(c) {
      need(isObject(c.input) && isText(c.input.issue) && FIXER_REF.test(c.input.issue), "the input needs issue as owner/repo#N");
      return c.done([run(tool(KPI, "release-fixer", { "--issue": c.input.issue }))]);
    },
  },
} };
