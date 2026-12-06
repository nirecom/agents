"use strict";
// review-cycle.js --session <sid> --format <fmt> — prints the review cycle of the format's step, derived
// from the workflow event stream (#3038 S3-6: reviewCycleOf), for bin/lib/concern-ledger/upstream-tag.sh.
// The old <format>-review-cycle.txt is never read. Exit 1 on a usage error; exit 2 when the state cannot
// be read — never a fallback to cycle 1, since a guessed cycle would let a stale B record pass.

const path = require("path");

const HOOKS = path.join(__dirname, "..", "..", "..", "hooks", "workflow-state");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : "";
}

function fail(code, msg) {
  process.stderr.write(`review-cycle: ${msg}\n`);
  process.exit(code);
}

const sid = arg("--session");
const format = arg("--format");
if (!sid) fail(1, "--session <sid> is required");
if (!/^[a-z][a-z-]*$/.test(format)) fail(1, "--format <format> is required (lowercase letters and '-')");

let state;
try {
  state = require(path.join(HOOKS, "state-io")).readState(sid);
} catch (e) {
  fail(2, `the workflow state of ${sid} cannot be read (${e && e.message ? e.message : String(e)})`);
}
if (!state || !Array.isArray(state.events)) fail(2, `the workflow state of ${sid} is missing or unreadable`);

try {
  const { stepOfFormat } = require(path.join(HOOKS, "reentry", "format-step"));
  const { reviewCycleOf } = require(path.join(HOOKS, "reentry", "reenters"));
  process.stdout.write(`${reviewCycleOf(state.events, stepOfFormat(format))}\n`);
} catch (e) {
  fail(2, `the review cycle cannot be derived (${e && e.message ? e.message : String(e)})`);
}
