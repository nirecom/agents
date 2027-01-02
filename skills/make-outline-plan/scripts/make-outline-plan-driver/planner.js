"use strict";
// From the outline-skip verdict to the review run: the model, the planner's reply, the assembly and the copy check.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { evaluated, wrapperCommand } = require("../../../../bin/lib/skill-driver/planning");
const { plannerLoop, request, TO_DRAFT, NOT_LAUNCHED } = require("../../../../bin/lib/skill-driver/planner-loop");
const { load, detailSkip, writeOutline, JUDGE } = require("./common");
const { gateOf } = require("./gate");

const { step, run, line, quoted, need, stop, isText } = F;
const WRAPPER = "skills/make-outline-plan/scripts/run-codex-review-loop.sh";
const ASSEMBLE = "skills/_shared/assemble-mandatory.sh";

function reviewRun(c, s) {
  c.save({ ...s, phase: "review", own: false });
  return c.answer("run", [
    run(wrapperCommand(c, WRAPPER)),
    step("Whatever its exit code, show one status line for the round, `Round N: APPROVED` or `Round N: NEEDS_REVISION (proceeding)`; "
      + "its diagnostics are in the outline-debug.log of the session."),
    step("When a concern holds `[upstream-inconsistency `, first follow skills/_shared/codex-review-loop/upstream-inconsistency-pause.md."),
    step("When a concern holds `[glossary-drift `, settle it per skills/_shared/glossary-drift-check.md `## Reviewer-raised drift`, stage outline."),
    c.then("exit", "--result <the exit code of the wrapper>"),
  ]);
}

const sendBack = (c, s, body) => (s.own ? writeOutline(c, s, [body, step("Write OUTLINE_MD anew yourself; do not launch the planner.")]) : loop.reprompt(c, s, body));

const loop = plannerLoop({
  name: "make-outline-plan",
  agent: "outline-planner",
  planKey: "OUTLINE_MD",
  plan: (c, s) => s.outline,
  upstream: (c, s) => [s.intent],
  upstreamNames: "the intent",
  copyPoint: "copy",
  malformedAsk: "make-outline-plan.research-cap",
  passed: (c, s) => (s.chosen ? gateOf(c, { ...s, phase: "gate", own: false }) : reviewRun(c, s)),
  sendBack,
});

function launch(c, s, signals) {
  c.save({ ...s, phase: "planner" });
  return c.answer("launch-planner", [
    line("MODEL", s.model), line("SIGNALS", signals), line("INTENT_MD", s.intent), line("OUTLINE_MD", s.outline),
    step(`Show "Model selected: **${s.model}** (signals: ${signals})".`),
    step("Launch outline-planner (Agent tool) with `model:` = MODEL; its prompt carries the task, the full text of INTENT_MD, the path OUTLINE_MD it writes to, "
      + "the text of rules/architecture-principles.md as design constraints, and the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section."),
    fs.existsSync(s.outline) ? step("OUTLINE_MD exists already: on a re-run after a return to the intent, ask for a diff on it, not for a new outline.") : [],
    c.then("draft", TO_DRAFT),
  ]);
}

function afterSkip(c, s) {
  if (c.result === "true") {
    c.save({ ...s, phase: "skipped" });
    return detailSkip(c);
  }
  const eva = evaluated(c.sid, "outline");
  if (eva) return launch(c, { ...s, model: eva.model }, eva.signals);
  c.save({ ...s, phase: "judge" });
  return c.answer("judge", [line("JUDGE_POINT", "complexity-judge"), step(`${JUDGE} Never judge the level inline.`),
    c.then("model", "--result <its model= alias>")]);
}

function model(c) {
  const s = load(c, ["judge"], "no complexity judgment is awaited; begin again at --at start");
  return launch(c, { ...s, model: c.result }, "the SIGNALS_CSV of the judgment");
}

const SINGLE = [
  step("Tell the user that only one approach is viable, with the reason of the reply."),
  step("Write to OUTLINE_MD the H1 and an itemized `## Adopted approach` that covers every `triage: MUST` member of the intent's `## Class members`."),
  step("Take Reason for adoption from that reason, and Cross-component risks from `CROSS_COMPONENT_RISKS:`."),
  step('Write `## Delivery plan` from `DELIVERY_PLAN:` (absent: "(not provided — planner pre-dates this convention)").'),
  step("Write `## Accepted Tradeoffs (outline)` from `ACCEPTED_TRADEOFFS:` (absent: the empty marker)."),
  step("Never write `## Issues` or `## Class members`; the assembly adds the issues."),
];

function assembleAndCheck(c, s) {
  const r = c.cli(ASSEMBLE, ["--source-kind", "intent", s.intent, s.outline, s.outline]);
  if (r.code === 0) return loop.checkPlan(c, { ...s, failed: false });
  if (s.failed) return stop(`second failure: ${F.whyOf(ASSEMBLE, r)}`);
  return sendBack(c, { ...s, failed: true }, [quoted(r.err || r.out || "no output", "STDERR"),
    step("The new outline must pass the assembly that printed the STDERR lines; it never holds a `## Issues` or `## Class members` section, the assembly adds the issues.")]);
}

function draft(c) {
  const s = { ...load(c, ["planner", "review"], NOT_LAUNCHED), own: false, chosen: false };
  need(isText(c.input), "the reply of the planner is empty or was not passed with --input");
  const asked = request(c.input);
  if (asked) return loop.takeRequest(c, s, asked);
  if (/^[ \t]*SINGLE_APPROACH_JUSTIFIED:/m.test(c.input)) return writeOutline(c, s, SINGLE);
  return assembleAndCheck(c, s);
}

const written = (c) => assembleAndCheck(c, load(c, ["planner"], "no outline of the main conversation is awaited; begin again at --at start"));

module.exports = { afterSkip, model, draft, written, copy: loop.takeCopyAnswer, research: loop.takeResearchAnswer, reprompt: loop.reprompt, WRAPPER };
