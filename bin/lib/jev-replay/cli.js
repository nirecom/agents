"use strict";
// bin/lib/jev-replay/cli.js — argument parsing and dispatch of bin/jev-replay (#2985 D5).
// The JEV_* test overrides are captured before anything can load .env into process.env.
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..", "..");
const { captureTestOverrides } = require(path.join(REPO, "hooks", "lib", "jev", "test-overrides"));
const OVERRIDES = captureTestOverrides(process.env);

const { loadDefaultEnv } = require(path.join(REPO, "hooks", "lib", "load-env"));
const { toWindowsPath } = require(path.join(REPO, "hooks", "lib", "branch-diff"));

const USAGE = [
  "usage: jev-replay rubric --rubric-root <checkout> --stage <outline|complexity> --labels <file> --out <jsonl> [--runs <n>] [--log <path>] [--summary]",
  "       jev-replay header --out <jsonl> [--runs <n>] [--log <path>] [--summary]",
  "",
].join("\n");
const STAGES = Object.freeze(["outline", "complexity"]);
const DEFAULT_RUNS = 3;
const VALUE_FLAGS = Object.freeze({
  rubric: { "--rubric-root": "rubricRoot", "--stage": "stage", "--labels": "labels", "--out": "out", "--runs": "runs", "--log": "log" },
  header: { "--out": "out", "--runs": "runs", "--log": "log" },
});
const REQUIRED = Object.freeze({ rubric: ["rubricRoot", "stage", "labels", "out"], header: ["out"] });
const PATH_OPTS = Object.freeze(["rubricRoot", "labels", "out", "log"]);

// parseArgs(argv) -> {mode, rubricRoot, stage, labels, out, runs, log, summary} | {error}.
function parseArgs(argv) {
  const mode = argv[0];
  if (!Object.prototype.hasOwnProperty.call(VALUE_FLAGS, mode)) return { error: `jev-replay: unknown or missing mode: ${mode === undefined ? "-" : mode}` };
  const flags = VALUE_FLAGS[mode];
  const opts = { mode, summary: false, runs: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--summary") opts.summary = true;
    else if (Object.prototype.hasOwnProperty.call(flags, a) && i + 1 < argv.length) opts[flags[a]] = argv[++i];
    else return { error: `jev-replay: unknown or incomplete argument: ${a}` };
  }
  for (const k of REQUIRED[mode]) if (!opts[k]) return { error: `jev-replay ${mode}: missing --${k === "rubricRoot" ? "rubric-root" : k}` };
  if (mode === "rubric" && !STAGES.includes(opts.stage)) return { error: `jev-replay: --stage must be one of ${STAGES.join(", ")}` };
  if (opts.runs === null) opts.runs = DEFAULT_RUNS;
  else if (/^[1-9][0-9]{0,2}$/.test(opts.runs)) opts.runs = Number(opts.runs);
  else return { error: `jev-replay: --runs needs a positive integer: ${opts.runs}` };
  for (const k of PATH_OPTS) if (opts[k]) opts[k] = path.resolve(toWindowsPath(opts[k]));
  return opts;
}

function output() {
  return {
    kv: (k, v) => process.stdout.write(`${k}=${v}\n`),
    err: (msg) => process.stderr.write(msg + "\n"),
  };
}

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.error) { process.stderr.write(opts.error + "\n" + USAGE); return 2; }
  try { loadDefaultEnv(); } catch (_e) { /* defaults apply */ }
  const out = output();
  if (opts.mode === "rubric") {
    if (opts.summary) return require("./summary").summarize(opts, out);
    return require("./rubric-mode").runRubric(opts, OVERRIDES, out);
  }
  const header = require("./header-mode");
  return opts.summary ? header.summarizeHeader(opts, out) : header.runHeader(opts, OVERRIDES, out);
}

// Exit codes: 0 done, 1 some call failed (rerun to resume), 2 usage, 3 unexpected error.
function run(argv) {
  main(argv).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`jev-replay: ${e && e.message ? e.message : e}\n`);
    process.exitCode = 3;
  });
}

module.exports = { parseArgs, main, run };
