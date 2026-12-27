"use strict";
// stub-read-log.js <read-log> [targets-file] — the read record of a stub reviewer that reviewed everything it was
// given; run with the fixture repo as cwd. One `diff-returned` line per target review-plan-codex received; without
// targets, one per tracked test at its index version.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");

const [log, targets] = process.argv.slice(2);
// A line of ls-files -s is "<mode> <blob> <stage>\t<path>".
const tracked = () => spawnSync("git", ["ls-files", "-s", "tests"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean)
  .map((row) => ({ path: row.split("\t")[1], blob: row.split(" ")[1] }));

const read = targets ? JSON.parse(fs.readFileSync(targets, "utf8")) : tracked();
for (const { path, blob } of read) fs.appendFileSync(log, `${JSON.stringify({ kind: "diff-returned", path, blob })}\n`);
