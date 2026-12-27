"use strict";
// bin/lib/review-groups/settle.js — which files of the whole review came back, for run.sh (#3337 Step 14).
// Usage: settle.js --manifest <file> --answers <dir> --lists <dir> [--targets <targets.json> --read-log <file>]
//   Writes the NUL-separated lists `returned`, `unserved` and `dropped` (unserved + oversize), in path order.
//   With --targets, appends one diff-returned line per returned file to --read-log.
// Exit: 0 written, 1 the results cannot be read or written, 2 wrong argument.
const fs = require("node:fs");
const path = require("node:path");
const { toWindowsPath } = require("../review-baseline/git");
const { parseArgs, readJson, readManifest, writeText, runCli } = require("./cli");

function main(argv) {
  const args = parseArgs(argv, ["manifest", "answers", "lists"], ["targets", "read-log"]);
  const { groups, files } = readManifest(args.manifest, 1);
  const cameBack = new Set(groups.flatMap((g) => readJson(path.join(args.answers, `${g.id}.json`), 1).returned));
  const shown = files.filter((f) => !f.withheld);
  const returned = shown.filter((f) => cameBack.has(f.path));
  const dropped = shown.filter((f) => !cameBack.has(f.path));

  const writeList = (name, rows) => writeText(path.join(args.lists, name), rows.map((f) => `${f.path}\0`).join(""));
  writeList("returned", returned);
  writeList("dropped", dropped);
  writeList("unserved", dropped.filter((f) => f.group !== null));

  if (!args.targets) return;
  const blobs = new Map(readJson(args.targets, 1).map((t) => [t.path, t.blob]));
  const records = returned.map((f) => `${JSON.stringify({ kind: "diff-returned", path: f.path, blob: blobs.get(f.path) })}\n`);
  fs.appendFileSync(toWindowsPath(args["read-log"]), records.join(""));
}

runCli("settle.js", main);
