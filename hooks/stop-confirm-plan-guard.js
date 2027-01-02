#!/usr/bin/env node
// Stop hook: moves a session that waits for an approval to its dialog, one continue at a time.
// Dispatch only: which approval is awaited is hooks/lib/presentation-pending.js, how the turn ends is
// hooks/stop-confirm-plan-guard/ending.js, the time budget is hooks/stop-confirm-plan-guard/deadline.js.
// A web-merge wait has no dialog: hooks/stop-confirm-plan-guard/web-merge-result.js answers for it.
"use strict";

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { stopBudget, tailReadUntil } = require("./stop-confirm-plan-guard/deadline");

function emitBlock(reason) {
  fs.writeSync(1, JSON.stringify({ decision: "block", reason }));
  process.exit(2);
}

function appendNotice(sid, detail) {
  try {
    require("./lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "notice", detail: `stop-confirm-plan-guard: ${detail}`, reporter: "stop-confirm-plan-guard",
    });
  } catch (_) { /* the finding is advisory */ }
}

// followUpReason(sid, input, workUntil) -> the block for a CONFIRM echo with no follow-up, or null; a
// transcript that cannot be read skips this check only.
function followUpReason(sid, input, workUntil) {
  if (input.stop_hook_active === true || Date.now() >= workUntil) return null;
  try {
    const tail = require("./lib/transcript-reader").readTurnTail({ input, deadlineAt: tailReadUntil(workUntil) });
    const content = tail.lastAssistantEntry && tail.lastAssistantEntry.message && tail.lastAssistantEntry.message.content;
    if (tail.undecidable || !Array.isArray(content)) return null;
    const reason = require("./lib/presentation-turn/block-reasons").layer2Reason(sid, content, tail.entries);
    return reason ? require("./lib/conv-lang").withConvLang(reason) : null;
  } catch (_) {
    return null;
  }
}

function readTurnId(sid) {
  try {
    const turn = require("./lib/prompt-turn-id").readPromptTurn(sid);
    return turn ? turn.turnId : null;
  } catch (_) {
    return null;
  }
}

// endWebMergeWait(sid, text, deadline): no approval is awaited here, so only the reproduction result can speak.
function endWebMergeWait(sid, text, deadline) {
  const ending = require("./stop-confirm-plan-guard/web-merge-result").webMergeEnding({ sid, text, deadline });
  if (ending.kind === "continue") emitBlock(ending.reason);
  if (ending.kind === "notice") {
    fs.writeSync(1, JSON.stringify({ systemMessage: ending.text }));
    appendNotice(sid, `the reproduction result reached the user as a notice: ${ending.why}`);
  }
}

function main() {
  const { judgeUntil, workUntil } = stopBudget();
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic("stop-confirm-plan-guard", r, "confirm-plan check skipped") + "\n");
    } catch (_) {}
    process.exit(0);
  }
  const input = r.input;
  const { resolveSessionId } = require("./workflow-state");
  const sid = resolveSessionId({ sessionIdFromInput: input.session_id, transcriptPath: input.transcript_path });
  if (!sid) process.exit(0);
  // #3334: a session handing over is asked only by the handover's own Stop hook.
  try {
    if (require("./lib/session-handover/signal").isHandingOver(sid)) process.exit(0);
  } catch (_) { /* fail-open */ }

  const pending = require("./lib/presentation-pending").pendingPresentation(sid, { cwd: input.cwd, deadline: judgeUntil });
  const followUp = followUpReason(sid, input, workUntil);
  if (followUp) emitBlock(followUp);
  try { require("./lib/turn-marker").readAndDeleteTurnMarkers(sid); } catch (_) { /* swept on the next Stop */ }

  const ending = require("./stop-confirm-plan-guard/ending").endingOf({
    sid, input, text: input.last_assistant_message, cwd: input.cwd, turnId: readTurnId(sid), active: input.stop_hook_active === true, deadline: workUntil,
  }, pending);
  if (ending.kind === "continue") emitBlock(ending.reason);
  if (ending.kind === "notice") {
    fs.writeSync(1, JSON.stringify({ systemMessage: ending.text }));
    appendNotice(sid, `${pending.member || "an approval"} waits without its dialog: ${ending.why}`);
  }
  if (ending.kind === "quiet") endWebMergeWait(sid, input.last_assistant_message, workUntil);
  process.exit(0);
}

if (require.main === module) main();
