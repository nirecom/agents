"use strict";
// bin/lib/review-groups/manifest.js — the manifest of one review out of its group plan (#3337 Step 13).
// Usage: manifest.js --plan <plan.json> --format <security-code|test-review> --out <manifest.json> --lists <dir> [<plan-files.json>...]
//   <dir> gets NUL-separated lists for run.sh: `sent` and `oversize` (paths), `chunks` (chunk files of sent), and
//   `groups` (one tab-separated row per group: id, number of files, characters of diff, lines of diff).
//        manifest.js --check-plan-files <plan-files.json>... — the same check of the lists, writing nothing.
// Exit: 0 written or checked, 2 wrong argument or input.
const path = require("node:path");
const { CliError, parseArgs, readText, readJson, readManifest, writeText, printable, runCli } = require("./cli");

function readPlanFiles(files) {
  const byName = new Map();
  for (const file of files) {
    const rows = readJson(file, 2);
    const isRow = (r) => r && typeof r.name === "string" && r.name !== "" && typeof r.path === "string" && r.path !== "";
    if (!Array.isArray(rows) || !rows.every(isRow)) throw new CliError(2, `not a list of plan files: ${printable(file)}`);
    for (const { name, path: planPath } of rows) byName.set(name, { name, path: planPath });
  }
  return [...byName.values()];
}

function main(argv) {
  if (argv[0] === "--check-plan-files") {
    readPlanFiles(argv.slice(1));
    return;
  }
  const args = parseArgs(argv.slice(0, 8), ["plan", "format", "out", "lists"]);
  const plan = readManifest(args.plan, 2);
  // A review with no file to send still gets one codex run, on a group without a file.
  const groups = plan.groups.length > 0 ? plan.groups : [{ id: 1, files: [], lines: 0 }];
  const { files, oversize } = plan;
  writeText(args.out, `${JSON.stringify({ format: args.format, groups, files, plan_files: readPlanFiles(argv.slice(8)) }, null, 2)}\n`);

  const writeList = (name, items) => writeText(path.join(args.lists, name), items.map((item) => `${item}\0`).join(""));
  const sent = files.filter((f) => f.group !== null);
  writeList("sent", sent.map((f) => f.path));
  writeList("chunks", sent.map((f) => f.chunk_file));
  writeList("oversize", oversize);
  const charsOf = (id) => sent.filter((f) => f.group === id).reduce((sum, f) => sum + readText(f.chunk_file, 2).length, 0);
  writeText(path.join(args.lists, "groups"), groups.map((g) => `${g.id}\t${g.files.length}\t${charsOf(g.id)}\t${g.lines}\n`).join(""));
}

runCli("manifest.js", main);
