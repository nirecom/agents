"use strict";
// Planner replies: copied lines (MD-b, MD-h), NEEDS_RESEARCH (MD-f) and its malformed form (MD-g).
// Cases of tests/skills/feature-3331-make-detail-plan-driver.js, which wraps each function in caseBegin/caseEnd.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const H = require("../feature-3331-drivers/harness");

module.exports = function cases(D) {
  const { at, draft, exit } = D;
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
  };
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
    test("MD-b: a clean draft is kept as the detail plan and goes to review", () => {
      const sid = D.started();
      const r = draft(sid, "# Detail", "", "Only new decisions.");
      D.assertReview(r);
      D.assertWrapperEnv(r, sid);
      assert.ok(fs.readFileSync(D.plan(sid, "detail"), "utf8").includes("Only new decisions."), "the wrapper reviews this file");
    });
    test("MD-b: a copied line goes back to the planner with the finding", () => {
      const r = draft(copyable(), "# Detail", "", COPIED);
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
        D.assertReprompt(draft(sid, "# Detail", "", COPIED));
        H.assertAsk(draft(sid, "# Detail", "", "Moved down.", "", COPIED), "upstream-copy.accept-unfixed");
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
      D.assertReprompt(draft(sid, "# Detail", "", COPIED));
      H.assertAsk(draft(sid, "# Detail", "", COPIED, "", OTHER), "upstream-copy.accept-unfixed");
      assertFound(at(sid, "check-copy", { result: "keep" }));
      assert.deepStrictEqual(D.lastAccept(), [COPIED]);
      D.assertReview(draft(sid));
      H.assertAction(exit(sid, 1), "delegate");
      assertFound(draft(sid, "# Detail", "", OTHER));
    });
    test("MD-h: another line, or the same line after a clean draft, does not ask", () => {
      const sid = copyable();
      D.assertReprompt(draft(sid, "# Detail", "", COPIED));
      D.assertReprompt(draft(sid, "# Detail", "", OTHER));
      D.assertReview(draft(sid));
      H.assertAction(exit(sid, 1), "delegate");
      D.assertReprompt(draft(sid, "# Detail", "", OTHER));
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
    for (const [label, ...reply] of [
      ["no field", "NEEDS_RESEARCH"],
      ["no question", "NEEDS_RESEARCH", "skill: deep-research", "reason: r"],
      ["an empty reason", "", "  NEEDS_RESEARCH", "skill: deep-research", "question: q", "reason: "],
      ["another skill", "NEEDS_RESEARCH", "skill: survey-code", "question: q", "reason: r"],
    ]) {
      test(`MD-g: ${label}: one re-prompt, then the user is asked`, () => {
        const sid = D.started();
        D.assertReprompt(draft(sid, ...reply));
        assertCapAsk(draft(sid, ...reply), "make-detail-plan.malformed-cap", 0, "");
        D.assertReprompt(at(sid, "research", { result: "answer" }));
      });
    }
    test("MD-g: a malformed reply uses up no research round", () => {
      const sid = D.started();
      D.assertReprompt(draft(sid, "NEEDS_RESEARCH"));
      twoRounds(sid);
      H.assertAsk(D.research(sid, OPEN), RESEARCH_CAP);
    });
  }
  return { copy, copyTwice, research, malformed };
};
