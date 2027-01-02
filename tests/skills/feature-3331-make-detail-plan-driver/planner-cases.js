"use strict";
// Planner replies: copied lines (MD-b, MD-h), NEEDS_RESEARCH (MD-f) and its malformed form (MD-g); #3407: the
// plan file is read and checked, never written (MD-k), also when the main conversation wrote it (MD-l).
// Cases of tests/skills/feature-3331-make-detail-plan-driver.js, which wraps each function in caseBegin/caseEnd.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const H = require("../feature-3331-drivers/harness");
const { LIGHT, planBody } = require("./world");

module.exports = function cases(D) {
  const { at, draft, reply, exit } = D;
  const UNFIT = "make-detail-plan.draft-unfit";
  const DONE = "Fixture: the plan is written.";
  const COPIED = "This sentence stands in the fixture outline and is copied.";
  const OTHER = "Another sentence of the fixture outline, copied too.";
  const RESEARCH_CAP = "make-detail-plan.research-cap";
  const OPEN = "is it 100% | what's `left`?";

  // copyable() -> a started session whose outline holds the two sentences.
  function copyable() {
    const sid = D.started();
    fs.appendFileSync(D.plan(sid, "outline"), `\n${COPIED}\n\n${OTHER}\n`);
    return sid;
  }
  const assertResearch = (r, question) => {
    H.assertAction(r, "invoke");
    assert.strictEqual(r.kv.NEXT_SKILL, "deep-research");
    assert.ok(r.out.includes(question), r.show);
    D.assertPlanPath(r);
  };
  // assertDefect(r): back to the planner with what is wrong with the file.
  const assertDefect = (r) => {
    D.assertReprompt(r);
    assert.ok(r.kv.DEFECT, `no DEFECT line\n${r.show}`);
  };
  // untouched(sid, call) -> the result of call(), which left every byte of the plan file as it was.
  function untouched(sid, call) {
    const before = fs.readFileSync(D.plan(sid, "detail"));
    const r = call();
    const after = fs.readFileSync(D.plan(sid, "detail"));
    assert.ok(before.equals(after), `the plan file changed to:\n${after}\n${r.show}`);
    return r;
  }
  // assertCapAsk(r, source, ran, pending): the question shows how often research ran and what is still open.
  function assertCapAsk(r, source, ran, pending) {
    H.assertAsk(r, source);
    const question = decodeURIComponent(r.kv.QUESTION);
    assert.ok(new RegExp(`\\b${ran}\\b`).test(question) && question.includes(pending), question);
    D.noCompletion(r);
  }
  function twoRounds(sid) {
    for (const q of ["first question", "second question"]) assertResearch(D.research(sid, q), q);
  }

  function copy() {
    test("MD-b: the plan of the file goes to review", () => {
      const sid = D.started();
      D.writePlan(sid, ...planBody("Only new decisions."));
      const r = untouched(sid, () => reply(sid, DONE));
      D.assertReview(r);
      D.assertWrapperEnv(r, sid);
    });
    test("MD-b: a copied line goes back to the planner with the finding", () => {
      const r = draft(copyable(), ...planBody(COPIED));
      D.assertReprompt(r);
      assert.ok(r.out.includes(COPIED), r.show);
    });
    test("MD-b: an unreadable upstream stops with the stderr of the check", () => {
      const sid = D.started();
      fs.rmSync(D.plan(sid, "outline"));
      fs.mkdirSync(D.plan(sid, "outline"));
      const r = draft(sid);
      H.assertHalt(r, "stop");
      assert.ok(r.out.includes("check-upstream-copy"), r.show);
    });
    test("MD-b: with no upstream file the check is skipped", () => {
      const sid = D.started();
      for (const leaf of ["intent", "outline"]) fs.rmSync(D.plan(sid, leaf));
      D.assertReview(draft(sid));
    });
  }

  function copyTwice() {
    for (const [result, assertNext] of [["keep", D.assertReview], ["revise", D.assertReprompt]]) {
      test(`MD-h: the same line twice in a row asks; ${result} is followed`, () => {
        const sid = copyable();
        D.assertReprompt(draft(sid, ...planBody(COPIED)));
        H.assertAsk(draft(sid, ...planBody("Moved down.", "", COPIED)), "upstream-copy.accept-unfixed");
        assertNext(at(sid, "check-copy", { result }));
        assert.deepStrictEqual(D.lastAccept(), result === "keep" ? [COPIED] : null);
      });
    }
    test("MD-h: keeping one line leaves every other copied line detected, in this draft and in the next", () => {
      const sid = copyable();
      const assertFound = (r) => {
        D.assertReprompt(r);
        assert.ok(r.out.includes(OTHER) && !r.out.includes(COPIED), r.show);
      };
      D.assertReprompt(draft(sid, ...planBody(COPIED)));
      H.assertAsk(draft(sid, ...planBody(COPIED, "", OTHER)), "upstream-copy.accept-unfixed");
      assertFound(at(sid, "check-copy", { result: "keep" }));
      assert.deepStrictEqual(D.lastAccept(), [COPIED]);
      D.assertReview(draft(sid));
      H.assertAction(exit(sid, 1), "delegate");
      assertFound(draft(sid, ...planBody(OTHER)));
    });
    test("MD-h: another line, or the same line after a clean draft, does not ask", () => {
      const sid = copyable();
      D.assertReprompt(draft(sid, ...planBody(COPIED)));
      D.assertReprompt(draft(sid, ...planBody(OTHER)));
      D.assertReview(draft(sid));
      H.assertAction(exit(sid, 1), "delegate");
      D.assertReprompt(draft(sid, ...planBody(OTHER)));
    });
  }

  function research() {
    function capped() {
      const sid = D.started();
      twoRounds(sid);
      assertCapAsk(D.research(sid, OPEN), RESEARCH_CAP, 2, OPEN);
      return sid;
    }
    test("MD-f: the third NEEDS_RESEARCH asks the user; an approval allows one more", () => {
      const sid = capped();
      assertResearch(at(sid, "research", { result: "approve" }), OPEN);
      H.assertAsk(D.research(sid, "yet another"), RESEARCH_CAP);
    });
    for (const result of ["answer", "scope"]) {
      test(`MD-f: the user's ${result} goes to the planner`, () => {
        const sid = capped();
        D.assertReprompt(at(sid, "research", { result }));
        D.assertReview(draft(sid));
      });
    }
  }

  function malformed() {
    for (const [label, ...request] of [
      ["no field", "NEEDS_RESEARCH"],
      ["no question", "NEEDS_RESEARCH", "skill: deep-research", "reason: r"],
      ["an empty reason", "", "  NEEDS_RESEARCH", "skill: deep-research", "question: q", "reason: "],
      ["another skill", "NEEDS_RESEARCH", "skill: survey-code", "question: q", "reason: r"],
    ]) {
      test(`MD-g: ${label}: one re-prompt, then the user is asked`, () => {
        const sid = D.started();
        D.assertReprompt(reply(sid, ...request));
        assertCapAsk(reply(sid, ...request),"make-detail-plan.malformed-cap", 0, "");
        D.assertReprompt(at(sid, "research", { result: "answer" }));
      });
    }
    test("MD-g: a malformed reply uses up no research round", () => {
      const sid = D.started();
      D.assertReprompt(reply(sid, "NEEDS_RESEARCH"));
      twoRounds(sid);
      H.assertAsk(D.research(sid, OPEN), RESEARCH_CAP);
    });
  }

  // Files that are no plan of their form: [label, form, lines].
  const NO_FORM = [
    ["light without an H1", LIGHT, ["## Open decisions", "", "Fixture decision."]],
    ["light without Open decisions", LIGHT, ["# Detail", "", "## Steps", "", "Fixture step."]],
    ["full without an H1", null, ["## Steps", "", "Fixture step."]],
    ["full without Steps", null, ["# Detail", "", "## Open decisions", "", "Fixture decision."]],
  ];
  const BAD = NO_FORM[3][2];

  function planFile() {
    test("MD-k: a completion report as the reply leaves the plan file as it is (#3407)", () => {
      const sid = D.started();
      fs.writeFileSync(D.plan(sid, "detail"), planBody("CRLF, and no newline at the end").join("\r\n").trimEnd());
      D.assertReview(untouched(sid, () => reply(sid, "# Done", "", "## Open decisions", "", "Written to the file.", "", "## Steps", "", "None left.")));
    });
    test("MD-k: NEEDS_RESEARCH over an existing plan runs the research and leaves the file as it is", () => {
      const sid = D.started();
      D.writePlan(sid);
      assertResearch(untouched(sid, () => D.research(sid, "fixture question")), "fixture question");
    });
    test("MD-k: after a send-back an unchanged file goes to review again", () => {
      const sid = D.reviewed();
      H.assertAction(exit(sid, 1), "delegate");
      D.assertReview(untouched(sid, () => reply(sid, DONE, "", "ROUND_RESPONSE", "1. C1: reject: fixture reason", "<!-- end-planner-response -->")));
    });
    test("MD-k: a localized heading counts as the required one", () => {
      D.assertReview(draft(D.started(), "# Detail", "", "## \u624B\u9806", "", "Fixture step."));
    });
    for (const [label, spoil] of [
      ["missing", (sid) => fs.rmSync(D.plan(sid, "detail"), { force: true })],
      ["empty", (sid) => fs.writeFileSync(D.plan(sid, "detail"), " \r\n\t\n")],
    ]) {
      test(`MD-k: plan file ${label}: it re-prompts once, then stops; once written it goes to review`, () => {
        const sid = D.started();
        spoil(sid);
        assertDefect(reply(sid, DONE));
        H.assertHalt(reply(sid, DONE), "stop");
        D.assertReview(draft(sid));
      });
    }
    test("MD-k: a plan file that cannot be read stops at once", () => {
      const sid = D.started();
      fs.mkdirSync(D.plan(sid, "detail"));
      H.assertHalt(reply(sid, DONE), "stop");
    });
    for (const [label, form, lines] of NO_FORM) {
      test(`MD-k: ${label}: one re-prompt, then the user is asked; revise re-prompts, keep goes to review`, () => {
        const sid = D.started(form);
        assertDefect(draft(sid, ...lines));
        H.assertAsk(reply(sid, DONE), UNFIT);
        D.assertReprompt(at(sid, "check-draft", { result: "revise" }));
        H.assertHalt(at(sid, "check-draft", { result: "keep" }), "blocked");
        assertDefect(reply(sid, DONE));
        H.assertAsk(reply(sid, DONE), UNFIT);
        D.assertReview(untouched(sid, () => at(sid, "check-draft", { result: "keep" })));
      });
    }
    test("MD-k: keep skips the form only; a file gone since the question does not go to review", () => {
      for (const spoil of [(p) => fs.rmSync(p), (p) => fs.writeFileSync(p, "\n")]) {
        const sid = D.started();
        assertDefect(draft(sid, ...BAD));
        H.assertAsk(reply(sid, DONE), UNFIT);
        spoil(D.plan(sid, "detail"));
        assertDefect(at(sid, "check-draft", { result: "keep" }));
      }
    });
    test("MD-k: after keep a copied upstream line still goes back to the planner", () => {
      const sid = copyable();
      assertDefect(draft(sid, ...BAD, "", COPIED));
      H.assertAsk(reply(sid, DONE), UNFIT);
      const r = at(sid, "check-draft", { result: "keep" });
      D.assertReprompt(r);
      assert.ok(r.out.includes(COPIED), r.show);
    });
    test("MD-k: a passed check starts the count anew, a research request does not", () => {
      const sid = D.started();
      assertDefect(draft(sid, ...BAD));
      D.assertReview(draft(sid));
      H.assertAction(exit(sid, 1), "delegate");
      assertDefect(draft(sid, ...BAD));
      assertResearch(D.research(sid, "fixture question"), "fixture question");
      H.assertAsk(reply(sid, DONE), UNFIT);
    });
  }

  function written() {
    test("MD-l: a plan the main conversation wrote goes to review; a second call has no turn", () => {
      const sid = D.started();
      D.writePlan(sid);
      const r = untouched(sid, () => at(sid, "written"));
      D.assertReview(r);
      D.assertWrapperEnv(r, sid);
      H.assertHalt(at(sid, "written"), "blocked");
    });
    test("MD-l: without a plan it re-prompts, naming the file", () => {
      assertDefect(at(D.started(), "written"));
    });
    test("MD-l: a copied line goes to the planner, naming the file", () => {
      const sid = copyable();
      D.writePlan(sid, ...planBody(COPIED));
      D.assertReprompt(at(sid, "written"));
    });
  }
  return { copy, copyTwice, research, malformed, planFile, written };
};
