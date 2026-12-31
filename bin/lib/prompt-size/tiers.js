"use strict";
// How often a prompt file is loaded, as a tier with the weight its characters count.
// Shared by bin/measure-prompt-size and the C-WPS measurement of QCD-KPI.

const WEIGHTS = Object.freeze({ always: 100, high: 10, low: 1 });
const HIGH_LOADS_PER_WEEK = 20;

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

// Claude Code loads a rule at every session start unless its frontmatter limits it with `paths:`.
function isAlwaysLoaded(file, text) {
  if (file === "CLAUDE.md") return true;
  if (!file.startsWith("rules/")) return false;
  const frontmatter = FRONTMATTER.exec(text);
  return frontmatter === null || !/^paths\s*:/m.test(frontmatter[1]);
}

// loads: reads, skill starts and agent starts of one week.
function tierOf({ always, loads }) {
  if (always) return "always";
  return loads >= HIGH_LOADS_PER_WEEK ? "high" : "low";
}

module.exports = { WEIGHTS, HIGH_LOADS_PER_WEEK, isAlwaysLoaded, tierOf };
