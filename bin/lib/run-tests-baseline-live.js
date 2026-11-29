#!/usr/bin/env node
"use strict";
// Node part of the live batch (#3071): rtb_live_batch in bin/lib/run-tests-baseline-live.sh calls it once per stage.
// The logic lives in ./run-tests-baseline-live/; this file is dispatch and re-export only.
// Usage: run-tests-baseline-live.js --stage branch|base --input <tsv> --capture <tsv> [--map <tsv> --root <ROOT> --base-wt <WT>]
// Exit: 0 wrote one line per input row to stdout; 1 failure (the shell falls back to the old path).
const { main } = require("./run-tests-baseline-live/batch");

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`run-tests-baseline-live: ${e && e.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main };
