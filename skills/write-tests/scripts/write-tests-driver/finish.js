"use strict";
// After the test-writer: the user's review, the review-tests gate and the lines that stage and advance.

const F = require("../../../../bin/lib/skill-driver/frame");
const { stepGate, UNTRUSTED } = require("../../../../bin/lib/skill-driver/step-gate");
const { launch } = require("./plan");

const { step, run, cont, tool, sentinel, raw, parseKv, need, blocked, oneLine, isText } = F;
const REVIEW_GATE = "skills/review-tests/scripts/gate.js";

function written(c) {
  const s = c.load();
  need(s.phase === "written", "no test-writer was launched; begin again at --at start");
  return s;
}

function gate(c) {
  const s = written(c);
  if (c.result === "revise") return launch(c, s, [step("Add the user's change request to the prompt.")]);
  if (c.result === "approved") return complete(c);
  const g = stepGate(c, "write_tests");
  if (g.action === "proceed") return complete(c, g.shown);
  return c.answer("present", [g.shown, step("Show the content of the written test files, and end the turn to wait for the user."),
    c.then("gate", "--result approved|revise", "On the user's reply, run")], { hint: UNTRUSTED });
}

// Called as a module: only the CLI run of /review-tests may replace the session's HIGH snapshot (#3313).
function reviewGate(sid) {
  try {
    return require(`${F.ROOT}/${REVIEW_GATE}`).gate(sid);
  } catch (e) {
    return blocked(`${REVIEW_GATE} failed: ${oneLine(e.message)}`);
  }
}

// The staging comes before the advance: the evidence gate refuses a tests/ that is not staged.
function complete(c, shown = []) {
  const text = reviewGate(c.sid);
  const kv = parseKv(text);
  const reason = oneLine(kv.REASON).replace(/^'|'$/g, "");
  need(kv.ACTION, `${REVIEW_GATE} printed no ACTION`);
  need(kv.ACTION !== "blocked", `the review-tests gate halted: ${reason}`);
  need(reason !== "worktree-unresolvable", "no linked worktree resolved, so the review-tests gate ran no check");
  const high = F.linesOf(text).filter((l) => l.startsWith("HIGH="));
  if (high.length > 0) {
    return c.ask("write-tests.gate-high", { question: "The review-tests gate found settled HIGH rows. Per row: fix the test, or accept the gap?", options: ["Fix the test", "Accept the gap"] },
      [high.map(raw), step("Ask per HIGH row; stage nothing and do not advance."),
        step(`To accept one, run ${tool(REVIEW_GATE)} --session ${c.sid} --accept-gap <kind> "<row>" --reason "<why>", with kind and row as the HIGH line prints them; the accept lapses once the file changes.`),
        c.then("completion", "", "When every row is settled, run")]);
  }
  return c.answer("run", [shown, step("Run both from the linked worktree, without a cd before them."), run("git add tests/"),
    run(tool("bin/workflow/next-step", "--advance", "--step", "write_tests", "--complete", "--next")),
    step("Follow the ACTION, NEXT_SKILL and NEXT_HINT the last line returns.")]);
}

function completion(c) {
  written(c);
  return complete(c);
}

function notNeeded(c) {
  const { reason } = c.json('{"reason": why}');
  need(isText(reason) && !/[\r\n\u2028\u2029]|>>/.test(reason), 'reason must be one line of text without ">>"');
  return c.answer("run", [run(sentinel("WORKFLOW_WRITE_TESTS_NOT_NEEDED", reason)),
    cont(tool("bin/workflow/handoff-append", { "--session": c.sid, "--class": "E", "--step": "write_tests", "--key": "write-tests:not-needed",
      "--summary": `tests are not needed: ${reason}`, "--pointer": "-", "--origin": "procedure-point" })),
    step("Go on with the step the workflow names next.")]);
}

module.exports = { gate, completion, notNeeded };
