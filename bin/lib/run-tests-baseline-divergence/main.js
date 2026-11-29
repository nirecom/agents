"use strict";
// main(argv) -> exit code for bin/run-tests-baseline-divergence: parses the flags, reads the window,
// prints the report (stdout) and the RUN/SUMMARY mismatch warning (stderr), and applies --check.
const os = require("node:os");
const path = require("node:path");
const { readRuns } = require("./read");
const { aggregate, check, report } = require("./aggregate");

// Same default as run_all_cache_dir (bin/lib/run-all-parallelism.sh), where the shadow writes.
function defaultDir() {
  const base = process.env.RUN_ALL_CACHE_DIR || path.join(process.env.HOME || os.homedir(), ".claude", "run-all");
  return path.join(base, "baseline", "decide-shadow");
}

function parseArgs(argv) {
  const o = { dir: defaultDir(), days: 30, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--check") o.check = true;
    else if (a === "--dir" && i + 1 < argv.length) o.dir = argv[++i];
    else if (a === "--days" && /^\d+$/.test(argv[i + 1] || "")) o.days = Number(argv[++i]);
    else throw new Error(`usage: [--dir <dir>] [--days N] [--check] (bad argument: ${a})`);
  }
  return o;
}

function main(argv) {
  const o = parseArgs(argv);
  const now = Math.floor(Date.now() / 1000);
  const agg = aggregate(readRuns(o.dir, o.days, now));
  process.stdout.write(`${report(agg, o.days).join("\n")}\n`);
  if (agg.summaries !== agg.runs) {
    process.stderr.write(`run-tests-baseline-divergence: warning: RUN/SUMMARY count mismatch (runs=${agg.runs} summary=${agg.summaries})\n`);
  }
  if (!o.check) return 0;
  const unmet = check(agg, o.days, now);
  for (const u of unmet) process.stdout.write(`check: unmet ${u}\n`);
  return unmet.length ? 1 : 0;
}

module.exports = { main, parseArgs };
