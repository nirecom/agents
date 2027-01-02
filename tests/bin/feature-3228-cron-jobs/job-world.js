"use strict";
// Helpers of tests/bin/feature-3228-cron-jobs.js for the cases where real job processes run under ./driver.js.
// Require it after isolate(): the temp tree is made here, and the entry removes it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TIMER, jobRow, makeRunner } = require("./runner");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cron-jobs-"));
const STATE = path.join(TMP, "agents-state");
const LOG = path.join(STATE, "logs", "cron-jobs.jsonl");
const ORDER = path.join(TMP, "order.txt");
const R = makeRunner(TMP);

const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true });
const reset = () => { fs.rmSync(STATE, { recursive: true, force: true }); fs.rmSync(ORDER, { force: true }); };

// job(name, code) — a fixture job script that appends its name to ORDER, writes stderr, exits with code.
function job(name, code) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `require("fs").appendFileSync(${JSON.stringify(ORDER)}, ${JSON.stringify(name)} + "\\n");\n`
    + `process.stderr.write("first line\\n${name}-tail\\n");\nprocess.exit(${code});\n`);
  return jobRow(name, file);
}
const run = (jobs, o) => R.run(["run", ...TIMER], Object.assign({ jobs }, o));
const order = () => (fs.existsSync(ORDER) ? fs.readFileSync(ORDER, "utf8").split("\n").filter(Boolean) : []);

module.exports = { TMP, STATE, LOG, ORDER, R, cleanup, reset, job, run, order };
