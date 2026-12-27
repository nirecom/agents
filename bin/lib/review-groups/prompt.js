"use strict";
// bin/lib/review-groups/prompt.js — the part of a grouped review's prompt that says what this group reads (#3337 Step 13).
// Usage: prompt.js --manifest <file> --group <i> [--prior <file>]
// Withheld files are counted, never named; no diff and no plan text is printed.
const { parseArgs, positive, readText, readManifest, groupOf, printable, runCli } = require("./cli");

const list = (rows) => (rows.length === 0 ? ["(none)"] : rows.map((row) => `- ${row}`));

// A staged delta row of the concern ledger pairs the SLOT hash a ledger row holds with "<path>#<anchor>".
const DELTA_ROW = /^(?:-|C\d+)\|(?:HIGH|MEDIUM|LOW)\|(b?[0-9a-f]{8})\|[^|]*\|[^|]*\|[^|]*\|(?:([^|#]+)#)?/;
const LEDGER_SLOT_FIELD = 5;

// confirmingGroup(row, files) — the group of the first grouped file the row names, else the first group.
function confirmingGroup(row, files) {
  const hits = files.filter((f) => f.group !== null).map((f) => {
    const name = f.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { group: f.group, at: row.search(new RegExp(`(?<![\\w./-])${name}(?![\\w/-]|\\.\\w)`)) };
  }).filter((hit) => hit.at >= 0);
  return hits.length === 0 ? 1 : hits.reduce((a, b) => (b.at < a.at ? b : a)).group;
}

// priorLines(text, files, id) — a ledger row starts with "C<n>|", a rendered one with "- C<n> ".
function priorLines(text, files, id) {
  const lines = text.split(/\r?\n/);
  const pathOfSlot = new Map(lines.map((line) => DELTA_ROW.exec(line)).filter((m) => m && m[2]).map((m) => [m[1], m[2]]));
  const rows = lines.filter((line) => !DELTA_ROW.test(line))
    .map((row) => ({ row, name: (/^(?:- )?(C\d+)\b/.exec(row) || [])[1] })).filter((r) => r.name);
  if (rows.length === 0) return [];
  return [
    "",
    "Concerns of earlier rounds: the group named here confirms each one. Restate it under its ID when it is still open. The other groups restate it only when they see that it is still open.",
    ...rows.map(({ row, name }) => {
      const group = confirmingGroup(pathOfSlot.get(row.split("|")[LEDGER_SLOT_FIELD]) || row, files);
      return `- ${name}: group ${group}${group === id ? " (this group)" : ""}`;
    }),
  ];
}

function promptText(manifest, id, prior) {
  const shown = manifest.files.filter((f) => !f.withheld);
  const withheld = manifest.files.length - shown.length;
  const place = (f) => (f.group === null ? "oversize, not reviewed in this round" : `group ${f.group}`);
  return [
    `REVIEW GROUP ${id} of ${manifest.groups.length}`,
    "The change is not in this prompt. Read it with the tools below, then review the files assigned to this group.",
    "",
    "Files assigned to this group:",
    ...list(groupOf(manifest, id).files.map(printable)),
    "",
    "All changed files:",
    ...list(shown.map((f) => `${printable(f.path)} (${place(f)})`)),
    ...(withheld > 0 ? ["", `The content of ${withheld} changed file(s) withheld (credential-shaped path or untracked symlink). Do not look for them and do not read them.`] : []),
    "",
    "How to read:",
    "- Read the diff of every assigned file to its end with read_review_diff before judging.",
    "- When a finding depends on a file of another group, read the diff of that file too.",
    "- When an assigned file removes, moves or renames something, or changes a reference, check the other end in the diff of the file that holds it.",
    "- For each assigned file you could not read to its end, write a line UNREVIEWED: <path spelled as listed> at the start of its own line, after your findings.",
    "- When you need the reason for the change, read a plan file with read_plan_file.",
    "",
    "Plan files:",
    ...list((manifest.plan_files || []).map((p) => printable(p.name))),
    ...priorLines(prior, shown, id),
    "",
  ].join("\n");
}

function main(argv) {
  const args = parseArgs(argv, ["manifest", "group"], ["prior"]);
  const id = positive(args.group, "group");
  const manifest = readManifest(args.manifest, 2);
  process.stdout.write(promptText(manifest, id, args.prior ? readText(args.prior, 2) : ""));
}

runCli("prompt.js", main);
