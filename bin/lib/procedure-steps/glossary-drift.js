"use strict";
// Glossary drift of a step's artifact (#3331): start -> checked -> decide -> checked, and reviewer for a concern a
// reviewer tagged [glossary-drift term=...]. No approval passes an open finding (#3314): it is fixed or declared.
const { step, run, line, quoted, tool, need, isObject, isText } = require("./lib/core");

const STEPS = ["clarify_intent", "outline", "detail", "review_tests", "review_security", "review_docs"];
// Where a reviewer's concern lives: a ledger this session closes it in, the planner, or the approval list.
const REVIEWERS = {
  code: { ledger: "review-security-shared" },
  tests: { ledger: "test-review" },
  outline: { planner: "outline-planner" },
  detail: { planner: "detail-planner" },
  intent: {},
  docs: {},
};

const check = (c, at) => c.go("checked", [run(tool("bin/check-glossary-drift", { "--session": c.sid, "--step": at, "--record": true }))],
  "Exit 1 means open findings: pass the exit code.");

const closeBy = {
  ledger: (c, format, i) => c.done([
    step("Fix the artifact or record the term in the intent glossary, and stage the fix; without a text change only when the deterministic check finds no drift of the term."),
    run(tool("bin/concern-ledger", "accept", { "--plans-dir": c.plansDir, "--session-id": c.sid, "--format": format, "--id": i.id, "--reason": i.reason })),
  ], "Run the last line while the ledger of the round still exists. On its exit 4, follow the cause it prints and rerun it."),
  planner: (c, agent, i) => c.done([
    step(`Name ${i.id} in the re-delegation prompt: ${agent} fixes the draft, or the term goes into the intent glossary, and it closes the concern with \`accepted(glossary-drift): <reason>\`.`),
    step("The ledger scans the draft again and refuses that answer while the term still drifts."),
  ]),
};

module.exports = { points: {
  start: {
    results: STEPS,
    run(c) {
      c.save({ step: c.result });
      return check(c, c.result);
    },
  },
  checked: {
    results: ["0", "1", "2"], resultNote: "exit code of check-glossary-drift: 0|1|2", input: "text?", inputNote: "its stdout, on exit 1",
    run(c) {
      const state = c.load();
      if (c.result === "0") return c.done([], "Check again on every later commit that stages targets of this step, and after any change to the artifact, the glossary or the check rules.");
      if (c.result === "2") return c.halt("stop", `check-glossary-drift could not check ${state.step}; read its stderr`);
      need(isText(c.input), "exit 1 needs --input: the stdout of check-glossary-drift with its findings");
      return c.go("decide", [...quoted(c.input, "FINDING"),
        step("Fix each finding in the artifact, or add the term to the intent glossary; no approval passes an unfixed finding."),
        step("Fix an `identifier context` finding by correcting the spelling, and a split identifier in prose by writing it as spelled, in backticks."),
        step("After a change to the intent glossary, take the clarify_intent record and CONFIRM_INTENT again, then the outline and detail records already taken, before the next call.")]);
    },
  },
  decide: {
    results: ["fixed"], resultNote: "fixed, once every finding is fixed or declared",
    run(c) {
      const state = c.load();
      need(STEPS.includes(state.step), "no checked step is stored; begin again at --at start");
      return check(c, state.step);
    },
  },
  reviewer: {
    results: Object.keys(REVIEWERS), resultNote: `what the reviewer read: ${Object.keys(REVIEWERS).join("|")}`,
    input: "json", inputNote: "JSON {\"id\": \"C<N>\", \"term\", \"reason\"} of the tagged concern",
    run(c) {
      const i = c.input;
      need(isObject(i) && typeof i.id === "string" && /^C\d+$/.test(i.id), "the input needs id C<N>");
      need(isText(i.term) && isText(i.reason), "the input needs term and reason");
      const { ledger, planner } = REVIEWERS[c.result];
      if (ledger) return closeBy.ledger(c, ledger, i);
      if (planner) return closeBy.planner(c, planner, i);
      return c.done([line("TERM", i.term), step(c.result === "intent"
        ? "Fix it, or put it in the approval list, one row `Term | Finding | Claude's disposition`; the user decides from there."
        : "Fix it, or list it in the review_docs completion report; the user decides from the approval list.")]);
    },
  },
} };
