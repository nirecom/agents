"use strict";
// hooks/confirm-checkpoint/dialog-gate.js — whether an approval echo may open the dialog: the Stop
// hook asked for it on the present version, and no echo opened the dialog for it before.

const PS = require("../lib/presentation-state");
const { sameVersion } = require("../lib/presentation-version");
const { readPromptTurn } = require("../lib/prompt-turn-id");

// presentedCause(sid, member, version) -> null when the echo was asked for on version, else the cause.
function presentedCause(sid, member, version) {
  const read = PS.readState(sid, member);
  if (read.kind === "broken") {
    PS.discardState(sid, member);
    return "unreadable-state";
  }
  const s = read.state;
  if (!s || !sameVersion(s.version, version)) return "not-presented";
  if (s.stage === PS.STAGES.DIALOG_REACHED) return "dialog-reached";
  return s.stage === PS.STAGES.SENTINEL_ASKED ? null : "not-presented";
}

// enterDialog(sid, member, version) -> null for the one echo that opens the dialog, else the cause.
function enterDialog(sid, member, version) {
  const { state } = PS.readState(sid, member);
  const turn = readPromptTurn(sid);
  const turnId = (turn && turn.turnId) || (state && state.turnId);
  const moved = PS.advance(sid, member, { version, turnId, stage: PS.STAGES.DIALOG_REACHED });
  if (moved === "advanced") return null;
  return moved === "already" ? "dialog-reached" : "unwritable-state";
}

module.exports = { presentedCause, enterDialog };
