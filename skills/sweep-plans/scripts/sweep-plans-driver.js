#!/usr/bin/env node
"use strict";
// The human gate of /sweep-plans as printed directives (#3331): the driver checks the approved tokens against
// the block that pass 1 printed and writes the approval file; the deletion is printed.
//   answer --result all|nothing|tokens --input <json {output, tokens?, flags?}>
//     output: what pass 1 printed, the block at least; tokens: the words the user typed, for tokens only;
//     flags: the user's own flags

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");

const { need, stop, blocked, run, step } = F;
const SCRIPT = "bin/sweep-plans.sh";
const INCLUDE = "--include-plan-and-user-requested";
const AGE = "--sweep-age-days";
const HEADER = /^token\s+plan files\s+user-requested files\s+newest$/;
const ROW = /^(@empty|[A-Za-z0-9_-]+)\s+\d+\s+\d+\s+\S+$/;

const isTexts = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

// parseGate(output) -> {id, tokens} of the one approval block.
function parseGate(output) {
  const lines = output.split(/\r?\n/);
  const begins = lines.flatMap((l, i) => (l.startsWith("<<<APPROVAL-GATE-SP3") ? [i] : []));
  if (begins.length === 0) stop("the output holds no approval block; there is nothing to approve");
  need(begins.length === 1, "the output holds more than one approval block");
  const rest = lines.slice(begins[0] + 1);
  const end = rest.indexOf(">>>");
  need(end >= 0, "the approval block has no end; pass the whole block");
  const block = rest.slice(0, end);
  const id = block.map((l) => /^# gate-id: ([0-9a-f]{32})$/.exec(l)).find(Boolean);
  need(id, "the approval block has no valid gate-id");
  const header = block.findIndex((l) => HEADER.test(l));
  need(header >= 0, "the approval block has no token table");
  const tokens = block.slice(header + 1).map((l) => (ROW.exec(l) || blocked("a token row of the approval block cannot be read"))[1]);
  need(tokens.length > 0, "the approval block lists no token");
  return { id: id[1], tokens };
}

// ageOf(flags) -> the user's age, undefined for the default; pass 2 takes no other flag of the user.
function ageOf(flags) {
  let age;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === AGE) {
      age = flags[++i];
      need(/^\d+$/.test(age || ""), `${AGE} needs a number of days`);
    } else {
      need([INCLUDE, "--apply"].includes(flags[i]), `the flag ${flags[i]} does not go with an approval`);
    }
  }
  return age;
}

function answer(c) {
  const file = `${c.plansDir}/${c.sid}-sweep-plans-approved-sessions.txt`;
  try {
    fs.rmSync(file, { force: true });
  } catch (e) {
    blocked(`the previous approval file cannot be removed: ${e.message}`);
  }
  if (c.result === "nothing") return stop("the user approved nothing; no plan or user-requested file is deleted");
  const { output, tokens, flags = [] } = c.json("an object {output, tokens?, flags?}");
  need(typeof output === "string", "output must be the text that pass 1 printed");
  need(isTexts(flags), "flags must be a list of the user's flags");
  need(c.result === "tokens" ? isTexts(tokens) && tokens.length > 0 : tokens === undefined, "tokens go with --result tokens, and only with it");
  const age = ageOf(flags);
  const gate = parseGate(output);
  const approved = c.result === "all" ? gate.tokens : [...new Set(tokens)];
  const unknown = approved.filter((t) => !gate.tokens.includes(t));
  if (unknown.length > 0) stop(`not a token of the approval block, so nothing is deleted: ${unknown.map((t) => JSON.stringify(t)).join(", ")}`);
  try {
    fs.writeFileSync(file, `${approved.join("\n")}\n`);
  } catch (e) {
    blocked(`the approval file cannot be written: ${e.message}`);
  }
  return c.answer("run", [
    run(F.tool(SCRIPT, { [INCLUDE]: true, [AGE]: age, "--gate-session": c.sid, "--gate-id": gate.id, "--approved-sessions-file": file })),
    step("Show its stdout verbatim."),
  ]);
}

F.runDriver({
  name: "sweep-plans",
  file: "skills/sweep-plans/scripts/sweep-plans-driver.js",
  points: { answer: { results: ["all", "nothing", "tokens"], input: "text", run: answer } },
}, process.argv.slice(2));
