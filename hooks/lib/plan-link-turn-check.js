// parseLines(text): the link lines a reply shows outside code fences — the plan lines of
// hooks/lib/plan-link.js entryLine and the PR line of hooks/lib/pr-link.js. Whether a line names
// the current version is hooks/lib/presentation-version.js's question.
"use strict";

const path = require("path");
const { PLAN_ARTIFACT_NAMES } = require("../workflow-state/plan-step-table");
const { ROWS } = require("./presentation-members");

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;

const ARTIFACT_ALT = PLAN_ARTIFACT_NAMES.join("|");
const URL_LINE_RE = new RegExp(`^(${ARTIFACT_ALT}): (https?://[^\\s\`]+)(?: \\(\`([^\`]+)\`\\))?`);
const PATH_LINE_RE = new RegExp(`^(${ARTIFACT_ALT}): \`([^\`]+)\` \\(no URL: ([a-z-]+)\\)`);
const PR_LINE_RE = /^pr: (https?:\/\/\S+) \(#(\d+) ([0-9a-f]{7})\)/;
const BLOB_RE = /\/blob\/([0-9a-f]{40})\/([^/?#]+)$/;

const memberOfLabel = (label) => ROWS.find((r) => r.label === label).member;

// stripFencedCode(text) -> text without CommonMark fenced code blocks; an unclosed fence runs to the end.
function stripFencedCode(text) {
  const out = [];
  let fence = null;
  for (const line of String(text).split("\n")) {
    if (fence) {
      const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = line.match(FENCE_OPEN_RE);
    if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
      fence = open[1];
      out.push("");
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function parseLine(line) {
  let m = line.match(PR_LINE_RE);
  if (m) return { member: memberOfLabel("pr"), url: m[1], number: Number(m[2]), sha7: m[3] };
  m = line.match(URL_LINE_RE);
  if (m) {
    const blob = m[2].match(BLOB_RE);
    return { member: memberOfLabel(m[1]), url: m[2], commit: blob ? blob[1] : null, rel: blob ? blob[2] : null, path: m[3] || null };
  }
  m = line.match(PATH_LINE_RE);
  if (m) return { member: memberOfLabel(m[1]), url: null, commit: null, rel: path.basename(m[2].replace(/\\/g, "/")), path: m[2], reason: m[3] };
  return null;
}

function parseLines(text) {
  if (typeof text !== "string") return [];
  return stripFencedCode(text).split("\n").map((l) => parseLine(l.trim())).filter(Boolean);
}

module.exports = { parseLines, stripFencedCode };
