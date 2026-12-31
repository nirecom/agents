"use strict";
// Up to the review: form and model, then the planner's reply.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const WS = require("../../../../hooks/workflow-state");
const { detailForm } = require("../../../../hooks/lib/jev/two-stage/detail-form");
const { recorded, evaluated } = require("../../../../bin/lib/skill-driver/planning");
const { request, NOT_LAUNCHED, FRESH } = require("../../../../bin/lib/skill-driver/planner-loop");
const { planPath, upstreams, load, loop, TO_DRAFT } = require("./common");

const { step, run, line, sentinel, need, stop, isText } = F;

function launch(c, s, signals) {
  c.save({ ...s, phase: "planner" });
  const ups = upstreams(c.sid);
  return c.answer("launch-planner", [
    line("DETAIL_FORM", s.form), line("MODEL", s.model), line("SIGNALS", signals),
    ups.map(([k, p]) => line(k, p)), line("DETAIL_MD", planPath(c.sid, "DETAIL_MD")),
    step('Show the outline\'s Delivery plan as one plain-text paragraph beginning "Delivery plan (from outline stage):".'),
    step('Without one, show "Delivery plan: (not surfaced from outline — detail-planner will draft fresh as the first section of detail.md)."'),
    step(`Show "Model selected: **${s.model}** (signals: ${signals})".`),
    step("Launch detail-planner (Agent tool) with `model:` = MODEL; its prompt carries the task, "
      + `${ups.length ? "the text of the plan files above, " : ""}the text of rules/architecture-principles.md as design constraints, `
      + `${s.form === "light" ? "the line DETAIL_FORM=light, " : ""}and the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section.`),
    step("For a single-file change that needs no design decision, write the plan yourself as that reply instead."),
    c.then("draft", TO_DRAFT),
  ]);
}

function start(c) {
  planPath(c.sid, "DETAIL_MD");
  const judged = recorded(() => WS.readSkipJudgment(c.sid, "detail"));
  const form = detailForm(judged ? judged.conditions : null);
  if (form === "skip") return c.answer("run", [run(sentinel("WORKFLOW_DETAIL_NOT_NEEDED", "single approach and no open decision, as the recorded detail skip judgment says"))]);
  const fresh = { ...FRESH, form, failed: {} };
  const eva = evaluated(c.sid, "detail");
  if (eva) return launch(c, { ...fresh, model: eva.model }, eva.signals);
  c.save({ ...fresh, phase: "judge" });
  return c.answer("judge", [step("Follow skills/_shared/jev-two-stage-judge.md with point=complexity-judge stage=detail; never judge the level inline."),
    c.then("model", "--result <its model= alias>")]);
}

function model(c) {
  const s = load(c, ["judge"], "no complexity judgment is awaited; begin again at --at start");
  return launch(c, { ...s, model: c.result }, "the SIGNALS_CSV of the judgment");
}

function draft(c) {
  const s = load(c, ["planner", "review"], NOT_LAUNCHED);
  need(isText(c.input), "the reply of the planner is empty");
  const asked = request(c.input);
  if (asked) return loop.takeRequest(c, s, asked);
  const file = planPath(c.sid, "DETAIL_MD");
  try {
    fs.mkdirSync(c.plansDir, { recursive: true });
    fs.writeFileSync(file, c.input);
  } catch (e) {
    stop(`the detail plan cannot be written: ${e.message}`);
  }
  return loop.checkPlan(c, s);
}

module.exports = { start, model, draft, checkCopy: loop.takeCopyAnswer, research: loop.takeResearchAnswer };
