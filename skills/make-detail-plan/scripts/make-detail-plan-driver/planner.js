"use strict";
// Up to the review: form and model, then the plan file; the planner's reply only says that it is there.

const F = require("../../../../bin/lib/skill-driver/frame");
const WS = require("../../../../hooks/workflow-state");
const { detailForm } = require("../../../../hooks/lib/jev/two-stage/detail-form");
const { recorded, evaluated } = require("../../../../bin/lib/skill-driver/planning");
const { request, NOT_LAUNCHED, FRESH } = require("../../../../bin/lib/skill-driver/planner-loop");
const { planPath, upstreams, load, loop, TO_DRAFT } = require("./common");
const { planDefect } = require("./plan-file");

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
    step("Launch detail-planner (Agent tool) with `model:` = MODEL; its prompt carries the task, the path DETAIL_MD it writes to, "
      + `${ups.length ? "the text of the plan files above, " : ""}the text of rules/architecture-principles.md as design constraints, `
      + `${s.form === "light" ? "the line DETAIL_FORM=light, " : ""}and the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section.`),
    step("Never write the planner's reply to DETAIL_MD."),
    c.then("draft", TO_DRAFT, "Then, after the launch, run"),
    step("For a single-file change that needs no design decision, launch nothing and write the plan to DETAIL_MD yourself with the Write tool. "
      + "When detail-planner is launched later, the prompt of its first launch is the one the launch step above describes."),
    c.then("written", "", "Then, after writing it yourself, run"),
  ]);
}

function start(c) {
  planPath(c.sid, "DETAIL_MD");
  const judged = recorded(() => WS.readSkipJudgment(c.sid, "detail"));
  const form = detailForm(judged ? judged.conditions : null);
  if (form === "skip") return c.answer("run", [run(sentinel("WORKFLOW_DETAIL_NOT_NEEDED", "single approach and no open decision, as the recorded detail skip judgment says"))]);
  const fresh = { ...FRESH, form, failed: {}, unfit: 0 };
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

const defectOf = (c, s) => planDefect(planPath(c.sid, "DETAIL_MD"), s.form);

const rewrite = (c, s, defect) => loop.reprompt(c, s, [line("DEFECT", defect),
  step("Pass on DEFECT and ask for the full plan, written to DETAIL_MD with the Write tool; a plan that stands only in the reply is lost.")]);

// s.unfit counts the unfit files in a row; 2 means the user was asked.
function checkFile(c, s, defect) {
  if (!defect) return loop.checkPlan(c, { ...s, unfit: 0 });
  if (!s.unfit) return rewrite(c, { ...s, unfit: 1 }, defect.text);
  if (defect.kind !== "form") return stop(`no detail plan to review, for the second time in a row: ${defect.text}; once it is written, make the same call again`);
  c.save({ ...s, phase: "planner", unfit: 2 });
  return c.ask("make-detail-plan.draft-unfit", {
    question: `The detail plan file does not have the form of a plan, for the second time in a row (${defect.text}). How should it go on?`,
    options: ["Go on to the review with it as it is", "Have the planner fix it"],
  }, [line("DETAIL_MD", planPath(c.sid, "DETAIL_MD")), c.then("check-draft", "--result keep|revise", "Pass the answer")]);
}

function draft(c) {
  const s = load(c, ["planner", "review"], NOT_LAUNCHED);
  need(isText(c.input), "the reply of the planner is empty");
  const asked = request(c.input);
  return asked ? loop.takeRequest(c, s, asked) : checkFile(c, s, defectOf(c, s));
}

function written(c) {
  const s = load(c, ["planner"], "no plan of the main conversation is awaited; begin again at --at start");
  return checkFile(c, s, defectOf(c, s));
}

function checkDraft(c) {
  const s = load(c, ["planner"], NOT_LAUNCHED);
  need(s.unfit === 2, "nobody was asked about the form of the plan file");
  const next = { ...s, unfit: 0 };
  const defect = defectOf(c, s);
  if (c.result === "revise") return rewrite(c, next, defect ? defect.text : "none left in the form; the user asks for a revision");
  return checkFile(c, next, defect && defect.kind === "form" ? null : defect);
}

module.exports = { start, model, draft, written, checkDraft, checkCopy: loop.takeCopyAnswer, research: loop.takeResearchAnswer };
