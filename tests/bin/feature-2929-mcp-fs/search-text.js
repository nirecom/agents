"use strict";
// Used by tests/bin/feature-2929-mcp-fs-search.js: reads the text search_text returns.
const MATCH = /^(\S.*?):(\d+): (.*)$/;

// parts(text) — the "<path>:<line>: <text>" match lines, every other line (notices), and the last line.
function parts(text) {
  const all = text.split("\n").filter((l) => l !== "");
  return { matches: all.filter((l) => MATCH.test(l)), notes: all.filter((l) => !MATCH.test(l)), last: all[all.length - 1] };
}

// hasNumber(text, n) — n appears as a whole number, not as a part of a longer one.
const hasNumber = (text, n) => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(text);

module.exports = { MATCH, parts, hasNumber };
