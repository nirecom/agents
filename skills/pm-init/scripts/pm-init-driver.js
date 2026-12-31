#!/usr/bin/env node
"use strict";
// /pm-init as printed directives (#3331). The UserPromptSubmit hook has recorded the PM state; nothing here writes it.
//   start --input <file: the [pm-session] lines of the prompt>
//   sequence --input <file: the output of set-sequence>
//   residue --input <file: the output of migrate-ids>   temporary, see bin/lib/skill-driver/pm-residue.js

const F = require("../../../bin/lib/skill-driver/frame");
const { residue } = require("../../../bin/lib/skill-driver/pm-residue");

const { step, stop, need } = F;
const CORRECTABLE = /^set-sequence refused: (?:structure|out-of-range|unresolvable)\b|^cannot read the sequence file:/m;

function table(c, before, first = []) {
  const file = `${c.plansDir}/${c.sid}-note-pm-sequence.json`;
  return c.answer("judge", [first, step(`${before} Write it to ${file} (payload shape: the header of bin/lib/pm-state/sequence.js).`),
    F.run(F.tool("bin/pm-state", "set-sequence", { "--session": c.sid, "--file": file })),
    step("Present the table to the user."),
    c.then("sequence", "--input <file>", "When set-sequence failed, write its output to a file and run")]);
}

function start(c) {
  if (!/^\[pm-session\] op=init\b/m.test(c.input)) stop("the prompt holds no [pm-session] op=init context: the PM session was not started");
  const issues = /^pm_id=.*? issues=(.*?) pm_archived=/m.exec(c.input);
  need(issues, "the [pm-session] context has no issues= list");
  const report = [
    step("Report to the user in CONV_LANG the PM name (tag=), the PM id, the assigned list (issues=) and any unread mailbox count."),
    step("When the hook warns that the PM name has the form of a PM id, tell the user to reach this PM with pm:<its id>."),
    /^refs=.* reason=unstated\b/m.test(c.input) && step(`Only when the last message of the user plainly states the reason, run once: ${
      F.tool("bin/pm-state", "set-reason", { "--text": "<reason>" })}. Never guess a reason.`),
    step(`Only when the session name the hook gave does not show on screen, ask the user to /rename to the output of ${
      F.tool("bin/session-name", { "--kind": "pm" })}; on exit 1 show its stderr.`),
  ];
  if (issues[1] === "(none)") {
    return c.answer("judge", [report, step("Consult the user on the theme to decide the issues, and have the user add them with /pm-add #N; never type it on their behalf.")]);
  }
  return table(c, "Build the issue sequence table (PMI-4).", report);
}

function sequence(c) {
  need(F.isText(c.input), "the --input file holds no output of set-sequence");
  const why = F.oneLine(c.input);
  if (/^\{"ok":\s*true\b/.test(c.input.trim())) return c.answer("done", [step("Present the table to the user.")]);
  if (/gh auth status/.test(c.input)) stop(`${why}. Write the table again after the user has fixed the forge access`);
  if (/pm-lock-busy/.test(c.input)) return table(c, "The PM lock was busy: keep the table as it is.");
  if (!CORRECTABLE.test(c.input)) stop(why);
  return table(c, `Correct the table (PMI-4) for this refusal: ${why}.`);
}

F.runDriver({
  name: "pm-init",
  file: "skills/pm-init/scripts/pm-init-driver.js",
  points: {
    start: { input: "text", run: start },
    sequence: { input: "text", run: sequence },
    residue,
  },
}, process.argv.slice(2));
