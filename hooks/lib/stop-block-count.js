"use strict";
// hooks/lib/stop-block-count.js — a Stop hook asks for one target once per turn (#3382).
// Every block names its targets with one mark each, and the marks of earlier blocks are read back from the
// transcript: a hook_blocking_error attachment or a "Stop hook feedback:" meta entry.

const TR = require("./transcript-reader");

const MARK_RE = /\[stop-block:[^\]\n]+\]/g;

const markOf = (kind, target) => `[stop-block:${kind}:${String(target).replace(/[\]\s]+/g, "_")}]`;

function feedbackOf(e) {
  if (e.type === "attachment" && e.attachment && e.attachment.type === "hook_blocking_error") return JSON.stringify(e.attachment);
  if (e.type !== "user" || e.isMeta !== true || !e.message) return "";
  const { content } = e.message;
  const text = Array.isArray(content) ? content.map((it) => (it && it.text) || "").join("\n") : String(content || "");
  return text.startsWith("Stop hook feedback:") ? text : "";
}

// marksIn(entries) -> the marks of the blocks recorded in these transcript entries.
function marksIn(entries) {
  return new Set(entries.flatMap((e) => feedbackOf(e).match(MARK_RE) || []));
}

const isReadable = (tail) => tail.complete && tail.entries.length > 0;

// notYetAsked(input, marks) -> the marks no block of this turn carries. An unreadable transcript of a continued
// turn answers none, so that a hook never repeats a block it cannot count. A transcript found by a search (#2843)
// counts only when it holds the block that continued this turn: another copy of the session may not.
function notYetAsked(input, marks) {
  if (input.stop_hook_active !== true) return marks;
  const tail = TR.readTurnTail({ input });
  if (!isReadable(tail)) return [];
  const { currentTurnEntries } = TR.splitTurns(tail.entries);
  if (tail.transcriptPath !== input.transcript_path && !currentTurnEntries.some(feedbackOf)) return [];
  const asked = marksIn(currentTurnEntries);
  return marks.filter((m) => !asked.has(m));
}

module.exports = { markOf, marksIn, isReadable, notYetAsked };
