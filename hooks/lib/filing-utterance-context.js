"use strict";
// hooks/lib/filing-utterance-context.js — what the assistant said right before the user's prompt, read
// backward from the transcript, so that "yes, that one" can be judged later (#3329).

const { readTranscriptLines } = require("./transcript-reader");
const { classifyPrompt } = require("./prompt-origin");

const CONTEXT_MAX_CHARS = 4000;
const INTERRUPTED = "[Request interrupted by user";

function itemsOf(entry) {
  const c = entry.message && entry.message.content;
  if (typeof c === "string") return [{ type: "text", text: c }];
  return Array.isArray(c) ? c.filter((it) => it && typeof it === "object") : [];
}

const textsOf = (items) => items.filter((it) => it.type === "text" && typeof it.text === "string").map((it) => it.text);

function parse(line) {
  try {
    const e = JSON.parse(line);
    return e && typeof e === "object" ? e : null;
  } catch (_e) {
    return null;
  }
}

const injected = (e) => e.isSidechain === true || e.isMeta === true || e.isCompactSummary === true;

// readUtteranceContext(transcriptPath, prompt) -> {text, lastToolUseId}. lastToolUseId is set only when
// the assistant's last action was a tool call; the current prompt, when already logged, is skipped once.
function readUtteranceContext(transcriptPath, prompt) {
  const lines = typeof transcriptPath === "string" && transcriptPath ? readTranscriptLines(transcriptPath) : [];
  const said = [];
  let size = 0;
  let lastAction = null;
  let promptSkipped = false;
  for (let i = lines.length - 1; i >= 0 && size < CONTEXT_MAX_CHARS; i--) {
    const entry = parse(lines[i]);
    if (!entry || injected(entry)) continue;
    const items = itemsOf(entry);
    if (entry.type === "assistant") {
      const act = items.findLast((it) => it.type === "tool_use" || (it.type === "text" && String(it.text || "").trim() !== ""));
      if (!lastAction && act) lastAction = act;
      for (const t of textsOf(items).reverse()) {
        said.unshift(t);
        size += t.length + 1;
      }
    } else if (entry.type === "user") {
      const text = textsOf(items).join("\n");
      if (text.trim() === "" || text.startsWith(INTERRUPTED) || classifyPrompt(text) === "non-user") continue;
      if (promptSkipped || lastAction || text.trim() !== prompt.trim()) break;
      promptSkipped = true;
    }
  }
  const lastToolUseId = lastAction && lastAction.type === "tool_use" && typeof lastAction.id === "string" ? lastAction.id : null;
  return { text: said.join("\n").slice(-CONTEXT_MAX_CHARS), lastToolUseId };
}

module.exports = { readUtteranceContext };
