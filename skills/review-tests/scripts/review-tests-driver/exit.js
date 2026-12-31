"use strict";
// The points of the review-tests driver after a wrapper run: exit, and brief for the grouped fallback of exit 3.

const F = require("../../../../bin/lib/skill-driver/frame");
const P = require("../../../../bin/lib/skill-driver/planning");
const { FORMAT, FALLBACK } = require("./review");
const { control, result } = require("./result");

const { step, run, raw, tool, linesOf, need, isText } = F;
const REVIEW = { format: FORMAT, stage: "review-tests" };
const TO_TRIAGE = '--input <scratchpad file with JSON {"rejects": [{"id": "C1", "reason": "<the decision or unmet condition cited>"}], "fixed": [], "drift": [], "remaining": [], "upstream": []}>';

const triageSteps = (c) => [
  step("Triage every concern of the review by RT-4. Put each id in one list; only an id of `drift` may also be in another."),
  step("`fixed` holds only a HIGH whose fix is already in the staged tests; `drift` holds each concern tagged [glossary-drift."),
  c.then("triage", TO_TRIAGE),
];

function unreviewedOf(text) {
  const listed = (re) => linesOf(text).flatMap((l) => (re.exec(l) || ["", ""])[1].split(", ")).filter(Boolean);
  const unsendable = new Set(listed(/^REVIEW_LOOP_NOTE: no run can send .*?\): (.*)$/));
  return listed(/^REVIEW_LOOP_NOTE: unreviewed=\d+ \([^)]*\): (.*)$/).filter((p) => !unsendable.has(p));
}

// relayed(c, s, rc): the next-action block of a wrapper exit; exits 2 and 6 go on to the triage unless nothing was finalized.
function relayed(c, s, rc) {
  c.save({ phase: "halted" });
  const block = P.reviewAction(c, REVIEW, rc);
  const lines = linesOf(block).filter((l) => !l.startsWith("RUN="));
  if (rc === 3) {
    c.save({ ...s, phase: "brief" });
    return `${lines.join("\n")}\n${F.renderBody([run(P.wrapperCommand(c, FALLBACK, "--brief")),
      c.then("brief", "--result <its exit code> --input <scratchpad file with the FALLBACK_ lines of its stdout>", "Whatever its exit code, run")])}`;
  }
  const ended = F.parseKv(block).ACTION === "blocked" || (rc === 2 && control(c, "finalize-check").split(/\r?\n/)[0] === "round-cap");
  const triaged = (rc === 2 || rc === 6) && !ended;
  if (triaged) c.save({ ...s, phase: "triage", capped: true, rc });
  return `${lines.join("\n")}\n${F.renderBody(triaged ? triageSteps(c) : [])}`;
}

function exit(c) {
  const s = P.load(c, ["review"], "no review was printed; begin again at --at start");
  need(c.input !== undefined, "this point needs --input <the REVIEW_LOOP_ lines of the wrapper stdout>");
  const rc = Number(c.result);
  need(rc !== 0 || isText(c.input), "the wrapper ended with exit 0, but its stdout is empty");
  const next = { ...s, unreviewed: unreviewedOf(c.input), rejects: [], open: [], capped: false };
  if (rc === 0) return result(c, next);
  if (rc !== 1) return relayed(c, next, rc);
  c.save({ ...next, phase: "triage", rc });
  return c.answer("judge", [linesOf(c.input).filter((l) => l.startsWith("REVIEW_LOOP_NOTE:")).map(raw), triageSteps(c)]);
}

function brief(c) {
  const s = P.load(c, ["brief"], "no fallback brief was asked for; only exit 3 of the review leads here");
  const rc = Number(c.result);
  c.save({ phase: "halted" });
  need(rc !== 1, "the fallback brief was refused, so no round ran; show its stderr and launch no reviewer");
  need(rc !== 3, "the fallback brief cannot answer exit 3; show its stderr and launch no reviewer");
  if (rc !== 0) return relayed(c, s, rc);
  const { FALLBACK_RUN } = F.parseKv(c.input);
  need(isText(FALLBACK_RUN), "the brief names no FALLBACK_RUN, so nothing can be settled");
  return c.answer("done", [
    step("End the final report with the line below as its last line, unchanged and without a sentinel; the main conversation launches the reviewers."),
    raw(`RUN-IN-MAIN (one standalone Bash call, then follow its NEXT: line): ${tool("bin/settle-fallback-review", { "--run": FALLBACK_RUN.trim(), "--list": true })}`),
  ]);
}

module.exports = { exit, brief };
