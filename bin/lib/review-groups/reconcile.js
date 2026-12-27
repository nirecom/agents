"use strict";
// bin/lib/review-groups/reconcile.js — which files of one group the reviewer read to the end (#3337 Step 14).
// Usage: reconcile.js --manifest <file> --group <i> --read-log <file> --answer <file> --out <json>
// Exit: 0 written, 1 the inputs cannot be reconciled, 2 wrong argument.
const { CliError, parseArgs, positive, readText, readManifest, groupOf, writeText, runCli } = require("./cli");

function readRecords(file) {
  return readText(file, 1).split("\n").filter((line) => line.trim() !== "").map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new CliError(1, "the read log holds a broken line");
    }
  });
}

// readWhole(parts) — the line ranges together cover 1..total; a diff without a line is covered once it was asked for.
function readWhole(parts) {
  let next = 1;
  for (const { from, to } of parts.slice().sort((a, b) => a.from - b.from)) {
    if (from > next) return false;
    next = Math.max(next, to + 1);
  }
  return parts.length > 0 && next > parts[0].total;
}

function main(argv) {
  const args = parseArgs(argv, ["manifest", "group", "read-log", "answer", "out"]);
  const id = positive(args.group, "group");
  const manifest = readManifest(args.manifest, 1);
  const { files } = groupOf(manifest, id);
  const records = readRecords(args["read-log"]).filter((r) => r && r.kind === "served-diff");
  const unreviewed = new Set(Array.from(readText(args.answer, 1).matchAll(/^UNREVIEWED: (.+?)[ \t]*\r?$/gm), (m) => m[1]));
  const isReturned = (path) => {
    const { sha256 } = manifest.files.find((f) => f.path === path);
    return !unreviewed.has(path) && readWhole(records.filter((r) => r.path === path && r.sha256 === sha256));
  };
  const returned = files.filter(isReturned);
  const unserved = files.filter((path) => !returned.includes(path));
  writeText(args.out, `${JSON.stringify({ returned, unserved })}\n`);
}

runCli("reconcile.js", main);
