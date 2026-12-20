"use strict";
// The prose-read check (#1452): a test that reads a prompt or docs .md as text (PROSE_TEXT_READ) or
// counts its lines (PROSE_LINE_COUNT). Against a HEAD copy only the reads beyond HEAD's count of
// the same (tail, code) are HIGH, the later ones first. Bash and JS are judged; others are not.

const S = require("./source");
const T = require("./prose-read/targets");
const BASH = require("./prose-read/bash");
const JS = require("./prose-read/js");

const READERS = { bash: BASH, js: JS };

// findingsOf(file, rel) -> [{ line, tail, code, op }], or null when the language is not judged.
function findingsOf(file, rel) {
  const text = S.textOf(file);
  const lang = T.languageOf(rel, text);
  return lang ? READERS[lang].findings(text, rel) : null;
}

const keyOf = (f) => `${f.tail}\t${f.code}`;

function lineOf(rel, f) {
  const what = f.code === T.LINE_COUNT ? `counts the lines of ${f.tail}` : `reads ${f.tail} as text`;
  return `HIGH: ${rel} line ${f.line}: ${what} (${f.op}) code=${f.code}`;
}

// report(rel, findings) -> { rel, lines, high, infra, findings } with one HIGH line per finding.
function report(rel, findings) {
  const sorted = [...findings].sort((a, b) => a.line - b.line);
  return { rel, lines: sorted.map((f) => ({ text: lineOf(rel, f), err: false })), high: sorted.length > 0, infra: false, findings: sorted };
}

// judge(file, rel, { head }) — the report of file's findings beyond head's (every finding without head).
function judge(file, rel, { head = null } = {}) {
  const post = findingsOf(file, rel) || [];
  const left = new Map();
  for (const f of head ? findingsOf(head, rel) || [] : []) left.set(keyOf(f), (left.get(keyOf(f)) || 0) + 1);
  const seen = new Map();
  const high = post.filter((f) => {
    const k = keyOf(f);
    seen.set(k, (seen.get(k) || 0) + 1);
    return seen.get(k) > (left.get(k) || 0);
  });
  return report(rel, high);
}

// proseReadGuidance(what) — the block sentence ("Commit" / "Edit").
const proseReadGuidance = (what) => `${what} blocked: a test reads a prompt or docs .md as text — see rules/test.md "Static Content of Prompts and Docs"; the only exit is WORKFLOW_OFF (/enforce-workflow-off), with the user's approval.`;

module.exports = { findingsOf, keyOf, report, judge, proseReadGuidance, inRange: T.inRange, languageOf: T.languageOf };
