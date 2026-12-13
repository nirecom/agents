"use strict";
// Stage 2 of gate-reset-from-sentinel (#2852, #3143): reads the session state and asks decideReset.
// Every failure, including a judgment module that does not load, answers ask. The writes are the
// reentry_ask of a reentry-limit ask (without the id or the write, the reset is denied) and the
// upstream_b_ask_skip of a B-record skip (without it, the structural ask stands), both tied to this
// call's tool_use_id. The decision time limit is armed first, so a slow read asks.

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

const toolUseIdOf = (c) => (typeof c.input.tool_use_id === "string" && c.input.tool_use_id !== "" ? c.input.tool_use_id : null);

// The upstream_b_ask_skip of a decision whose CONFIRM_* ask a B record skipped (#3170), or none.
function bSkipEvents(result, toolUseId) {
  if (!Number.isInteger(result.bSeq)) return [];
  return [{
    kind: "upstream_b_ask_skip", target: result.target, upstream_b_seq: result.bSeq, tool_use_id: toolUseId,
    provenance: "declared", origin: ORIGIN,
  }];
}

// recordAsk(sid, result, toolUseId) — appends the reentry_ask the reset handler later matches.
function recordAsk(sid, result, toolUseId) {
  const { appendEvents } = require("../workflow-state/state-io/events");
  appendEvents(sid, bSkipEvents(result, toolUseId).concat([{
    kind: "reentry_ask", target: result.target, steps: result.limit, tool_use_id: toolUseId,
    provenance: "declared", origin: ORIGIN,
  }]), { origin: ORIGIN });
}

// allowAnswer(c, sid, result, words) — allow; a B-record skip is recorded first, or the structural ask stands.
function allowAnswer(c, sid, result, words) {
  // #3262: allow is guarded by this call's input — an ask-protected sentinel in the same call yields none.
  if (!Number.isInteger(result.bSeq)) return allow({ input: c.input }, words.allowReason(c.target));
  const structural = () => ask(words.askReason(c.target, c.reason, { why: "confirm-flag-not-off", rows: result.rows }));
  const toolUseId = toolUseIdOf(c);
  if (!toolUseId) return structural();
  try {
    require("../workflow-state/state-io/events").appendEvents(sid, bSkipEvents(result, toolUseId), { origin: ORIGIN });
  } catch (e) {
    try { process.stderr.write(`${HOOK_NAME}: upstream_b_ask_skip not recorded: ${(e && e.stack) || e}\n`); } catch { /* ask stands */ }
    return structural();
  }
  return allow({ input: c.input }, words.allowReason(c.target));
}

// limitAnswer(c, sid, result, words) — ask after recording the reentry_ask, or deny when it cannot be recorded.
function limitAnswer(c, sid, result, words) {
  const text = words.askReason(c.target, c.reason, result);
  const toolUseId = toolUseIdOf(c);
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
    if (result && result.decision === "allow") return allowAnswer(c, sid, result, words);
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
