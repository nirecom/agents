"use strict";
// bin/lib/review-groups/fallback-check.js — whether a report is the settled result of the current grouped fallback review
// (#3373). Caller: bin/lib/codex-review-loop/fallback-coverage.sh, before a round is used.
// Usage: fallback-check.js --dir <run dir> --session <sid> --format <security-code|test-review> --report <file>
// Prints completeness=, round=, first_reviews=<0|1> and was_dropped=<0|1>.
// Exit: 0 printed, 1 not that result, 2 wrong argument.
const fs = require("node:fs");
const { CliError, parseArgs, runCli } = require("./cli");
const { sha256, readRun, readSentRecord } = require("./fallback-run");
const { settledOf } = require("./fallback-settle");
const { toWindowsPath } = require("../review-baseline/git");

function realFile(file) {
  try {
    return fs.realpathSync.native(toWindowsPath(file));
  } catch (e) {
    throw new CliError(1, `cannot read ${file} (${e.code})`);
  }
}

function main(argv) {
  const args = parseArgs(argv, ["dir", "session", "format", "report"]);
  if (!fs.existsSync(toWindowsPath(`${args.dir}/run.json`))) throw new CliError(1, "no brief was made in this session");
  const run = readRun(`${args.dir}/run.json`);
  const settled = settledOf(run);
  if (!settled) throw new CliError(1, "the groups of the last brief are not settled");
  if ([run, settled].some((r) => r.session !== args.session || r.format !== args.format)) throw new CliError(1, "it belongs to another review");
  if (realFile(args.report) !== realFile(settled.report)) throw new CliError(1, `it is another file than ${settled.report}`);
  if (sha256(settled.report) !== settled.report_sha256) throw new CliError(1, "it was changed after it was settled");
  readSentRecord(run);
  process.stdout.write([
    `completeness=${settled.completeness}`, `round=${settled.round}`,
    `first_reviews=${settled.first_reviews ? 1 : 0}`, `was_dropped=${settled.was_dropped ? 1 : 0}`, "",
  ].join("\n"));
}

runCli("fallback-check.js", main);
