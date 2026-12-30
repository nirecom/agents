"use strict";
// NODE_OPTIONS=--require preload of the #3380 SessionStart tests. Each effect is off until its variable is set:
//   F3380_CHILD_SLEEP_MS  the inheritance child sleeps this long before it runs
//   F3380_APPLY           "timeout" | "broken": applyInheritance of the hook throws that failure
//   F3380_STATE_LOG       appends the upstream_session_id of every state file version the process writes
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const main = path.basename(process.argv[1] || "").replace(/\.js$/, "");

if (main === "inherit-child" && process.env.F3380_CHILD_SLEEP_MS) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.F3380_CHILD_SLEEP_MS));
}

if (main === "session-start" && process.env.F3380_APPLY) {
  const timeout = process.env.F3380_APPLY === "timeout";
  const error = new Error(timeout ? "fixture: the state lock timed out" : "fixture: the upstream state is broken");
  if (timeout) {
    const lock = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "state-lock.js"));
    if (lock.StateLockTimeoutError) Object.setPrototypeOf(error, lock.StateLockTimeoutError.prototype);
    error.name = "StateLockTimeoutError";
  }
  require(path.join(ROOT, "hooks", "workflow-state", "inheritance", "apply.js")).applyInheritance = () => { throw error; };
}

if (process.env.F3380_STATE_LOG) {
  const rename = fs.renameSync;
  fs.renameSync = function logged(from, to) {
    const done = rename.call(this, from, to);
    if (path.dirname(String(to)) === path.resolve(process.env.WORKFLOW_STATE_DIR) && /\.json$/.test(String(to))) {
      const state = JSON.parse(fs.readFileSync(to, "utf8"));
      fs.appendFileSync(process.env.F3380_STATE_LOG, `${JSON.stringify(state.upstream_session_id || null)}\n`);
    }
    return done;
  };
}
