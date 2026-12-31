"use strict";
// After a review run: the block of codex-review-loop-next-action for its exit code, the choice of the approach, the revisions.

const F = require("../../../../bin/lib/skill-driver/frame");
const { reviewAction, wrapperCommand } = require("../../../../bin/lib/skill-driver/planning");
const { TO_DRAFT } = require("../../../../bin/lib/skill-driver/planner-loop");
const { load, writeOutline } = require("./common");
const { reprompt, WRAPPER } = require("./planner");
const { gateOf, NOT_APPROVED } = require("./gate");

const { step, run, tool, line, linesOf } = F;
const NO_REVIEW = "no review of the current outline was printed; begin again at --at start or --at draft";
const rerun = (c) => c.then("exit", "--result <the exit code of the wrapper>", "After a new run of the wrapper, run");
const accepted = (c) => c.then("exit", "--result 0", "Only once the user has accepted the open concerns and the acceptance is applied, run");

const MORE = {
  1: (c, s) => [line("MODEL", s.model),
    step("Launch outline-planner again with `model:` = MODEL, the prompt of its first launch and the findings."), c.then("draft", TO_DRAFT)],
  2: (c) => [accepted(c)],
  3: (c) => [run(wrapperCommand(c, WRAPPER, "--fallback-brief")),
    step("Pass its exit code, whatever it is, and its stdout: "
      + `${tool("bin/procedure-steps", "codex-review-fallback", "--at", "brief", "--session", c.sid, "--result")} <the exit code> --input <file: that stdout>`),
    c.then("exit", "--result <the exit code of the fallback round>")],
  6: (c) => [accepted(c)],
  8: (c, s) => [line("MODEL", s.model), step("Fix: launch outline-planner again with MODEL and the open concerns."), c.then("draft", TO_DRAFT, "Then, after a fix, run")],
  9: (c) => [accepted(c), rerun(c)],
};

function exit(c) {
  const s = load(c, ["review", "gate"], NO_REVIEW);
  const rc = Number(c.result);
  if (rc === 0) {
    c.save({ ...s, phase: "gate" });
    return c.answer("judge", [
      step("Compare the approaches of the outline by cost, risk, consistency with the existing code and delivery timeline, and take the best one."),
      c.then("choose", "--result adopted", "When it is the Adopted approach, run"),
      c.then("choose", "--result changed", "When it is another one, run")]);
  }
  const out = reviewAction(c, { format: "outline-plan", stage: "make-outline-plan" }, rc);
  c.save({ ...s, phase: "review" });
  const block = linesOf(out).filter((l) => rc !== 3 || !l.startsWith("RUN="));
  const more = /^FINALIZE_STDERR:/m.test(out) ? [] : (MORE[rc] || ((ctx) => [rerun(ctx)]))(c, s);
  return `${block.join("\n")}\n${F.renderBody(more)}`;
}

function choose(c) {
  const s = load(c, ["gate"], NOT_APPROVED);
  if (c.result === "adopted") return gateOf(c, s);
  return writeOutline(c, { ...s, chosen: true }, [
    step("Rewrite OUTLINE_MD yourself, never through the planner: itemize the chosen approach as the new Adopted approach and move the former one to Considered alternatives."),
    step("Rewrite `## Accepted Tradeoffs (outline)` for it.")]);
}

function gate(c) {
  const s = load(c, ["gate"], NOT_APPROVED);
  if (c.result === undefined) return gateOf(c, s);
  const revisions = s.revisions + 1;
  return reprompt(c, { ...s, revisions, chosen: false }, [line("REVISION", revisions),
    step("Ask the user what to change, unless they or the audit said it, and pass it on verbatim as a revision of the existing outline.")]);
}

module.exports = { exit, choose, gate };
