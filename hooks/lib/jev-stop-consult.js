"use strict";
// hooks/lib/jev-stop-consult.js — the Stop guard's Jev consult where the stop would pass (#2461,
// #3172). keysForRoute picks what to ask: the continue-on-stop keys (work left undone) and the
// plain-text-question key (the turn ended on a question asked in plain text). Nothing is asked while
// a human, a delegated step or a running background task is waited on, or with JEV_AUTO_CONTINUE off.
// A confident yes blocks the stop once per turn; every other outcome, failures included, passes it.

const path = require("path");

const CONTROL_FILE = "jev-stop-block.json";
const CONTROL_VERSION = 1;
const QUESTION_KEY = "plain-text-question";
const CONTINUE_KEYS = Object.freeze(["announced-next-action", "work-remaining"]);
const JUDGED_IN = Object.freeze({ kind: "hook", name: "stop-premature-stop-guard" });
// null: next-step failed, timed out or printed no ACTION — Jev reads the transcript alone.
const CONTINUE_ACTIONS = new Set([null, "done", "blocked", "abort"]);
const QUESTION_ACTIONS = new Set([null, "invoke", "blocked", "abort"]);
const QUESTION_OUTPUT_EXEMPTIONS = new Set(["user-dialog-turn", "jev-wait-on-invoke"]);
// Claude Code's 10 s Stop hook timeout less 1 s of margin; the query keeps 200 ms to exit.
const BUDGET_MS = 9000;
const EXIT_MARGIN_MS = 200;
const MIN_QUERY_MS = 500;
const MAX_QUERY_MS = 2000;
const WAIT_ON_INVOKE = path.join(__dirname, "..", "..", "bin", "workflow", "lib", "next-step", "wait-on-invoke");

// keysForRoute({sessionExemption, inFlightStep, action, outputExemption}) -> the keys to ask.
// In flight, only write_code is the main conversation's own work; a delegated step is waited on.
function keysForRoute(o = {}) {
  const ex = o.sessionExemption === undefined ? null : o.sessionExemption;
  if (ex === "step-in-flight") return o.inFlightStep === "write_code" ? [QUESTION_KEY, ...CONTINUE_KEYS] : [];
  if (ex !== null) return [];
  const action = o.action === undefined ? null : o.action;
  const out = o.outputExemption || null;
  const keys = [];
  if (QUESTION_ACTIONS.has(action) && (out === null || QUESTION_OUTPUT_EXEMPTIONS.has(out))) keys.push(QUESTION_KEY);
  if (CONTINUE_ACTIONS.has(action) && out === null) keys.push(...CONTINUE_KEYS);
  return keys;
}

// JEV_AUTO_CONTINUE: on unless set to something other than "on" (any case); a load failure is off.
function autoContinueOn() {
  try {
    const r = require("./load-env").resolveConfigVar("JEV_AUTO_CONTINUE", "on");
    return !r.loadFailed && String(r.value).trim().toLowerCase() === "on";
  } catch (_e) {
    return false;
  }
}

function directionOf(keys) {
  const q = keys.includes(QUESTION_KEY);
  const c = keys.some((k) => CONTINUE_KEYS.includes(k));
  if (q && c) return "continue-and-question-on-stop";
  return q ? "question-on-stop" : "continue-on-stop";
}

function controlPath(sid, forWrite) {
  return require("../workflow-state/state-io/control-dir").controlPath(sid, CONTROL_FILE, { forWrite });
}

// The turn already blocked once, or null; a corrupt file counts as absent.
function blockedTurn(sid) {
  try {
    const c = require("./jev/state-paths").readVersioned(controlPath(sid, false), CONTROL_VERSION);
    return c && typeof c.turn_id === "string" ? c.turn_id : null;
  } catch (_e) {
    return null;
  }
}

// The current turn's entries from the bounded tail: from the last real prompt on.
function currentTurnEntries(transcriptPath, deadlineAt) {
  const tr = require("./transcript-reader");
  const reachedBy = (e) => tr.isRealUserPrompt(e) && e.isSidechain !== true;
  const tail = tr.readTurnTail({ input: { transcript_path: transcriptPath }, reachedBy, deadlineAt });
  const entries = Array.isArray(tail.entries) ? tail.entries : tr.parseLines(tail.lines);
  let start = -1;
  entries.forEach((e, i) => { if (reachedBy(e)) start = i; });
  return start < 0 ? entries : entries.slice(start);
}

function backgroundWaiting(transcriptPath, deadlineAt) {
  try {
    return require("./background-wait").backgroundWaitOf(currentTurnEntries(transcriptPath, deadlineAt)).state === "waiting";
  } catch (_e) {
    return false;
  }
}

// blockReason(keys): the question reason wins when its key is among the adopted ones.
function blockReason(keys) {
  const { withConvLang } = require("./conv-lang");
  if (Array.isArray(keys) && keys.includes(QUESTION_KEY)) {
    return withConvLang(
      "[jev question-on-stop] This turn ended with a question to the user in plain text. If the answer is clear " +
      "from the conversation and the matter is not high-risk, proceed without asking. Otherwise ask it now with the " +
      "AskUserQuestion tool, recommended option first, and wait for the answer before doing anything further. Never " +
      "treat as obvious, and always ask about: approvals, consent, destructive or public operations, gates, and " +
      "recovery choices. (Hook: stop-premature-stop-guard.js)");
  }
  const why = require("./jev/adapters/continuation").reasonOf(keys) || "work remains";
  return withConvLang(
    `[jev continue-on-stop] This turn stopped early: ${why}. Continue the work now; if a user ` +
    "decision is needed, ask it with the AskUserQuestion tool. (Hook: stop-premature-stop-guard.js)");
}

// consult(route, {sid, transcriptPath, overrides}) -> {decision: "block", reason} or null.
async function consult(route, ctx) {
  let keys = keysForRoute(route);
  if (keys.length === 0) return null;
  const startedAtMs = Date.now() - Math.round(process.uptime() * 1000);
  const deadlineAt = startedAtMs + BUDGET_MS;
  if (!autoContinueOn()) return null;
  if (!require("./jev/broker").isEnabled()) return null;
  const gen = require("./turn-generation").readTurnGeneration(ctx.sid);
  if (!gen || blockedTurn(ctx.sid) === gen.turnId) return null;
  if (require(WAIT_ON_INVOKE).hasAdviceInTurn(ctx.sid, gen.turnId)) keys = keys.filter((k) => !CONTINUE_KEYS.includes(k));
  const transcriptPath = typeof ctx.transcriptPath === "string" && ctx.transcriptPath ? ctx.transcriptPath : gen.transcriptPath;
  if (keys.includes(QUESTION_KEY) && backgroundWaiting(transcriptPath, deadlineAt)) keys = keys.filter((k) => k !== QUESTION_KEY);
  if (keys.length === 0) return null;
  const queryTimeoutMs = Math.min(MAX_QUERY_MS, deadlineAt - Date.now() - EXIT_MARGIN_MS);
  if (queryTimeoutMs < MIN_QUERY_MS) return null;
  const r = await require("./jev/conversation-point").judgeConversation({
    point: "continuation",
    direction: directionOf(keys),
    sessionId: ctx.sid,
    transcriptPath,
    judgedIn: JUDGED_IN,
    overrides: ctx.overrides,
    queryTimeoutMs,
  });
  if (!r || r.used !== true || !r.final || r.final.intervene !== true) return null;
  require("./jev/state-paths").writeJsonAtomic(controlPath(ctx.sid, true), { version: CONTROL_VERSION, turn_id: gen.turnId });
  return { decision: "block", reason: blockReason(r.keys) };
}

// exitAfterConsult(route, ctx): the guard's exit where the stop would pass — exit 2 with the
// block when Jev says to intervene, else exit 0.
async function exitAfterConsult(route, ctx) {
  let out = null;
  try { out = await consult(route, ctx); } catch (_e) { out = null; }
  if (out) {
    try { process.stdout.write(JSON.stringify(out) + "\n"); } catch (_e) { /* fail-open */ }
    process.exit(2);
  }
  process.exit(0);
}

module.exports = { CONTROL_FILE, keysForRoute, blockReason, consult, exitAfterConsult };
