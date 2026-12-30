"use strict";
// hooks/lib/verbatim-display/match.js — did the main conversation print a registered body as it is (#3382)?
// Line endings and trailing spaces are ignored; text before and after the body is allowed.

const isMainAssistant = (e) => Boolean(e) && e.type === "assistant" && e.isSidechain !== true && Boolean(e.message);
const timeOf = (e) => (e && typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN);
const isAfter = (e, since) => timeOf(e) > Date.parse(since);

// utterancesOf(entries) -> the texts of the main conversation. Text items of one message with no tool_use
// between them are one utterance, whether or not they share a transcript entry.
function utterancesOf(entries) {
  const out = [];
  let current = null;
  let messageId = null;
  for (const e of entries.filter(isMainAssistant)) {
    if (!e.message.id || e.message.id !== messageId) current = null;
    messageId = e.message.id || null;
    for (const it of Array.isArray(e.message.content) ? e.message.content : []) {
      if (it && it.type === "tool_use") current = null;
      if (!it || it.type !== "text" || typeof it.text !== "string") continue;
      if (current === null) current = out.push("") - 1;
      out[current] += it.text;
    }
  }
  return out;
}

const normalize = (text) => text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "");

function isShownIn(body, entries, since) {
  const want = `\n${normalize(body)}\n`;
  return utterancesOf(entries.filter((e) => isAfter(e, since))).some((t) => `\n${normalize(t)}\n`.includes(want));
}

module.exports = { utterancesOf, isShownIn, isAfter, timeOf };
