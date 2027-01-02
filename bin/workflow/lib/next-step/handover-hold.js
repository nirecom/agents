"use strict";
// handover-hold.js — the answer of next-step while the session is to be handed over (#3334), and the second try of what an
// established handover left undone.

const path = require("path");
const { spawnSync } = require("child_process");

const HANDOVER_CLI = path.join(__dirname, "..", "..", "..", "session-handover");
const POST_TIMEOUT_MS = 60 * 1000;

const command = (verb, sid) => `node "$AGENTS_MAIN_ROOT/bin/session-handover" ${verb} --session ${sid}`;
const warn = (text) => process.stderr.write(`next-step: ${text}\n`);

function finishPost(sid) {
  const id = require("../../../../hooks/lib/session-handover/local-record").read(sid).as_downstream;
  if (!id) return;
  const t = require("../../../../hooks/lib/session-handover/ticket").read(id);
  if (!t || t.downstream.sid !== sid) return;
  if (require("../../../lib/session-handover/post").leftOf(t).length === 0) return;
  const r = spawnSync(process.execPath, [HANDOVER_CLI, "post", "--ticket", id], { encoding: "utf8", timeout: POST_TIMEOUT_MS, windowsHide: true });
  if (r.status !== 0) warn(`a part of the handover from ${t.upstream.sid} is still open and is tried again next time: ${(r.stderr || "no answer").trim()}`);
}

// No single quotes in the hint: emit() wraps it in them.
function hintOf(sid, nextStep, noneLeft) {
  const work = noneLeft ? "The workflow is finished, and a request the user still has goes on in a new session. " : `The work goes on in a new session before the step ${nextStep}. Finish what is left of the skill you are in, and begin no other step. `;
  const none = noneLeft ? ` If the user has no request left, run ${command("none", sid)} instead.` : "";
  return `${work}Bring session-progress.md up to date as rules/progress-update.md says, run ${command("ready", sid)}, and end the turn.${none}`;
}

// handoverHold(sid) -> the emit() arguments while a handover is due, or null. A failure never changes the answer.
function handoverHold(sid) {
  try { finishPost(sid); } catch { warn("the rest of the session handover could not be checked"); }
  try {
    const { NONE_LEFT, signalOf, thresholdWarning } = require("../../../../hooks/lib/session-handover/signal");
    const warning = thresholdWarning();
    if (warning) warn(warning);
    const { signal, nextStep } = signalOf(sid);
    return signal ? ["paused", "", hintOf(sid, nextStep, nextStep === NONE_LEFT), "session-handover"] : null;
  } catch {
    return null;
  }
}

module.exports = { handoverHold };
