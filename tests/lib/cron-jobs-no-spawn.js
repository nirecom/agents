"use strict";
// Keeps the background `bin/cron-jobs` start of the PM commands and of session start (#3383) out of a
// test: the real one registers OS timers and pushes to origin. Not a test on its own; no case markers.
// Load it before the code under test, by require() or NODE_OPTIONS=--require. It refuses the start in
// this process and in every Node process below it, also when a call replaces the child's NODE_OPTIONS.
// A test that runs a stand-in `bin/cron-jobs` itself, attached and synchronous, is left alone.
// TEST_CRON_JOBS_START_LOG=<file> appends one JSON line per refused start.
const cp = require("child_process");
const { EventEmitter } = require("events");
const fs = require("fs");

const FNS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"];
const SELF = `--require "${__filename.replace(/\\/g, "/")}"`;

const withSelf = (v) => (String(v || "").includes(SELF) ? v : `${SELF} ${v || ""}`.trim());
const isOptions = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function isBackgroundStart(fn, words, opts) {
  if (fn.endsWith("Sync") && !(opts && opts.detached)) return false;
  return words.some((w) => /[\\/]bin[\\/]+cron-jobs(\.js)?(["'\s]|$)/.test(w));
}

function refused(fn, words) {
  const log = process.env.TEST_CRON_JOBS_START_LOG;
  if (log) fs.appendFileSync(log, `${JSON.stringify({ pid: process.pid, fn, words })}\n`);
  if (fn === "execSync" || fn === "execFileSync") return "";
  return Object.assign(new EventEmitter(), { pid: 1, status: 0, stdout: "", stderr: "", ref() {}, unref() {}, kill: () => true });
}

function install() {
  for (const fn of FNS) {
    const orig = cp[fn];
    const wrapped = function (command, ...rest) {
      const at = rest.findIndex(isOptions);
      const words = [String(command), ...(Array.isArray(rest[0]) ? rest[0].map(String) : [])];
      if (isBackgroundStart(fn, words, rest[at])) return refused(fn, words);
      if (at !== -1 && rest[at].env) {
        const env = rest[at].env;
        rest[at] = { ...rest[at], env: { ...env, NODE_OPTIONS: withSelf(env.NODE_OPTIONS) } };
      }
      return orig.call(this, command, ...rest);
    };
    for (const s of Object.getOwnPropertySymbols(orig)) Object.defineProperty(wrapped, s, Object.getOwnPropertyDescriptor(orig, s));
    cp[fn] = wrapped;
  }
  process.env.NODE_OPTIONS = withSelf(process.env.NODE_OPTIONS);
}

install();
