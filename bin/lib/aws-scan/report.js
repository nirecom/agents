"use strict";
// Text of the screen and the summaries of bin/aws-scan (#3331).
// A tally is {label, count: number | null, more?, reason?}: null is unknown, a reason next to a count means partial.

// safe(value): one line without table marks, ARNs, account numbers or IPv4 addresses.
function safe(value) {
  return String(value)
    .replace(/[\p{C}\p{Z}\s]+/gu, " ").replace(/\|/g, "/")
    .replace(/arn:aws\S*/gi, "<arn>").replace(/\b\d{12}\b/g, "<account>").replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>")
    .trim().slice(0, 100);
}

function countText({ count, more, reason }) {
  if (count === null) return `unknown (${reason})`;
  return `${count}${more ? " (more exist)" : ""}${reason ? ` (partial: ${reason})` : ""}`;
}

// tallyOf(label, result, items): the count of one list call.
function tallyOf(label, result, items) {
  return result.ok ? { label, count: items.length, more: result.more } : { label, count: null, reason: result.reason };
}

const countLines = (tallies) => tallies.map((t) => `${t.label}: ${countText(t)}`);
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`);

function failureLines(failures) {
  if (!failures.length) return [];
  const each = new Set(failures.map((f) => `- ${f.operation}: ${f.status} (${safe(f.code)})`));
  return ["", "## Calls without an answer", "", ...each];
}

module.exports = { safe, countText, tallyOf, countLines, table, failureLines };
