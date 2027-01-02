"use strict";
// After a review run: the block of codex-review-loop-next-action for its exit code, then the assembly.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { reviewAction } = require("../../../../bin/lib/skill-driver/planning");
const { planPath, load, reprompt, target, TO_DRAFT } = require("./common");

const { step, run, tool, line, quoted, raw, linesOf, need, stop } = F;
const ASSEMBLE = "skills/_shared/assemble-mandatory.sh";
const COVERAGE = "bin/check-issues-class-coverage";
const NO_REVIEW = "no review of the current draft was printed; begin again at --at start or --at draft";
// The exits after which the user may accept the open concerns and go on to the assembly.
const ACCEPTABLE = [2, 6, 9];

function assemble(c, s, shown = []) {
  const detail = planPath(c.sid, "DETAIL_MD");
  const outline = planPath(c.sid, "OUTLINE_MD");
  const form = s.form === "light" ? ["--form", "light"] : [];
  const checks = [
    [ASSEMBLE, ["--source-kind", "outline", ...form, fs.existsSync(outline) ? outline : planPath(c.sid, "INTENT_MD"), detail, detail]],
    [COVERAGE, ["--mode", "detail", ...form, detail]],
  ];
  for (const [rel, args] of checks) {
    const r = c.cli(rel, args);
    if (r.code === 0) continue;
    if (s.failed[rel]) stop(`second failure: ${F.whyOf(rel, r)}`);
    return reprompt(c, { ...s, failed: { ...s.failed, [rel]: true } }, [line("FAILED_CHECK", rel), quoted(r.err || r.out || "no output", "STDERR"),
      step("Pass on the STDERR lines and ask for a plan that passes FAILED_CHECK; never ask for a `## Issues` section, the assembly adds it.")]);
  }
  c.save({ ...s, phase: "gate", scope: false, accepting: false });
  return c.answer("run", [shown,
    run(tool("bin/check-glossary-drift", "--session", c.sid, "--step", "detail", "--record")),
    run(tool("bin/workflow/next-step", "--gate")),
    step("When check-glossary-drift fails, follow skills/_shared/glossary-drift-check.md `## Deterministic check`, then run both lines again."),
    c.then("gate", "--input <a scratchpad file holding the stdout of next-step --gate, unchanged>")]);
}

const ASKS = {
  6: ["codex-review-loop.high-unresolved-accept", {
    question: "The review reached its round cap with unresolved HIGH concerns. How should the detail plan go on?",
    options: ["Fix the plan and review again", "Accept the open HIGH concerns", "Abort"],
  }, (c) => [step("Fix: relaunch detail-planner with the concerns and MODEL."), c.then("draft", TO_DRAFT, "Then, after a fix, run"),
    step(`Accept: run \`${tool("bin/accept-exit6-residual", "--session", c.sid, "--format", "detail-plan", "--reason")} "<the user's reason>"\`.`),
    c.then("assemble", "", "Then, after an acceptance, run")]],
  8: ["codex-review-loop.unchanged-rerun", {
    question: "The plan has not changed since the review last ended, so it was not reviewed again. How should it go on?",
    options: ["Fix the plan", "Abort"],
  }, (c) => [step("Fix: relaunch detail-planner with the open concerns and MODEL."), c.then("draft", TO_DRAFT, "Then, after a fix, run")]],};

const ask = (c, s, key, shown = []) => {
  const [id, dialog, steps] = ASKS[key];
  return c.ask(id, dialog, [shown, line("MODEL", s.model), target(c, s), steps(c)]);
};

// The rows of review-loop-upstream list; a DIALOG_SOURCE among them needs the user before anything else.
function upstreamAsk(c, source) {
  return c.ask(source, {
    question: "The plan and an upstream plan contradict each other, as the rows below say. What should happen?",
    options: ["A: follow the upstream", "B: return to the upstream step and revise it", "C: accept the downstream as it is", "D: revise as I say"],
  }, [linesOf(c.input).map(raw),
    step("Ask and carry out the answers per skills/_shared/codex-review-loop/upstream-inconsistency-pause.md, one question per id."),
    c.then("exit", `--result ${c.result}`, "When no return to an upstream step was chosen, run")]);
}

const EXTRA = {
  1: (c, s) => [line("MODEL", s.model), target(c, s),
    step("Launch detail-planner again with `model:` = MODEL, the prompt of its first launch and the findings; it keeps the approved intent and outline over a concern."),
    c.then("draft", TO_DRAFT)],
  3: (c) => [step(`In place of the RUN line above, run: ${tool("bin/procedure-steps", "codex-review-fallback", "--at", "start", "--session", c.sid, "--result", "detail-plan")}`),
    c.then("exit", "--result <the exit code of the fallback round>")],
};

function exit(c) {
  const s = load(c, ["review", "gate"], NO_REVIEW);
  const rows = c.input === undefined ? [] : linesOf(c.input);
  const source = rows.find((l) => l.startsWith("DIALOG_SOURCE="));
  if (source) return upstreamAsk(c, source.slice("DIALOG_SOURCE=".length).trim());
  const auto = rows.length === 0 ? [] : [rows.map(raw),
    step("The rows above are automatic A decisions, never approvals; when the plan does not follow them yet, have detail-planner revise it, then")];
  const rc = Number(c.result);
  if (rc === 0) return assemble(c, s, rows.length === 0 ? [] : [target(c, s), auto, c.then("exit", "--result 0", "run, in place of the lines below")]);

  const out = reviewAction(c, { format: "detail-plan", stage: "make-detail-plan" }, rc);
  const finalized = !/^FINALIZE_STDERR:/m.test(out);
  c.save({ ...s, phase: "review", accepting: finalized && ACCEPTABLE.includes(rc) });
  const block = linesOf(out);
  if (finalized && ASKS[rc]) return ask(c, s, rc, [block.filter((l) => /^[A-Z_]+: /.test(l)).map(raw), auto]);
  const more = Object.prototype.hasOwnProperty.call(EXTRA, rc) ? EXTRA[rc](c, s) : [];
  return `${block.join("\n")}\n${F.renderBody([rows.map(raw), more])}`;
}

function assembleAccepted(c) {
  const s = load(c, ["review"], NO_REVIEW);
  need(s.accepting, "no review ended with concerns the user may accept");
  return assemble(c, s);
}

module.exports = { exit, assembleAccepted };
