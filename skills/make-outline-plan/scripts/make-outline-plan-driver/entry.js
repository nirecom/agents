"use strict";
// --at start and --at skip of make-outline-plan-driver.js: the premises, the intent file and the outline skip.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");
const WS = require("../../../../hooks/workflow-state");
const { isSession } = require("../../../../bin/workflow/lib/directive-args");
const { resolvePlanArtifactOwner } = require("../../../../hooks/workflow-state/plan-artifact-owner");
const { getWorkflowPlansDir } = require("../../../../hooks/lib/workflow-plans-dir");
const { recorded } = require("../../../../bin/lib/skill-driver/planning");
const { FRESH } = require("../../../../bin/lib/skill-driver/planner-loop");
const { load, JUDGE } = require("./common");
const { afterSkip } = require("./planner");

const { step, run, line, stop } = F;
const MARK = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';
const INTENT_SUFFIX = "-intent.md";
const fwd = (p) => String(p).replace(/\\/g, "/");

// contradictedClaims(text) -> claim texts whose item under ## Verified Claims carries verdict: contradicted.
function contradictedClaims(text) {
  const out = [];
  let inSection = false;
  let item = null;
  const flush = () => { if (item && item.contradicted) out.push(item.claim); item = null; };
  for (const l of String(text).replace(/\r/g, "").split("\n")) {
    if (/^##\s/.test(l)) { flush(); inSection = /^##\s+Verified Claims\s*$/.test(l); continue; }
    if (!inSection) continue;
    const start = /^-\s+(?:claim:\s*)?(.*)$/.exec(l);
    if (start) { flush(); item = { claim: start[1].trim(), contradicted: false }; continue; }
    if (item && /^\s+verdict:\s*contradicted\b/i.test(l)) item.contradicted = true;
  }
  flush();
  return out;
}

// premise(c) -> {claims, incomplete} over the survey artifacts that exist (nothing when research was skipped).
function premise(c) {
  const state = recorded(() => WS.readState(c.sid));
  if (state && state.steps && state.steps.research && state.steps.research.status === "skipped") return { claims: [], incomplete: false };
  const texts = ["code", "history"].map((name) => [name, `${c.plansDir}/${c.sid}-survey-${name}.md`]);
  const found = texts.filter(([, f]) => fs.existsSync(f));
  return {
    claims: found.flatMap(([name, f]) => contradictedClaims(fs.readFileSync(f, "utf8")).map((claim) => `survey-${name}: ${claim}`)),
    incomplete: found.length < texts.length,
  };
}

const intentNames = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(INTENT_SUFFIX) && isSession(n.slice(0, -INTENT_SUFFIX.length))).sort() : []);

// refusedChoice(o) -> why --at start --result <basename> is a usage error, or null.
function refusedChoice(o) {
  if (o.at !== "start" || o.result === undefined) return null;
  const dir = recorded(getWorkflowPlansDir);
  return dir !== null && !intentNames(dir).includes(o.result) ? "--result names no *-intent.md file of the plans dir" : null;
}

function owner(sid, kind) {
  try {
    return resolvePlanArtifactOwner(sid, kind);
  } catch (e) {
    return stop(`the path of the ${kind} cannot be resolved: ${e.message}`);
  }
}

// locate(c) -> {intent, outline, fallback} | {ask: names} | {none: true}. The session chain's own intent wins;
// else the only *-intent.md, whose own session names the outline path.
function locate(c) {
  let chosen = c.result;
  if (chosen === undefined) {
    const own = owner(c.sid, "intent");
    if (own.exists) return { intent: own.path, outline: owner(c.sid, "outline").path, fallback: false };
    const names = intentNames(c.plansDir);
    if (names.length !== 1) return names.length === 0 ? { none: true } : { ask: names };
    chosen = names[0];
  }
  return { intent: path.join(c.plansDir, chosen), outline: owner(chosen.slice(0, -INTENT_SUFFIX.length), "outline").path, fallback: true };
}

function start(c) {
  owner(c.sid, "outline");
  const { claims, incomplete } = premise(c);
  if (claims.length > 0) {
    return c.answer("abort", [claims.map((l) => line("CLAIM", l)),
      step("Show the CLAIM lines and tell the user: The survey has found premise contradictions. Revise intent.md to reflect the correct premises and re-run /clarify-intent."),
      step("Then abort this skill.")], { reason: "premise-contradicted" });
  }
  const found = locate(c);
  if (found.none) {
    return c.answer("abort", [run(MARK), step("Tell the user: clarify-intent must run before make-outline-plan. Run /clarify-intent first."),
      step("Then abort this skill.")], { reason: "intent-missing" });
  }
  if (found.ask) {
    return c.ask("make-outline-plan.intent-select", { question: "Which intent file should make-outline-plan use?", options: found.ask },
      [c.then("start", "--result <the chosen file name>")]);
  }
  const s = { ...FRESH, phase: "entered", intent: fwd(found.intent), outline: fwd(found.outline) };
  c.save(s);
  return c.answer("judge", [line("JUDGE_POINT", "outline-skip"), run(MARK), line("INTENT_MD", s.intent), line("OUTLINE_MD", s.outline),
    incomplete ? step("Warn once in chat: Research artifacts incomplete — proceeding without full premise verification. Do not block.") : [],
    found.fallback ? step("Tell the user that the intent file in use is INTENT_MD.") : [],
    step(JUDGE), c.then("skip", "--result true|false", "Pass SKIP")]);
}

const skip = (c) => afterSkip(c, load(c, ["entered"], "no outline-skip judgment is awaited; begin again at --at start"));

module.exports = { start, skip, refusedChoice, contradictedClaims };
