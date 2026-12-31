"use strict";
// The points of the review-tests driver over the concerns of a round: triage -> [high -> high-answer]* -> report.

const F = require("../../../../bin/lib/skill-driver/frame");
const P = require("../../../../bin/lib/skill-driver/planning");
const { HIGH_REJECT_ACCEPTED_RE_DQ } = require("../../../../hooks/lib/sentinel-patterns");
const { FORMAT } = require("./review");
const { result } = require("./result");

const { step, run, cont, raw, tool, need, isObject, isText } = F;
const TO_HIGH = '--input <scratchpad file with JSON {"id": "C<N>", "reason": "<the same reason>", "discrim": "<discrim= of its stderr>"}>';
const NOT_TRIAGED = "the concerns are not triaged; run --at triage first";

const isId = (v) => typeof v === "string" && /^C\d+$/.test(v);
const isReason = (v) => isText(v) && !/[\r\n\u2028\u2029]/.test(v);
const rejectCommand = (c, { id, reason }) => tool("bin/concern-ledger", "reject",
  { "--plans-dir": c.plansDir, "--session-id": c.sid, "--format": FORMAT, "--id": id, "--reason": reason });

function parseTriage(c, s) {
  const { rejects = [], fixed = [], drift = [], remaining = [], upstream = [] } = c.json("the triage JSON");
  need([rejects, fixed, drift, remaining, upstream].every(Array.isArray), "rejects, fixed, drift, remaining and upstream must be lists");
  need(rejects.every((r) => isObject(r) && isId(r.id) && isReason(r.reason)), "each reject needs an id C<N> and a one-line reason that cites its ground");
  need([...fixed, ...drift, ...remaining, ...upstream].every(isId), "fixed, drift, remaining and upstream hold ids of the form C<N>");
  const ids = [...rejects.map((r) => r.id), ...fixed, ...remaining, ...upstream];
  need(new Set(ids).size === ids.length, "a concern id appears twice in the triage");
  need(ids.length + drift.length > 0 || s.unreviewed.length > 0, "the triage names no concern");
  return { rejects: rejects.map(({ id, reason }) => ({ id, reason })), fixed, drift, remaining, upstream };
}

function triage(c) {
  const s = P.load(c, ["triage"], "no concerns await a triage; run --at exit first");
  const { rejects, fixed, drift, remaining, upstream } = parseTriage(c, s);
  const open = [...new Set([...remaining, ...drift])];
  if (upstream.length > 0) {
    c.save({ phase: "halted" });
    const why = "a concern contradicts an upstream plan, which only the main conversation can settle";
    return c.answer("stop", [upstream.map((id) => raw(`UPSTREAM: ${id}`)), open.map((id) => raw(`OPEN: ${id}`)),
      step("Run skills/_shared/codex-review-loop/upstream-inconsistency-pause.md as a fork for the UPSTREAM concerns."),
      step("Return its `## Upstream inconsistency` section, without a sentinel.")], { reason: why, hint: `${why}.` });
  }
  const next = { ...s, phase: "triaged", rejects, open, asked: null };
  c.save(next);
  if (rejects.length + fixed.length === 0) return result(c, next, { rc: s.rc });
  return c.answer("run", [
    rejects.map((r) => cont(rejectCommand(c, r))),
    fixed.length > 0 && cont(tool("bin/concern-ledger-confirm-fixed", { "--session": c.sid, "--format": FORMAT, "--ids": fixed.join(",") })),
    rejects.length > 0 && c.then("high", TO_HIGH, "For each reject that exited 4, one at a time, run"),
    step("On any other failure, show its stderr and stop without a report."),
    c.then("report", "", "Once every line is recorded, run"),
  ]);
}

const grant = ({ discrim, reason }) => F.sentinel("WORKFLOW_HIGH_REJECT_ACCEPTED", `fmt=${FORMAT} discrim=${discrim} ${reason}`);

function high(c) {
  const s = P.load(c, ["triaged"], NOT_TRIAGED);
  const { id, reason, discrim } = c.json("the JSON of one refused reject");
  need(s.rejects.some((r) => r.id === id), "id is not one of the rejected concerns");
  need(typeof discrim === "string" && /^[0-9a-f]{8}$/.test(discrim), "discrim must be the 8 hex digits of the refusal");
  need(isReason(reason) && !/[\\">]/.test(reason) && HIGH_REJECT_ACCEPTED_RE_DQ.test(grant({ discrim, reason })),
    "the reason must be one line without any of > ( ) ` ; | & $ \" \\, which the grant cannot carry");
  c.save({ ...s, asked: { id, reason, discrim } });
  return c.ask("codex-review-loop.high-reject", {
    question: `Reject the HIGH concern ${id} on this ground? ${reason}`,
    options: ["Approve the reject", "Keep the concern open"],
  }, [step("Show the text of the concern and the ground cited against it."), c.then("high-answer", "--result approved|declined", "Pass the answer")]);
}

function highAnswer(c) {
  const s = P.load(c, ["triaged"], NOT_TRIAGED);
  need(s.asked, "nobody was asked about a HIGH reject; run --at high first");
  const { id, reason } = s.asked;
  const others = "Once every other refused reject is asked about too, run";
  if (c.result === "declined") {
    const next = { ...s, asked: null, rejects: s.rejects.filter((r) => r.id !== id), open: [...new Set([...s.open, id])] };
    c.save(next);
    if (next.rejects.length === 0) return result(c, next, { rc: s.rc });
    return c.answer("run", [c.then("high", TO_HIGH, "For another reject that exited 4 and was not asked about yet, run"), c.then("report", "", others)]);
  }
  c.save({ ...s, asked: null, rejects: s.rejects.map((r) => (r.id === id ? { id, reason } : r)) });
  return c.answer("run", [
    step("The main conversation runs the RUN-IN-MAIN line; run the RUN line only after it."),
    raw(`RUN-IN-MAIN (one standalone Bash call, then the RUN line below): ${grant(s.asked)}`),
    run(rejectCommand(c, { id, reason })),
    step("When a line fails, show its stderr and stop without a report."),
    c.then("report", "", others)]);
}

function report(c) {
  const s = P.load(c, ["triaged", "done"], NOT_TRIAGED);
  need(!s.asked, `the answer about ${s.asked && s.asked.id} is awaited; run --at high-answer first`);
  return result(c, s, { rc: s.rc, last: s.phase === "done" });
}

module.exports = { triage, high, highAnswer, report };
