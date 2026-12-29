"use strict";
// bin/lib/review-groups/merge-tests.js — the test reviews of several groups as one (#3337 Step 14).

const { CliError } = require("./cli");
const { norm, higherSeverity, alsoRaisedBy } = require("./merge-concerns");

// addNumbered(numbered, line, group) — findings that differ only in number, severity, case or spacing are one.
function addNumbered(numbered, line, group) {
  const [, severity = "", text] = /^\d+\.\s+(?:\[(HIGH|MEDIUM|LOW)\]\s*)?(.*)$/s.exec(line);
  const same = numbered.find((n) => norm(n.text) === norm(text));
  if (!same) {
    numbered.push({ severity, text, groups: [group] });
    return;
  }
  same.severity = higherSeverity(same.severity, severity);
  if (!same.groups.includes(group)) same.groups.push(group);
}

const numberedLine = ({ severity, text, groups }, i) =>
  `${i + 1}. ${severity ? `[${severity}] ` : ""}${text}${alsoRaisedBy(groups)}`;

function mergeTestReviews(answers) {
  if (answers.length === 1) return answers[0];
  const reviews = answers.map((lines, i) => {
    const at = lines.findIndex((line) => line.trim() !== "");
    const verdict = (/^(APPROVED|NEEDS_REVISION)(?=\s|$)/.exec(lines[at] || "") || [])[1];
    if (!verdict) throw new CliError(1, `group ${i + 1} gave no verdict`);
    const reason = lines[at].slice(verdict.length).trim();
    return { verdict, lines: [reason, ...lines.slice(at + 1)].filter((line) => line.trim() !== "" && !/^(APPROVED|NEEDS_REVISION)\s*$/.test(line)) };
  });
  const verdict = reviews.some((r) => r.verdict === "NEEDS_REVISION") ? "NEEDS_REVISION" : "APPROVED";

  const byId = new Map();
  const numbered = [];
  const prose = [];
  const unreviewed = [];
  for (const [i, review] of reviews.entries()) {
    for (const line of review.lines) {
      const [, id, state] = /^(C\d+):\s*(.*)$/.exec(line) || [];
      if (id) {
        const isResolved = /^resolved(?:$|\s)/.test(state);
        if (!byId.has(id) || (byId.get(id).isResolved && !isResolved)) byId.set(id, { line, isResolved });
      } else if (/^\d+\.\s/.test(line)) addNumbered(numbered, line, i + 1);
      else if (line.startsWith("UNREVIEWED: ")) unreviewed.push(line);
      else if (review.verdict === verdict) prose.push(line);
    }
  }
  return [verdict, ...numbered.map(numberedLine), ...Array.from(byId.values(), (c) => c.line), ...prose, ...unreviewed];
}

module.exports = { mergeTestReviews };
