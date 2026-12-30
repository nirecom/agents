"use strict";
// Finds the prompt that codex repeats at the top of its stderr, so that no caller reads it as codex's own output.

const linesOf = (text) => text.split(/\r?\n/);

// locateEcho — the line range of the prompt codex repeats at the top of its stderr, or { problem }.
function locateEcho(lines, prompt) {
  const header = lines.findIndex((l) => /^OpenAI Codex v/.test(l));
  if (header === -1) return { problem: "the codex stderr has no header" };
  const open = lines.indexOf("--------", header + 1);
  const close = open === -1 ? -1 : lines.indexOf("--------", open + 1);
  const user = close === -1 ? -1 : lines.indexOf("user", close + 1);
  if (user === -1) return { problem: "the codex stderr has no user section" };
  const promptLines = linesOf(prompt);
  if (promptLines[promptLines.length - 1] === "") promptLines.pop();
  return { start: user + 1, end: user + 1 + promptLines.length };
}

module.exports = { locateEcho, linesOf };
