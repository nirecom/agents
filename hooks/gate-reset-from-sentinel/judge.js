"use strict";
// Stage 2 of gate-reset-from-sentinel (#2852, #3143): reads the session state and asks decideReset.
// Every failure, including a judgment module that does not load, answers ask. The one write is the
// reentry_ask of a reentry-limit ask, tied to this call's tool_use_id; without the id or the write,
// the reset is denied (fail-closed). The decision time limit is armed first, so a slow read asks.

const { ask, allow, deny } = require("../lib/permission-decision-output");
const { armDecisionTimeLimit, checkDecisionTime } = require("../lib/decision-time-limit");

const { toDisplayLine } = require("../lib/display-line");

const HOOK_NAME = "gate-reset-from-sentinel";
const ORIGIN = "gate-reset-from-sentinel";
// The ask text shows only this code; the error itself goes to stderr (it may hold a local path).
const JUDGE_ERROR_CODE = "judge-failed";

function resolveSid(input) {
  const wsid = String(process.env.WORKFLOW_SESSION_ID || "").trim();
  if (wsid && /^[A-Za-z0-9_-]+$/.test(wsid)) return wsid;
  return require("../workflow-state").resolveSessionId({ sessionIdFromInput: input.session_id }) || null;
}

function resolveRepoDir(input) {
  const raw = process.env.CLAUDE_PROJECT_DIR || input.cwd;
  if (typeof raw !== "string" || raw === "") return undefined;
  return require("../lib/branch-diff").toWindowsPath(raw);
}

// recordAsk(sid, result, toolUseId) — appends the reentry_ask the reset handler later matches.
function recordAsk(sid, result, toolUseId) {
  const { appendEvents } = require("../workflow-state/state-io/events");
  appendEvents(sid, [{
    kind: "reentry_ask", target: result.target, steps: result.limit, tool_use_id: toolUseId,
    provenance: "declared", origin: ORIGIN,
  }], { origin: ORIGIN });
}

// limitAnswer(c, sid, result, words) — ask after recording the reentry_ask, or deny when it cannot be recorded.
function limitAnswer(c, sid, result, words) {
  const text = words.askReason(c.target, c.reason, result);
  const toolUseId = typeof c.input.tool_use_id === "string" && c.input.tool_use_id !== "" ? c.input.tool_use_id : null;
  if (!toolUseId) return deny(`${text}\ndenied: no tool_use_id ties this ask to its run, so the approval could not be recorded.`);
  try {
    recordAsk(sid, result, toolUseId);
  } catch (e) {
    try { process.stderr.write(`${HOOK_NAME}: reentry_ask not recorded: ${(e && e.stack) || e}\n`); } catch { /* deny stands */ }
    return deny(`${text}\ndenied: the reentry_ask could not be recorded, so an approval would not reach the reset.`);
  }
  return ask(text);
}

// judge({ input, target, reason }) -> the PreToolUse output object (allow, ask or deny).
function judge(c) {
  armDecisionTimeLimit({ hookName: HOOK_NAME });
  const head = `RESET_FROM_${toDisplayLine(c.target)}: ${toDisplayLine(c.reason)}`;
  let words = null;
  try {
    checkDecisionTime("load");
    words = require("../workflow-state/reentry/reason-block");
    const { decideReset } = require("./decide");
    const sid = resolveSid(c.input);
    if (!sid) return ask(`${head}\nwhy: no session id; asking instead of judging the reentry limit.`);
    checkDecisionTime("read-state");
    const state = require("../workflow-state").readState(sid);
    const repoDir = resolveRepoDir(c.input);
    const result = decideReset({ state, sid, target: c.target, reason: c.reason, repoDir, checkpoint: checkDecisionTime });
    checkDecisionTime("decide");
    if (result && result.decision === "allow") return allow(words.allowReason(c.target));
    if (result && result.decision === "limit") return limitAnswer(c, sid, result, words);
    return ask(words.askReason(c.target, c.reason, result));
  } catch (e) {
    try { process.stderr.write(`${HOOK_NAME}: ${(e && e.stack) || e}\n`); } catch { /* the ask stands */ }
    if (words && typeof words.askReason === "function") {
      try { return ask(words.askReason(c.target, c.reason, { why: `error: ${JUDGE_ERROR_CODE}` })); } catch { /* plain ask below */ }
    }
    return ask(`${head}\nwhy: the reentry limit could not be judged (${JUDGE_ERROR_CODE}); asking.`);
  }
}

module.exports = { judge };
