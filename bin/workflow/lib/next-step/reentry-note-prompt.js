"use strict";
// #3267 S10a: the one line next-step adds while a step has reentered since its anchor and no reentry
// note was recorded after that anchor — the cause of the redo and the scope searched for its siblings.
// No quote characters: next-step writers wrap their hint in quotes.

const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const CLI = path.join(ROOT, "bin", "workflow", "record-reentry-note").replace(/\\/g, "/");

// reentryNoteCommand(sid, step) -> the command line that records the note (placeholders in <>).
function reentryNoteCommand(sid, step) {
  return `record it with node ${CLI} --session ${sid || "<sid>"} --step ${step} --cause <why the step re-ran> --searched <where you looked for the same kind of defect>`;
}

// noteDue(events, step) -> true when the step reentered after its anchor and no note follows the anchor.
function noteDue(events, step) {
  const { anchorOf, countSinceAnchor } = require(path.join(ROOT, "hooks", "workflow-state", "reentry"));
  if (countSinceAnchor(events, step) < 1) return false;
  const a = anchorOf(events, step);
  const from = a ? Number(a.seq) || 0 : -Infinity;
  return !events.some((e) => e && e.kind === "reentry_note" && e.step === step && (Number(e.seq) || 0) > from);
}

// reentryNotePrompt(state, step) -> one line, or null when no note is due. Fail-open: a read error is null.
function reentryNotePrompt(state, step) {
  if (!step || !state || !Array.isArray(state.events)) return null;
  try {
    if (!noteDue(state.events, step)) return null;
  } catch (_e) {
    return null;
  }
  return `${step} re-ran after a review: ${reentryNoteCommand(state.session_id, step)}.`;
}

module.exports = { reentryNotePrompt, reentryNoteCommand, noteDue };
