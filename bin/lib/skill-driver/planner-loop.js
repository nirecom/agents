"use strict";
// The loop between a planner subagent and its review (#3331): re-prompts, research requests, copied upstream lines.
// plannerLoop(d) -> the shared points; d holds what differs between the outline and the detail driver:
//   name, agent          the skill and its planner subagent
//   planKey, plan(c,s), upstream(c,s)   the key (e.g. OUTLINE_MD) and path of the plan file; the upstream plan files that exist
//   upstreamNames        how the question names those files
//   copyPoint            the point that takes the answer about a copied line
//   malformedAsk         the ASK_ID when the research request is malformed twice
//   passed(c,s)          the answer once no copied line is left
//   sendBack(c,s,body)   optional: who mends a copied line, when it is not always the planner
// State it reads and writes: phase, model, research, malformed, pending, copied, copyAsk, accept.

const F = require("./frame");
const { load, copiedLines } = require("./planning");

const { step, line, quoted, need } = F;
const RESEARCH_ROUNDS = 2;
const NOT_LAUNCHED = "no planner reply is awaited; begin again at --at start";
const TO_DRAFT = "--input <the scratchpad file holding its reply, unchanged>";
const FRESH = { research: 0, malformed: 0, copied: [], accept: [], revisions: 0 };

// request(text) -> null for a plan, {question} for a research request, {defect} for a malformed one.
function request(text) {
  if (text.trim().split(/\s/, 1)[0] !== "NEEDS_RESEARCH") return null;
  const field = (k) => ((new RegExp(`^[ \\t]*${k}:[ \\t]*(.*)$`, "m").exec(text) || [])[1] || "").trim();
  const missing = ["skill", "question", "reason"].filter((k) => field(k) === "");
  if (missing.length > 0) return { defect: `missing or empty: ${missing.join(", ")}` };
  return field("skill") === "deep-research" ? { question: field("question") } : { defect: "skill: must be deep-research" };
}

function plannerLoop(d) {
  // target(c, s): where a planner launched again writes; the main conversation may have launched none before.
  const target = (c, s) => [line(d.planKey, d.plan(c, s)),
    step(`Put the path ${d.planKey} into the prompt of the ${d.agent} launch, as the file it writes the full plan to with the Write tool.`)];

  // reprompt(c, s, body): back to the planner, with the model of the first launch.
  function reprompt(c, s, body) {
    c.save({ ...s, phase: "planner" });
    return c.answer("reprompt", [line("MODEL", s.model), body, target(c, s),
      step(`Launch ${d.agent} again (Agent tool) with \`model:\` = MODEL and the prompt of its first launch, and add what the lines above ask for.`),
      c.then("draft", TO_DRAFT)]);
  }

  const copied = (c, s) => copiedLines(c, { plan: d.plan(c, s), upstream: d.upstream(c, s), accept: s.accept, file: `driver-${d.name}.copy-accept.txt` });

  const sendBack = d.sendBack || reprompt;
  const copyReprompt = (c, s, hits) => sendBack(c, { ...s, copied: hits, copyAsk: null }, [quoted(hits.join("\n"), "COPIED"),
    step("The new plan references the upstream section by name instead of each COPIED line (skills/_shared/no-upstream-copy.md).")]);

  const passed = (c, s) => d.passed(c, { ...s, copied: [], copyAsk: null, pending: null });

  function checkPlan(c, s) {
    const hits = copied(c, s);
    if (hits.length === 0) return passed(c, s);
    const again = hits.filter((h) => s.copied.includes(h));
    if (again.length === 0) return copyReprompt(c, s, hits);
    c.save({ ...s, copied: hits, copyAsk: again });
    return c.ask("upstream-copy.accept-unfixed", {
      question: `The plan repeats text of ${d.upstreamNames}, for the second time in a row: ${again.join(" / ")}. Keep it?`,
      options: ["Keep it and go on", "Have it rewritten"],
    }, [c.then(d.copyPoint, "--result keep|revise", "Pass the answer")]);
  }

  function takeCopyAnswer(c) {
    const s = load(c, ["planner"], NOT_LAUNCHED);
    need(Array.isArray(s.copyAsk) && s.copyAsk.length > 0, "nobody was asked about a copied line");
    if (c.result === "revise") return copyReprompt(c, s, s.copied);
    const next = { ...s, copyAsk: null, accept: [...s.accept, ...s.copyAsk] };
    const left = copied(c, next);
    return left.length === 0 ? passed(c, next) : copyReprompt(c, next, left);
  }

  function runResearch(c, s, question) {
    c.save({ ...s, phase: "planner", research: s.research + 1, pending: null });
    return c.answer("invoke", [line("MODEL", s.model), quoted(question, "RESEARCH_QUESTION"),
      step("Run /deep-research with RESEARCH_QUESTION as it stands."),
      target(c, s),
      step(`Launch ${d.agent} again with \`model:\` = MODEL; its prompt says "Research complete." and carries, each verbatim, `
        + "Findings: <the research output>, Original task: <the prompt of the first launch>, Pending reviewer concerns: <them, or (none)>."),
      step('End that prompt with: Incorporate findings under "## Research Findings (from this session)" and cite with [research: tag]. Now produce the full plan.'),
      c.then("draft", TO_DRAFT)], { skill: "deep-research" });
  }

  function askResearch(c, s, id, question, open) {
    c.save({ ...s, phase: "planner", pending: { question } });
    return c.ask(id, {
      question: `The planner cannot finish the plan. /deep-research ran ${s.research} time(s). ${open} Approve further research, provide the answer directly, or adjust scope?`,
      options: ["Approve further research", "Provide the answer", "Adjust the scope"],
    }, [step("Before asking, show in this order: the exhausted budget and its rounds, the planner's current plan, and the open question or concerns."),
      c.then("research", "--result approve|answer|scope", "Pass the answer")]);
  }

  function takeRequest(c, s, asked) {
    if (asked.defect === undefined) {
      if (s.research < RESEARCH_ROUNDS) return runResearch(c, s, asked.question);
      return askResearch(c, s, `${d.name}.research-cap`, asked.question, `Its open question: ${asked.question}`);
    }
    const next = { ...s, malformed: s.malformed + 1 };
    if (next.malformed === 1) {
      return reprompt(c, next, [line("MALFORMED_REQUEST", asked.defect),
        step("Pass on MALFORMED_REQUEST and ask for the full plan or a well-formed NEEDS_RESEARCH reply.")]);
    }
    return askResearch(c, next, d.malformedAsk, null, `Its research request is malformed again (${asked.defect}).`);
  }

  function takeResearchAnswer(c) {
    const s = load(c, ["planner"], NOT_LAUNCHED);
    need(s.pending, "nobody was asked about further research");
    if (c.result === "approve" && s.pending.question) return runResearch(c, s, s.pending.question);
    const what = {
      approve: "Say that research is approved, and ask for a well-formed NEEDS_RESEARCH reply.",
      answer: "Pass on the user's answer to the open question verbatim, and ask for the full plan.",
      scope: "Pass on the user's change of the scope verbatim, and ask for the full plan.",
    };
    return reprompt(c, { ...s, pending: null }, [step(what[c.result])]);
  }

  return { target, reprompt, checkPlan, takeCopyAnswer, takeRequest, takeResearchAnswer };
}

module.exports = { plannerLoop, request, TO_DRAFT, NOT_LAUNCHED, FRESH };
