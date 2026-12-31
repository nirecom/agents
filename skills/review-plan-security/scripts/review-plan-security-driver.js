#!/usr/bin/env node
"use strict";
// /review-plan-security as directives (#3331). Every call takes --session <sid>.
//   --at start | exit --result <exit code of the wrapper>
//   --at triage --input <JSON {rejects: [{id, reason}], fixed: [id], remaining: [id], upstream: [id]}>
//   --at high --input <JSON {id, reason, discrim}> | high-answer --result approved|declined | report
// After a wrapper run it relays the block of codex-review-loop-next-action (planning.js runs it).
// It writes only its own state; the review, the ledger commands and the grant it only prints.

const fs = require("node:fs");
const F = require("../../../bin/lib/skill-driver/frame");
const P = require("../../../bin/lib/skill-driver/planning");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { HIGH_REJECT_ACCEPTED_RE_DQ } = require("../../../hooks/lib/sentinel-patterns");

const { step, run, cont, line, raw, tool, linesOf, need, stop, blocked, isObject, isText } = F;
const FORMAT = "security-plan";
const REVIEW = { format: FORMAT, stage: "review-plan-security" };
const WRAPPER = "skills/review-plan-security/scripts/run-codex-review-loop.sh";
const CONCERN_ID = /^C\d+$/;
const TO_EXIT = "--result <the exit code of the wrapper>";
const TO_TRIAGE = '--input <scratchpad file with JSON {"rejects": [{"id": "C1", "reason": "<the governing decision cited>"}], "fixed": [], "remaining": [], "upstream": []}, each concern id in one list>';
const TO_HIGH = '--input <scratchpad file with JSON {"id": "C<N>", "reason": "<the same reason>", "discrim": "<discrim= of its stderr>"}>';
const NOT_TRIAGED = "the concerns are not triaged; run --at triage first";

function start(c) {
  void c.plansDir;
  const detail = P.planPath(c.sid, "DETAIL_MD");
  if (!fs.existsSync(toWindowsPath(detail))) stop(`there is no detail plan to review: ${detail}`);
  c.save({ phase: "review" });
  return c.answer("run", [line("DETAIL_MD", detail), run(P.wrapperCommand(c, WRAPPER)),
    c.then("exit", TO_EXIT, "Whatever its exit code, run")]);
}

const triageSteps = (c) => [
  step("Triage every concern of the review by RPS-3; `fixed` holds only a HIGH whose fix is already in the detail plan."),
  c.then("triage", TO_TRIAGE),
];

function exit(c) {
  P.load(c, ["review", "triage"], "no review was printed; begin again at --at start");
  const rc = Number(c.result);
  if (rc === 0) {
    const s = { phase: "done", rejects: [], remaining: [] };
    c.save(s);
    return verdict(c, s);
  }
  if (rc === 1) {
    c.save({ phase: "triage" });
    return c.answer("judge", triageSteps(c));
  }
  const block = linesOf(P.reviewAction(c, REVIEW, rc));
  if (rc === 3) {
    c.save({ phase: "review" });
    return `${block.filter((l) => !l.startsWith("RUN=")).join("\n")}\n${F.renderBody([run(P.wrapperCommand(c, WRAPPER, "--fallback-brief")),
      step("Give each later wrapper call of the fallback the same env values."),
      c.then("exit", "--result <the exit code of the fallback round>")])}`;
  }
  const triaged = rc === 2 || rc === 6;
  c.save({ phase: triaged ? "triage" : "review" });
  return `${block.join("\n")}\n${F.renderBody(triaged ? triageSteps(c) : [])}`;
}

function parse(c) {
  need(c.input !== undefined, "this point needs --input");
  let v = null;
  try {
    v = JSON.parse(c.input.replace(/^\uFEFF/, ""));
  } catch (e) {
    blocked(`the input is not JSON: ${e.message}`);
  }
  need(isObject(v), "the input must be a JSON object");
  return v;
}

const isId = (v) => typeof v === "string" && CONCERN_ID.test(v);
const isReason = (v) => isText(v) && !/[\r\n\u2028\u2029]/.test(v);
const rejectCommand = (c, { id, reason }) => tool("bin/concern-ledger", "reject",
  { "--plans-dir": c.plansDir, "--session-id": c.sid, "--format": FORMAT, "--id": id, "--reason": reason });

// verdict(c, s, first): the report; a concern that is left decides it. first: a step to take before it.
function verdict(c, s, first = null) {
  const open = s.remaining.length > 0;
  return c.answer("done", [line("VERDICT", open ? "NEEDS_REVISION" : "APPROVED"), first,
    s.rejects.map((r) => raw(`REJECTED: ${r.id}: ${r.reason}`)), s.remaining.map((id) => raw(`OPEN: ${id}`)),
    open && step("Present each OPEN concern with its per-axis severity and a proposed mitigation (RPS-4)."),
    step(open ? "Report NEEDS_REVISION with a summary of the mitigations." : "Report APPROVED with no RISK items."),
    s.rejects.length > 0 && step("List each REJECTED concern beside the decision cited against it.")]);
}

function triage(c) {
  P.load(c, ["triage"], "no concerns await a triage; run --at exit first");
  const { rejects = [], fixed = [], remaining = [], upstream = [] } = parse(c);
  need([rejects, fixed, remaining, upstream].every(Array.isArray), "rejects, fixed, remaining and upstream must be lists");
  need(rejects.every((r) => isObject(r) && isId(r.id) && isReason(r.reason)), "each reject needs an id C<N> and a one-line reason that cites the governing decision");
  need([...fixed, ...remaining, ...upstream].every(isId), "fixed, remaining and upstream hold ids of the form C<N>");
  const ids = [...rejects.map((r) => r.id), ...fixed, ...remaining, ...upstream];
  need(ids.length > 0, "the triage names no concern");
  need(new Set(ids).size === ids.length, "a concern id appears twice in the triage");

  if (upstream.length > 0) {
    c.save({ phase: "upstream" });
    const why = "a concern contradicts an upstream plan, which only the main conversation can settle";
    return c.answer("stop", [upstream.map((id) => raw(`UPSTREAM: ${id}`)),
      step("Return the `## Upstream inconsistency` section of RPS-3 for these concerns, without a verdict or a sentinel.")], { reason: why, hint: `${why}.` });
  }
  const s = { phase: "triaged", rejects: rejects.map(({ id, reason }) => ({ id, reason })), remaining, high: null };
  c.save(s);
  if (rejects.length + fixed.length === 0) return verdict(c, s);
  return c.answer("run", [
    s.rejects.map((r) => cont(rejectCommand(c, r))),
    fixed.length > 0 && cont(tool("bin/concern-ledger-confirm-fixed", { "--session": c.sid, "--format": FORMAT, "--ids": fixed.join(",") })),
    rejects.length > 0 && c.then("high", TO_HIGH, "For each reject that exited 4, one at a time, run"),
    step("On any other failure, show its stderr and stop without a report."),
    c.then("report", "", "Once every line is recorded, run"),
  ]);
}

const grant = ({ discrim, reason }) => F.sentinel("WORKFLOW_HIGH_REJECT_ACCEPTED", `fmt=${FORMAT} discrim=${discrim} ${reason}`);

function high(c) {
  const s = P.load(c, ["triaged"], NOT_TRIAGED);
  const { id, reason, discrim } = parse(c);
  need(s.rejects.some((r) => r.id === id), "id is not one of the rejected concerns");
  need(typeof discrim === "string" && /^[0-9a-f]{8}$/.test(discrim), "discrim must be the 8 hex digits of the refusal");
  need(isReason(reason) && !/[\\">]/.test(reason) && HIGH_REJECT_ACCEPTED_RE_DQ.test(grant({ discrim, reason })),
    "the reason must be one line without any of > ( ) ` ; | & $ \" \\, which the grant cannot carry");
  c.save({ ...s, high: { id, reason, discrim } });
  return c.ask("codex-review-loop.high-reject", {
    question: `Reject the HIGH concern ${id} on this ground? ${reason}`,
    options: ["Approve the reject", "Keep the concern open"],
  }, [step("Show the text of the concern and the decision cited against it."), c.then("high-answer", "--result approved|declined", "Pass the answer")]);
}

function highAnswer(c) {
  const s = P.load(c, ["triaged"], NOT_TRIAGED);
  need(s.high, "nobody was asked about a HIGH reject; run --at high first");
  const { id, reason } = s.high;
  if (c.result === "declined") {
    const next = { ...s, high: null, rejects: s.rejects.filter((r) => r.id !== id), remaining: [...s.remaining, id] };
    c.save(next);
    return verdict(c, next, next.rejects.length > 0 && c.then("high", TO_HIGH, "When another reject exited 4 and was not asked about yet, first run"));
  }
  const next = { ...s, high: null, rejects: s.rejects.map((r) => (r.id === id ? { id, reason } : r)) };
  c.save(next);
  return c.answer("run", [run(grant(s.high)), run(rejectCommand(c, { id, reason })),
    step("When a line fails, show its stderr and stop without a report."),
    c.then("report", "", "Once every other refused reject is asked about too, run")]);
}

function report(c) {
  const s = P.load(c, ["triaged", "done"], NOT_TRIAGED);
  need(!s.high, `the answer about ${s.high && s.high.id} is awaited; run --at high-answer first`);
  return verdict(c, s);
}

F.runDriver({
  name: "review-plan-security",
  file: "skills/review-plan-security/scripts/review-plan-security-driver.js",
  points: {
    start: { run: start },
    exit: { results: /^\d{1,3}$/, run: exit },
    triage: { input: "text?", run: triage },
    high: { input: "text?", run: high },
    "high-answer": { results: ["approved", "declined"], run: highAnswer },
    report: { run: report },
  },
}, process.argv.slice(2));
