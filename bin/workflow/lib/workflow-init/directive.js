"use strict";

// workflow-init's directive on stdout: KEY=VALUE lines from the shared directive layer.
// QUESTION and OPTIONS_DISPLAY are percent-encoded there (third-party issue titles flow into both).

const { formatLines, formatAskUser } = require("../directive-output");

function emitDone(ckptPath, pathDecision) {
  process.stdout.write(formatLines([["ACTION", "done"], ["CHECKPOINT", ckptPath], ["PATH_DECISION", pathDecision]]));
}

function emitAskUser(ckptPath, askId, question, optionsDisplay) {
  process.stdout.write(formatAskUser({ checkpoint: ckptPath, askId, question, optionsDisplay }));
}

function emitBlocked(ckptPath, reason, nextHint) {
  const pairs = [["ACTION", "blocked"], ["CHECKPOINT", ckptPath], ["REASON", reason]];
  if (nextHint) pairs.push(["NEXT_HINT", nextHint]);
  process.stdout.write(formatLines(pairs));
}

module.exports = { emitDone, emitAskUser, emitBlocked };
