"use strict";
// Makes every `git cat-file` call end without an exit code, as a timeout or a failed start does; other calls run.
// install(kind) replaces it in this process. With F3143_CAT_FILE_FAILURE=<kind> set, loading this file through
// `node --require` does the same in a child process.
const childProcess = require("node:child_process");

const FAILURES = {
  timeout: { code: "ETIMEDOUT", signal: "SIGTERM" },
  "cannot-start": { code: "ENOENT", signal: null },
};

// install(kind) -> { hits, restore }: hits() counts the calls that were failed.
function install(kind) {
  const { code, signal } = FAILURES[kind];
  const { execFileSync, spawnSync } = childProcess;
  let count = 0;
  const failure = (args) => {
    if (!Array.isArray(args) || !args.includes("cat-file")) return null;
    count += 1;
    return Object.assign(new Error(`spawnSync git ${code}`), { code, errno: -1, status: null, signal });
  };
  childProcess.execFileSync = function (file, args, ...rest) {
    const err = failure(args);
    if (err) throw err;
    return execFileSync.call(this, file, args, ...rest);
  };
  childProcess.spawnSync = function (file, args, ...rest) {
    const error = failure(args);
    if (error) return { pid: 0, status: null, signal, output: null, stdout: null, stderr: null, error };
    return spawnSync.call(this, file, args, ...rest);
  };
  return { hits: () => count, restore: () => Object.assign(childProcess, { execFileSync, spawnSync }) };
}

// The environment that installs <kind> in a node child process.
const envFor = (kind) => ({
  F3143_CAT_FILE_FAILURE: kind,
  NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --require "${__filename.replace(/\\/g, "/")}"`.trim(),
});

if (process.env.F3143_CAT_FILE_FAILURE) install(process.env.F3143_CAT_FILE_FAILURE);

module.exports = { KINDS: Object.keys(FAILURES), install, envFor };
