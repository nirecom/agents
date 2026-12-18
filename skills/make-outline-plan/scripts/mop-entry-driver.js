#!/usr/bin/env node
"use strict";
// MOP-0 premise gate and MOP-1 intent-file location for make-outline-plan (#3275). Reads the
// survey artifacts and the plans dir itself; the research_complete sentinel is a RUN= line the
// model runs (the hook observes it). Read-only: writes no file and emits no sentinel.
// Usage: mop-entry-driver.js --session <sid> [--intent <basename>]
// --intent: the *-intent.md the user chose after ACTION=ask_user (a basename in the plans dir).
const fs = require("node:fs");
const path = require("node:path");
const { formatContract, formatLines, formatRunLine, percentEncode, RUN_LINES_RULE } = require("../../../bin/workflow/lib/directive-output");
const { parseFlags, isSession } = require("../../../bin/workflow/lib/directive-args");

const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const MARK = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';
const ASK_ID = "make-outline-plan.intent-select";
const INTENT_SUFFIX = "-intent.md";
const SURVEYS = ["code", "history"];
const noQuote = (s) => String(s).replace(/'/g, "’").replace(/[\r\n]+/g, " ");
const fwd = (p) => String(p).replace(/\\/g, "/");

// contradictedClaims(text) -> claim texts whose item under ## Verified Claims carries verdict: contradicted.
function contradictedClaims(text) {
  const out = [];
  let inSection = false;
  let item = null;
  const flush = () => { if (item && item.contradicted) out.push(item.claim); item = null; };
  for (const line of String(text).replace(/\r/g, "").split("\n")) {
    if (/^##\s/.test(line)) { flush(); inSection = /^##\s+Verified Claims\s*$/.test(line); continue; }
    if (!inSection) continue;
    const start = /^-\s+(?:claim:\s*)?(.*)$/.exec(line);
    if (start) { flush(); item = { claim: start[1].trim(), contradicted: false }; continue; }
    if (item && /^\s+verdict:\s*contradicted\b/i.test(line)) item.contradicted = true;
  }
  flush();
  return out;
}

// researchSkipped(sid) -> true when the workflow state settled research as skipped.
function researchSkipped(sid) {
  try {
    const st = require(path.join(HOOKS, "workflow-state")).readState(sid);
    return Boolean(st && st.steps && st.steps.research && st.steps.research.status === "skipped");
  } catch (_e) {
    return false;
  }
}

// premise(sid, plansDir) -> {claims, incomplete} over the existing survey artifacts (nothing when research was skipped).
function premise(sid, plansDir) {
  if (researchSkipped(sid)) return { claims: [], incomplete: false };
  const claims = [];
  let incomplete = false;
  for (const name of SURVEYS) {
    const p = path.join(plansDir, `${sid}-survey-${name}.md`);
    if (!fs.existsSync(p)) { incomplete = true; continue; }
    for (const c of contradictedClaims(fs.readFileSync(p, "utf8"))) claims.push("survey-" + name + ": " + c);
  }
  return { claims, incomplete };
}

const owner = (sid, kind) => require(path.join(HOOKS, "workflow-state", "plan-artifact-owner.js")).resolvePlanArtifactOwner(sid, kind);

// locate(sid, plansDir, chosen) -> {intent, outline, fallback} | {ask: names} | {none: true} | {bad: msg}.
// The session chain's own intent wins; else the only *-intent.md, whose own session names the outline path.
function locate(sid, plansDir, chosen) {
  const names = fs.existsSync(plansDir) ? fs.readdirSync(plansDir).filter((n) => n.endsWith(INTENT_SUFFIX)).sort() : [];
  if (chosen === undefined) {
    const own = owner(sid, "intent");
    if (own.exists) return { intent: own.path, outline: owner(sid, "outline").path, fallback: false };
    if (names.length === 0) return { none: true };
    if (names.length > 1) return { ask: names };
    chosen = names[0];
  } else if (!names.includes(chosen)) {
    return { bad: "--intent " + chosen + " is not a *-intent.md file in the plans dir" };
  }
  const chosenSid = chosen.slice(0, -INTENT_SUFFIX.length);
  if (!isSession(chosenSid)) return { bad: chosen + " does not name a session id" };
  return { intent: path.join(plansDir, chosen), outline: owner(chosenSid, "outline").path, fallback: true };
}

function abortContradicted(claims) {
  const hint = "Display the CLAIM lines in chat, tell the user: The survey has found premise contradictions. Revise intent.md to reflect the correct premises and re-run /clarify-intent. Then abort the skill; do not proceed further.";
  return formatContract({ action: "abort", hint, reason: "premise-contradicted", extraLines: claims.map((c) => "CLAIM='" + noQuote(c) + "'") });
}

function askIntent(sid, names) {
  const hint = "Ask with AskUserQuestion (ASK_ID, QUESTION and OPTIONS_DISPLAY are percent-encoded) which intent file to use, then run " +
    `node "$AGENTS_MAIN_ROOT/skills/make-outline-plan/scripts/mop-entry-driver.js" --session ${sid} --intent <chosen file name>.`;
  return formatLines([["ACTION", "ask_user"], ["ASK_ID", ASK_ID],
    ["QUESTION", percentEncode("Which intent file should make-outline-plan use?")],
    ["OPTIONS_DISPLAY", percentEncode(names.join(" | "))], ["NEXT_HINT", "'" + noQuote(hint) + "'"], ["REASON", "'intent-select'"]]);
}

function proceed(found, incomplete) {
  let hint = "";
  if (incomplete) hint += "Warn once in chat: Research artifacts incomplete — proceeding without full premise verification. Do not block. ";
  hint += RUN_LINES_RULE + " Then use INTENT_MD for every <INTENT_MD> and OUTLINE_MD for every <OUTLINE_MD> below and go to MOP-1d.";
  if (found.fallback) hint += " Tell the user the intent file in use is INTENT_MD.";
  return formatContract({ action: "run", hint: noQuote(hint), reason: found.fallback ? "intent-fallback" : "intent-own",
    extraLines: [formatRunLine(MARK).trimEnd(), "INTENT_MD=" + fwd(found.intent), "OUTLINE_MD=" + fwd(found.outline)] });
}

function usage(msg) {
  process.stderr.write("mop-entry-driver.js: " + msg + "\n");
  process.exit(2);
}

function main(argv) {
  const o = parseFlags(argv, { valued: { "--session": "session", "--intent": "intent" } });
  if (!o) usage("unknown flag, missing value or repeated flag");
  if (!isSession(o.session)) usage("--session must match [A-Za-z0-9][A-Za-z0-9._-]*");
  if (o.intent !== undefined && (o.intent.includes("/") || o.intent.includes("\\"))) usage("--intent takes a file name, not a path");
  const plansDir = require(path.join(HOOKS, "lib", "workflow-plans-dir")).getWorkflowPlansDir();
  const gate = premise(o.session, plansDir);
  if (gate.claims.length > 0) return process.stdout.write(abortContradicted(gate.claims));
  if (gate.incomplete) process.stderr.write("Research artifacts incomplete — proceeding without full premise verification\n");
  const found = locate(o.session, plansDir, o.intent);
  if (found.bad) usage(found.bad);
  if (found.none) {
    // MOP-0d precedes MOP-1: research is marked complete even when no intent file exists.
    const hint = "Run the RUN= line. " + RUN_LINES_RULE + " Then tell the user: clarify-intent must run before make-outline-plan. Run /clarify-intent first. Then abort the skill.";
    return process.stdout.write(formatContract({ action: "abort", hint: noQuote(hint), reason: "intent-missing", extraLines: [formatRunLine(MARK).trimEnd()] }));
  }
  if (found.ask) return process.stdout.write(askIntent(o.session, found.ask));
  return process.stdout.write(proceed(found, gate.incomplete));
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { contradictedClaims };
