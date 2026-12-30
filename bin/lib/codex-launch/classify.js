"use strict";
// Names why a codex run failed, from its stderr: classify(stderr, prompt) -> { class, text }.
// After a codex header only the last ERROR line below the repeated prompt counts, because the prompt, the model's
// words and tool output may hold any phrase; when that line cannot be found, the class is unclassified.

const { locateEcho, linesOf } = require("./echo");

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;
const ERROR_LINE = /^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?ERROR\b/;
const UNCLASSIFIED = "unclassified";

// Ordered: the first match wins.
const CLASSES = [
  ["usage-limit", (t) => /hit your usage limit|workspace is out of credits/i.test(t)],
  ["auth-401", (t) => /\b401\b|unauthorized|authentication/i.test(t)],
  ["rate-limit", (t) => /\b429\b|rate limit|too many requests/i.test(t)],
  ["model-error", (t) => /\bmodel\b/i.test(t) && /not supported|not found|does not exist/i.test(t)],
  ["network", (t) => /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network|connect/i.test(t)],
];

// The text to judge, or null when codex's own error line cannot be told apart.
function errorText(stderr, prompt) {
  const lines = linesOf(stderr);
  if (!lines.some((l) => /^OpenAI Codex v/.test(l))) return stderr;
  const echo = locateEcho(lines, prompt);
  if (echo.problem || echo.end > lines.length) return null;
  const errors = lines.slice(echo.end).map((l) => l.replace(ANSI, "")).filter((l) => ERROR_LINE.test(l));
  return errors.length > 0 ? errors[errors.length - 1] : null;
}

function classify(stderr, prompt) {
  const text = errorText(stderr, prompt);
  if (text === null) return { class: UNCLASSIFIED, text: "" };
  const hit = CLASSES.find(([, matches]) => matches(text));
  return { class: hit ? hit[0] : UNCLASSIFIED, text };
}

module.exports = { classify };
