"use strict";
// bin/lib/review-groups/prior-groups.js — which group confirms a concern of an earlier round (#3337 Step 13).
// The codex prompt (prompt.js) and the fallback inputs (fallback-plan.js) both ask through here (#3373).

// A staged delta row of the concern ledger pairs the SLOT hash a ledger row holds with "<path>#<anchor>".
const DELTA_ROW = /^(?:-|C\d+)\|(?:HIGH|MEDIUM|LOW)\|(b?[0-9a-f]{8})\|[^|]*\|[^|]*\|[^|]*\|(?:([^|#]+)#)?/;
const LEDGER_SLOT_FIELD = 5;

// namedFiles(row, files) — the files the row names, in the order it names them.
function namedFiles(row, files) {
  return files.map((file) => {
    const name = file.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { file, at: row.search(new RegExp(`(?<![\\w./-])${name}(?![\\w/-]|\\.\\w)`)) };
  }).filter((hit) => hit.at >= 0).sort((a, b) => a.at - b.at).map((hit) => hit.file);
}

// confirmingGroup(row, files) — the group of the first grouped file the row names, else the first group.
function confirmingGroup(row, files) {
  const [first] = namedFiles(row, files.filter((f) => f.group !== null));
  return first ? first.group : 1;
}

// priorConcerns(text, files) -> [{ name, row, group, files }]; a ledger row starts with "C<n>|", a rendered one with "- C<n> ".
function priorConcerns(text, files) {
  const lines = text.split(/\r?\n/);
  const pathOfSlot = new Map(lines.map((line) => DELTA_ROW.exec(line)).filter((m) => m && m[2]).map((m) => [m[1], m[2]]));
  return lines.filter((line) => !DELTA_ROW.test(line))
    .map((row) => ({ row, name: (/^(?:- )?(C\d+)\b/.exec(row) || [])[1] })).filter((r) => r.name)
    .map(({ row, name }) => {
      const place = pathOfSlot.get(row.split("|")[LEDGER_SLOT_FIELD]) || row;
      return { name, row, group: confirmingGroup(place, files), files: namedFiles(place, files).map((f) => f.path) };
    });
}

function priorLines(text, files, id) {
  const concerns = priorConcerns(text, files);
  if (concerns.length === 0) return [];
  return [
    "",
    "Concerns of earlier rounds: the group named here confirms each one. Restate it under its ID when it is still open. The other groups restate it only when they see that it is still open.",
    ...concerns.map(({ name, group }) => `- ${name}: group ${group}${group === id ? " (this group)" : ""}`),
  ];
}

module.exports = { confirmingGroup, priorConcerns, priorLines };
